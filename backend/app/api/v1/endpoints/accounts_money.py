"""Accounts › Bills and Accounts › Bank (plan Phases 3 and 4). Reading = revenue.read, changing = money.manage; every
change is audited (accounts.*). Matching only links records; the books post the result in the next sync (queued at once).

Bills (services/payables.py; a bill = a cost HAIP already records, addressed by bill_type ops|overhead + bill_ref)
GET    /accounts/vendors[?all=1]                   vendors with what we owe each
POST   /accounts/vendors   PATCH /accounts/vendors/{id}
GET    /accounts/bills?status&vendor_id&unit&q&month&page      the bill list (owed first)
GET    /accounts/bills/summary                     unpaid, due this week, overdue, paid this month, aged, MSME, TDS to pay
POST   /accounts/bills                             add a bill (an overhead cost + vendor, number, due date, how settled)
GET    /accounts/bills/{type}/{ref}                one bill: payments, warnings, what it posts
PATCH  /accounts/bills/{type}/{ref}                vendor, number, due date, paid now / owed
GET    /accounts/bills/{type}/{ref}/receipt        a short-lived link to the receipt photo
POST   /accounts/receipts                          upload a receipt photo; HAIP reads it in the background (job id)
GET    /accounts/receipts/{job}                    the read: suggested fields for the Add bill form
GET    /accounts/pay-from                          banks, cash, cards and the owner's own money
GET    /accounts/tds-suggest?party_id&base&paid_on
GET    /accounts/bill-payments?month   POST /accounts/bill-payments   POST /accounts/bill-payments/{id}/void

Bank (services/bank_import.py, bank_matching.py, bank_reconcile.py, razorpay_fees.py)
GET    /accounts/bank/accounts                     each bank / cash book with its balance in the books
POST   /accounts/bank/accounts   PATCH /accounts/bank/accounts/{id}
POST   /accounts/bank/accounts/{id}/preview        read a statement file without saving (columns, counts, sample)
POST   /accounts/bank/accounts/{id}/import         save its new lines and suggest matches
POST   /accounts/bank/accounts/{id}/undo-import    remove the newest import (while nothing of it is matched)
GET    /accounts/bank/accounts/{id}/statement?month&show   lines + summary + reconcile status
POST   /accounts/bank/accounts/{id}/run-rules
GET    /accounts/bank/lines/{id}                   one line: match, suggestion, candidates, what it posts
POST   /accounts/bank/lines/{id}/match | /exclude | /undo
GET    /accounts/bank/rules   POST /accounts/bank/rules   PATCH|DELETE /accounts/bank/rules/{id}
POST   /accounts/bank/accounts/{id}/reconcile      GET .../reconcile?on=&closing=   POST .../reconcile/{rid}/undo
POST   /accounts/bank/razorpay/sync                fetch Razorpay's real fees and payouts now (Celery)
"""

from __future__ import annotations

import calendar
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.tenant_tz import get_tenant_now
from app.models.banking import BankAccount, BankImport, BankMatchRule, BankStatementLine
from app.models.ledger import LedgerAccount
from app.models.payables import BillPayment, PaymentFee, RazorpaySettlement
from app.models.property import Stay
from app.models.stay_finance import StayPayment
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.banking import (
    BankAccountIn,
    BankAccountPatch,
    ColumnMap,
    ExcludeIn,
    MatchIn,
    ReconcileIn,
    RuleIn,
)
from app.schemas.accounts_more import ApprovalSettings, DecideIn, MailboxIn
from app.schemas.payables import AdvanceIn, BillIn, BillPatch, NettingIn, PayIn, VendorIn, VendorPatch, VoidIn
from app.services import (
    ledger_chart,
    accounts_pnl,
    bank_import,
    bank_matching,
    bank_reconcile,
    bill_receipts,
    ledger_reports,
    payables,
)
from app.services.authz_service import require_capability
from app.services.ledger_service import money

router = APIRouter(prefix="/accounts", tags=["accounts-money"])
_read = require_capability("revenue.read")
_manage = require_capability("money.manage")
_MONTH = Query(None, pattern=r"^\d{4}-\d{2}$")
_TYPE = r"^(ops|overhead)$"


def _tenant(db: Session, user: User) -> tuple[Tenant, date]:
    tenant = db.query(Tenant).filter(Tenant.id == user.tenant_id).one()
    return tenant, get_tenant_now(tenant).date()


def _month(month: str | None, today: date) -> tuple[date, date]:
    if not month:
        return today.replace(day=1), today
    y, m = map(int, month.split("-"))
    return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])


def _queue_sync(tenant_id: str) -> None:
    try:
        from app.workers.tasks.ledger import sync_tenant

        sync_tenant.delay(tenant_id)
    except Exception:  # noqa: BLE001 - the 15-minute beat posts it anyway
        pass


# ── Vendors ──────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/vendors")
def vendors(all: bool = False, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return {"vendors": payables.vendors_with_open(db, tenant, today, include_inactive=all)}


@router.post("/vendors", status_code=201)
def add_vendor(body: VendorIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    p = payables.add_vendor(db, tenant, user.id, body)
    db.commit()
    return payables.vendor_out(p)


@router.patch("/vendors/{vendor_id}")
def change_vendor(vendor_id: str, body: VendorPatch, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    p = payables.get_vendor(db, tenant.id, vendor_id)
    changed = payables.change_vendor(db, tenant, user.id, p, body)
    db.commit()
    return {**payables.vendor_out(p), "changed": changed}


@router.get("/vendors/{vendor_id}/statement")
def vendor_statement(
    vendor_id: str, start: date | None = Query(None, alias="from"), user: User = Depends(_read), db: Session = Depends(get_db)
):
    tenant, today = _tenant(db, user)
    p = payables.get_vendor(db, tenant.id, vendor_id)
    return payables.vendor_statement(db, tenant, p, today, start)


@router.get("/vendors/{vendor_id}/bank")
def vendor_bank(vendor_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    """The vendor's full account number and UPI id, to pay them. Each read is audited."""
    tenant, _ = _tenant(db, user)
    p = payables.get_vendor(db, tenant.id, vendor_id)
    payables._audit(db, tenant.id, user.id, "accounts.vendor_bank_revealed", "money_party", p.id, {})
    db.commit()
    return {"holder": p.bank_holder, "ifsc": p.bank_ifsc, **payables.bank_of(p)}


@router.post("/vendors/{vendor_id}/advance", status_code=201)
def vendor_advance(vendor_id: str, body: AdvanceIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    if body.party_id != vendor_id:
        raise HTTPException(status_code=422, detail="Vendor mismatch")
    tenant, today = _tenant(db, user)
    p = payables.pay_advance(db, tenant, user.id, body, today)
    db.commit()
    _after_pay(db, tenant, p)
    return payables.payment_out(db, p)


@router.get("/vendors/{vendor_id}/netting")
def vendor_netting(vendor_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    return {"bookings": payables.netting_bookings(db, tenant, payables.get_vendor(db, tenant.id, vendor_id))}


@router.post("/vendors/{vendor_id}/netting", status_code=201)
def vendor_net(vendor_id: str, body: NettingIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    p = payables.netting(db, tenant, user.id, payables.get_vendor(db, tenant.id, vendor_id), body, today)
    db.commit()
    _queue_sync(tenant.id)
    return payables.payment_out(db, p)


def _after_pay(db: Session, tenant: Tenant, p: BillPayment) -> None:
    if p.status == "pending":
        from app.models.accounts_more import ApprovalRequest
        from app.services import approvals

        req = db.query(ApprovalRequest).filter(
            ApprovalRequest.tenant_id == tenant.id, ApprovalRequest.doc_type == "bill_payment",
            ApprovalRequest.doc_ref == p.id, ApprovalRequest.status == "pending",
        ).first()
        if req is not None:
            approvals.notify(db, tenant, req)
    else:
        _queue_sync(tenant.id)


# ── Bills mailbox ────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/bill-mailbox")
def bill_mailbox_view(user: User = Depends(_read), db: Session = Depends(get_db)):
    from app.services import bill_mailbox

    return bill_mailbox.view(bill_mailbox.get(db, user.tenant_id))


@router.post("/bill-mailbox")
def bill_mailbox_connect(body: MailboxIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    from app.services import bill_mailbox
    from app.services.email_channel import EmailChannelError

    tenant, _ = _tenant(db, user)
    try:
        row = bill_mailbox.connect(db, tenant, user.id, body)
    except EmailChannelError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    db.commit()
    return bill_mailbox.view(row)


@router.delete("/bill-mailbox")
def bill_mailbox_disconnect(user: User = Depends(_manage), db: Session = Depends(get_db)):
    from app.services import bill_mailbox

    tenant, _ = _tenant(db, user)
    bill_mailbox.disconnect(db, tenant, user.id)
    db.commit()
    return {"connected": False}


@router.post("/bill-mailbox/check", status_code=202)
def bill_mailbox_check(user: User = Depends(_manage), db: Session = Depends(get_db)):
    from app.workers.tasks.bill_mailbox import poll_tenant

    poll_tenant.delay(user.tenant_id)
    return {"queued": True}


# ── Approvals ────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/approvals")
def approvals_list(
    status: str = Query("pending", pattern=r"^(pending|decided|mine)$"), user: User = Depends(_read), db: Session = Depends(get_db)
):
    from app.models.accounts_more import ApprovalRequest
    from app.services import approvals

    tenant, _ = _tenant(db, user)
    q = db.query(ApprovalRequest).filter(ApprovalRequest.tenant_id == tenant.id)
    if status == "pending":
        q = q.filter(ApprovalRequest.status == "pending")
    elif status == "mine":
        q = q.filter(ApprovalRequest.submitted_by == user.id)
    else:
        q = q.filter(ApprovalRequest.status != "pending")
    names = approvals.user_names(db, tenant.id)
    rows = [approvals.out(r, names, user, tenant) for r in q.order_by(ApprovalRequest.created_at.desc()).limit(200)]
    return {"approvals": rows, "for_me": sum(1 for r in rows if r["can_decide"])}


@router.get("/approvals/settings")
def approvals_settings(user: User = Depends(_read), db: Session = Depends(get_db)):
    from app.schemas.accounts_more import DOC_LABELS
    from app.services import approvals

    tenant, _ = _tenant(db, user)
    team = [
        {"id": u.id, "name": u.name or u.email, "role": (getattr(u.role, "value", None) or str(u.role or "")).lower()}
        for u in db.query(User).filter(User.tenant_id == tenant.id, User.is_active.is_(True)).order_by(User.name)
    ]
    return {"settings": approvals.settings(tenant).model_dump(mode="json"), "labels": DOC_LABELS, "team": team}


@router.put("/approvals/settings")
def save_approvals_settings(body: ApprovalSettings, user: User = Depends(_manage), db: Session = Depends(get_db)):
    from app.services import approvals

    if (getattr(user.role, "value", None) or str(user.role or "")).lower() != "owner":
        raise HTTPException(status_code=403, detail="Only an owner can change who approves.")
    tenant, _ = _tenant(db, user)
    changed = approvals.save_settings(db, tenant, user.id, body)
    db.commit()
    return {"settings": approvals.settings(tenant).model_dump(mode="json"), "changed": changed}


def _decide(approval_id: str, user: User, db: Session, how: str, reason: str | None = None):
    from app.services import approvals

    tenant, _ = _tenant(db, user)
    req = approvals.get(db, tenant.id, approval_id)
    if how == "approve":
        approvals.approve(db, tenant, user, req)
    elif how == "reject":
        approvals.reject(db, tenant, user, req, reason or "")
    else:
        approvals.recall(db, tenant, user, req)
    db.commit()
    if req.status == "pending":
        approvals.notify(db, tenant, req)
    else:
        _queue_sync(tenant.id)
    return approvals.out(req, approvals.user_names(db, tenant.id), user, tenant)


@router.post("/approvals/{approval_id}/approve")
def approve(approval_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    return _decide(approval_id, user, db, "approve")


@router.post("/approvals/{approval_id}/reject")
def reject(approval_id: str, body: DecideIn, user: User = Depends(_read), db: Session = Depends(get_db)):
    return _decide(approval_id, user, db, "reject", body.reason)


@router.post("/approvals/{approval_id}/recall")
def recall(approval_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    return _decide(approval_id, user, db, "recall")


# ── Bills ────────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/bills/summary")
def bills_summary(user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return payables.summary(db, tenant, today)


@router.get("/bills")
def bills(
    status: str = Query("all", pattern="^(" + "|".join(payables.FILTERS) + ")$"),  # the service's own list
    vendor_id: str | None = None,
    unit: str | None = Query(None, max_length=120),
    q: str | None = Query(None, max_length=80),
    month: str | None = _MONTH,
    page: int = Query(1, ge=1, le=1000),
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    tenant, today = _tenant(db, user)
    out = payables.list_bills(
        db, tenant, today, status=status, vendor_id=vendor_id, property_name=unit, q=q, month=month, page=page
    )
    out["units"] = sorted(set(accounts_pnl.unit_names(db, tenant.id).values()))
    return out


@router.post("/bills", status_code=201)
def add_bill(body: BillIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    out = payables.add_bill(db, tenant, user.id, body, today)
    db.commit()
    _notify_bill(db, tenant, out)
    return out


def _notify_bill(db: Session, tenant: Tenant, out: dict) -> None:
    if out.get("state") == "pending" and out.get("approval"):
        from app.services import approvals

        approvals.notify(db, tenant, approvals.get(db, tenant.id, out["approval"]["id"]))


@router.post("/bills/overhead/{bill_ref}/confirm")
def confirm_bill(bill_ref: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    """A draft (from the bills mailbox) or a rejected bill, checked: counted now, or sent for approval."""
    tenant, today = _tenant(db, user)
    out = payables.confirm_draft(db, tenant, user.id, bill_ref, today)
    db.commit()
    _notify_bill(db, tenant, out)
    _queue_sync(tenant.id)
    return out


@router.get("/bills/{bill_type}/{bill_ref}/receipt")
def bill_receipt(bill_type: str, bill_ref: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    from app.services import media_storage

    key = payables.receipt_key_of(db, user.tenant_id, bill_type, bill_ref)
    url = media_storage.get_presigned_media_url(key, expires_in=600) if key else None
    if not url:
        raise HTTPException(status_code=404, detail="No receipt on this bill")
    return {"url": url}


@router.get("/bills/{bill_type}/{bill_ref:path}")
def bill(bill_type: str, bill_ref: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    if bill_type not in ("ops", "overhead"):
        raise HTTPException(status_code=404, detail="Bill not found")
    tenant, today = _tenant(db, user)
    return payables.bill_detail(db, tenant, bill_type, bill_ref, today, viewer=user)


@router.patch("/bills/{bill_type}/{bill_ref:path}")
def change_bill(bill_type: str, bill_ref: str, body: BillPatch, user: User = Depends(_manage), db: Session = Depends(get_db)):
    if bill_type not in ("ops", "overhead"):
        raise HTTPException(status_code=404, detail="Bill not found")
    tenant, today = _tenant(db, user)
    out = payables.update_bill(db, tenant, user.id, bill_type, bill_ref, body, today)
    db.commit()
    _queue_sync(tenant.id)
    return out


@router.post("/receipts", status_code=202)
async def upload_receipt(
    file: UploadFile = File(...),
    bill_type: str | None = Form(None),
    bill_ref: str | None = Form(None),
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    import uuid

    from app.services import media_storage
    from app.services.ops_fleet_service import check_file

    raw = await file.read()
    ext = check_file(raw, file.content_type or "")
    tenant, _ = _tenant(db, user)
    key = media_storage.upload_bill_receipt(tenant.id, uuid.uuid4().hex, raw, file.content_type or "", ext)
    if bill_type and bill_ref:
        payables.attach_receipt(db, tenant, user.id, bill_type, bill_ref, key)
        db.commit()
    job = bill_receipts.start(tenant.id, key, readable=True)
    if not (bill_type and bill_ref):
        from app.workers.tasks.bill_receipts import read_receipt

        read_receipt.delay(tenant.id, job)
    return {"job_id": job, "receipt_key": key, "reading": not (bill_type and bill_ref)}


@router.get("/receipts/{job_id}")
def receipt_job(job_id: str, user: User = Depends(_manage)):
    job = bill_receipts.get(user.tenant_id, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="That receipt read has expired. Upload it again.")
    return job


@router.get("/pay-from")
def pay_from(user: User = Depends(_read), db: Session = Depends(get_db)):
    return {
        "accounts": [
            {"id": a.id, "code": a.code, "name": a.name, "group": a.group_key}
            for a in payables.pay_from_accounts(db, user.tenant_id)
        ],
        # paying a bill from the vendor's own advance uses this account (only when they have one left)
        "advance_account_id": (ledger_chart.accounts_by_key(db, user.tenant_id).get("advances:vendors") or LedgerAccount()).id,
    }


@router.get("/tds-suggest")
def tds_suggest(
    party_id: str | None = None,
    base: Decimal = Query(Decimal(0), ge=0),
    paid_on: date | None = None,
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    tenant, today = _tenant(db, user)
    return payables.suggest_tds(db, tenant, party_id, base, paid_on or today)


@router.get("/bill-payments")
def bill_payments(month: str | None = _MONTH, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    lo, hi = _month(month, today)
    rows = (
        db.query(BillPayment)
        .filter(BillPayment.tenant_id == tenant.id, BillPayment.paid_on.between(lo, hi))
        .order_by(BillPayment.paid_on.desc())
        .all()
    )
    return {"payments": [payables.payment_out(db, p) for p in rows]}


@router.post("/bill-payments", status_code=201)
def pay_bills(body: PayIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    p = payables.pay(db, tenant, user.id, body, today)
    db.commit()
    _after_pay(db, tenant, p)
    return payables.payment_out(db, p)


@router.post("/bill-payments/batch", status_code=201)
def pay_many(body: list[PayIn], user: User = Depends(_manage), db: Session = Depends(get_db)):
    """Pay several vendors at once (one payment each, all or none)."""
    if not 1 <= len(body) <= 30:
        raise HTTPException(status_code=422, detail="Pay 1 to 30 vendors at a time.")
    tenant, today = _tenant(db, user)
    paid = [payables.pay(db, tenant, user.id, b, today) for b in body]
    db.commit()
    for p in paid:
        _after_pay(db, tenant, p)
    return {"payments": [payables.payment_out(db, p) for p in paid]}


@router.post("/bill-payments/{payment_id}/void")
def void_payment(payment_id: str, body: VoidIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    p = payables.get_payment(db, tenant.id, payment_id)
    payables.void_payment(db, tenant, user.id, p, body.reason)
    db.commit()
    _queue_sync(tenant.id)
    return payables.payment_out(db, p)


# ── Bank accounts and statements ─────────────────────────────────────────────────────────────────────────────────────


def _names(db: Session, tenant_id: str) -> dict[str, str]:
    return dict(db.query(LedgerAccount.id, LedgerAccount.name).filter(LedgerAccount.tenant_id == tenant_id))


@router.get("/bank/accounts")
def bank_accounts(user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    sums = ledger_reports._sums(db, tenant.id, None, today)
    leds = {a.id: a for a in db.query(LedgerAccount).filter(LedgerAccount.tenant_id == tenant.id)}
    out = []
    for a in db.query(BankAccount).filter(BankAccount.tenant_id == tenant.id).order_by(BankAccount.created_at):
        d, c = sums.get(a.ledger_account_id, (Decimal(0), Decimal(0)))
        open_n = (
            db.query(BankStatementLine)
            .filter(BankStatementLine.bank_account_id == a.id, BankStatementLine.state.in_(("to_check", "suggested")))
            .count()
        )
        out.append(bank_import.account_out(a, leds.get(a.ledger_account_id), {"books_balance": float(money(d - c)), "to_check": open_n}))
    clearing = next((x for x in leds.values() if x.system_key == "clearing:razorpay"), None)
    unsettled = None
    if clearing is not None:
        d, c = sums.get(clearing.id, (Decimal(0), Decimal(0)))
        unsettled = float(money(d - c))
    from app.services.payment_reconcile_service import _keys

    return {
        "accounts": out,
        "razorpay_unsettled": unsettled,
        "razorpay_connected": _keys(db, tenant.id) is not None,
        "banks": bank_import.BANKS,
        "ledger_choices": [
            {"id": x.id, "code": x.code, "name": x.name}
            for x in sorted(leds.values(), key=lambda x: x.code)
            if x.group_key in ("bank", "cash") and x.is_active and x.id not in {a["ledger_account_id"] for a in out}
        ],
    }


@router.post("/bank/accounts", status_code=201)
def add_bank_account(body: BankAccountIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    from app.services.ledger_service import book

    if book(db, tenant.id) is None:
        raise HTTPException(status_code=409, detail="Start your books first (Accounts › Books).")
    a = bank_import.add_account(db, tenant, user.id, body)
    db.commit()
    return bank_import.account_out(a, db.get(LedgerAccount, a.ledger_account_id))


@router.patch("/bank/accounts/{account_id}")
def change_bank_account(account_id: str, body: BankAccountPatch, user: User = Depends(_manage), db: Session = Depends(get_db)):
    from app.core.audit import append_audit

    tenant, _ = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    v = body.model_dump(exclude_unset=True)
    for k, val in v.items():
        setattr(a, k, val)
    append_audit(db, tenant_id=tenant.id, actor_user_id=user.id, action="accounts.bank_account_changed",
                 target_type="bank_account", target_id=a.id, payload={"fields": sorted(v)})
    db.commit()
    return bank_import.account_out(a, db.get(LedgerAccount, a.ledger_account_id))


def _mapping(raw: str | None) -> dict | None:
    if not raw:
        return None
    try:
        return {k: v for k, v in ColumnMap.model_validate_json(raw).model_dump().items() if v}
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail="Pick at least the date column.") from exc


@router.post("/bank/accounts/{account_id}/preview")
async def preview_statement(
    account_id: str,
    file: UploadFile = File(...),
    column_map: str | None = Form(None),
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    tenant, _ = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    raw = await file.read()
    return bank_import.preview(db, tenant, a, raw, file.filename or "", _mapping(column_map))


@router.post("/bank/accounts/{account_id}/import", status_code=201)
async def import_statement(
    account_id: str,
    file: UploadFile = File(...),
    column_map: str | None = Form(None),
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    tenant, _ = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    raw = await file.read()
    imp = bank_import.import_file(db, tenant, user.id, a, raw, file.filename or "", _mapping(column_map))
    db.commit()
    _queue_sync(tenant.id)
    return {"import_id": imp.id, "rows": imp.rows, "added": imp.added, "duplicates": imp.duplicates}


@router.post("/bank/accounts/{account_id}/undo-import")
def undo_import(account_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    out = bank_import.undo_last_import(db, tenant, user.id, a)
    db.commit()
    return out


@router.get("/bank/accounts/{account_id}/statement")
def statement(
    account_id: str,
    month: str | None = _MONTH,
    show: str = Query("to_check", pattern=r"^(to_check|matched|excluded|all)$"),
    q: str | None = Query(None, max_length=80),
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    tenant, today = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    lo, hi = _month(month, today)
    if not month:
        hi = today
    base = db.query(BankStatementLine).filter(
        BankStatementLine.tenant_id == tenant.id,
        BankStatementLine.bank_account_id == a.id,
        BankStatementLine.line_date.between(lo, hi),
    )
    all_lines = base.order_by(BankStatementLine.line_date.desc(), BankStatementLine.created_at.desc(), BankStatementLine.seq.desc()).all()
    names = _names(db, tenant.id)
    states = {"to_check": ("to_check", "suggested"), "matched": ("matched",), "excluded": ("excluded",)}
    shown = [ln for ln in all_lines if show == "all" or ln.state in states[show]]
    rows = [bank_matching.line_out(ln, names) for ln in shown]
    if q:
        n = q.lower()
        rows = [r for r in rows if n in f"{r['description']} {r['reference'] or ''} {r['match_label'] or ''}".lower()]
    open_ = [ln for ln in all_lines if ln.state in states["to_check"]]
    last_imp = (
        db.query(BankImport)
        .filter(BankImport.bank_account_id == a.id, BankImport.undone_at.is_(None))
        .order_by(BankImport.created_at.desc())
        .first()
    )
    money_in = sum((money(ln.amount) for ln in all_lines if ln.amount > 0), Decimal(0))
    money_out = sum((money(ln.amount) for ln in all_lines if ln.amount < 0), Decimal(0))
    opening = bank_reconcile.statement_closing(db, tenant.id, a.id, lo - timedelta(days=1))
    if opening is None and all_lines and all_lines[-1].balance is not None:  # no earlier month: work back from its first line
        opening = money(all_lines[-1].balance) - money(all_lines[-1].amount)
    closing = bank_reconcile.statement_closing(db, tenant.id, a.id, hi)
    period_end = max((ln.line_date for ln in all_lines), default=hi)
    return {
        "account": bank_import.account_out(a, db.get(LedgerAccount, a.ledger_account_id)),
        "from": lo.isoformat(),
        "to": hi.isoformat(),
        "lines": rows,
        "counts": {
            "all": len(all_lines),
            "to_check": len(open_),
            "suggested": sum(1 for ln in all_lines if ln.state == "suggested"),
            "matched": sum(1 for ln in all_lines if ln.state == "matched"),
            "auto_matched": sum(1 for ln in all_lines if ln.state == "matched" and (ln.match_detail or {}).get("auto")),
            "excluded": sum(1 for ln in all_lines if ln.state == "excluded"),
        },
        "to_check_net": float(sum((money(ln.amount) for ln in open_), Decimal(0))),
        "money_in": float(money_in),
        "money_out": float(money_out),
        "opening": float(opening) if opening is not None else None,
        "closing": float(closing) if closing is not None else None,
        "last_import": (
            {"at": last_imp.created_at.isoformat() if last_imp.created_at else None, "filename": last_imp.filename,
             "added": last_imp.added, "duplicates": last_imp.duplicates}
            if last_imp else None
        ),
        "reconcile": bank_reconcile.status(db, tenant, a, period_end) if all_lines else None,
        "history": bank_reconcile.history(db, tenant.id, a.id),
    }


@router.post("/bank/accounts/{account_id}/run-rules")
def run_rules(account_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    out = bank_matching.run_rules(db, tenant, user.id, a, today)
    db.commit()
    if out.get("auto"):
        _queue_sync(tenant.id)
    return out


def _line(db: Session, tenant_id: str, line_id: str) -> tuple[BankStatementLine, BankAccount]:
    ln = bank_matching.get_line(db, tenant_id, line_id)
    return ln, bank_import.get_account(db, tenant_id, ln.bank_account_id)


def _settlement_payments(db: Session, tenant_id: str, settlement_id: str) -> list[dict]:
    from app.models.guest import Guest

    rows = (
        db.query(PaymentFee, StayPayment, Stay, Guest)
        .join(StayPayment, StayPayment.id == PaymentFee.stay_payment_id)
        .join(Stay, Stay.id == StayPayment.stay_id)
        .outerjoin(Guest, Guest.id == Stay.guest_id)
        .filter(PaymentFee.tenant_id == tenant_id, PaymentFee.settlement_id == settlement_id)
        .all()
    )
    units = accounts_pnl.unit_names(db, tenant_id)
    return [
        {"stay_id": s.id, "guest": (g.name if g else None) or "Guest", "unit": units.get(s.property_id),
         "check_in": s.check_in.isoformat() if s.check_in else None, "amount": float(money(p.amount)),
         "fee": float(money(f.fee)), "tax": float(money(f.tax))}
        for f, p, s, g in rows
    ]


def _candidates(db: Session, tenant: Tenant, ln: BankStatementLine, today: date) -> dict:
    """What a person may pick when the suggestion is wrong: records of the same amount within 30 days."""
    amt = money(ln.amount)
    lo, hi = ln.line_date - timedelta(days=30), ln.line_date + timedelta(days=30)
    taken = bank_matching._taken(db, tenant.id, bank_matching.RECORD_KINDS)
    out: list[dict] = []
    for p in db.query(StayPayment).filter(
        StayPayment.tenant_id == tenant.id, StayPayment.paid_on.between(lo, hi), StayPayment.method != "razorpay",
        StayPayment.amount == abs(amt),
    ):
        if ("payment", p.id) not in taken and (p.kind == "refund") == (amt < 0):
            out.append({"kind": "payment", "ref": p.id, "label": f"{'Refund' if p.kind == 'refund' else 'Guest payment'} · {p.paid_on:%d %b}",
                        "stay_id": p.stay_id})
    if amt > 0:
        for s in db.query(RazorpaySettlement).filter(
            RazorpaySettlement.tenant_id == tenant.id, RazorpaySettlement.amount == amt
        ):
            if ("settlement", s.settlement_id) not in taken:
                out.append({"kind": "settlement", "ref": s.settlement_id, "label": f"Razorpay payout · {s.items} payments"})
    else:
        for bp in db.query(BillPayment).filter(
            BillPayment.tenant_id == tenant.id, BillPayment.status == "posted", BillPayment.bank_line_id.is_(None),
            BillPayment.amount == -amt,
        ):
            out.append({"kind": "bill_payment", "ref": bp.id, "label": f"Vendor payment · {bp.paid_on:%d %b}"})
    bills = [
        {"bill_type": r["bill_type"], "bill_ref": r["bill_ref"], "label": r["label"], "vendor": r["vendor"],
         "open": r["open"], "due_on": r["due_on"], "tds_section": r["tds_section"], "party_id": r["party_id"]}
        for r in payables.all_bills(db, tenant, today)
        if r["settle"] == "owed" and r["open"] > 0
    ] if amt < 0 else []
    others = [
        {"id": b.id, "name": b.name}
        for b in db.query(BankAccount).filter(BankAccount.tenant_id == tenant.id, BankAccount.id != ln.bank_account_id,
                                              BankAccount.is_active.is_(True))
    ]
    # for one line made of several records (or less a bank charge): open records of the same direction near the date
    from app.models.guest import Guest

    near: list[dict] = []
    for p, gname in (
        db.query(StayPayment, Guest.name)
        .outerjoin(Stay, Stay.id == StayPayment.stay_id)
        .outerjoin(Guest, Guest.id == Stay.guest_id)
        .filter(StayPayment.tenant_id == tenant.id, StayPayment.method != "razorpay",
                StayPayment.paid_on.between(ln.line_date - timedelta(days=7), ln.line_date + timedelta(days=3)))
        .order_by(StayPayment.paid_on.desc()).limit(60)
    ):
        if ("payment", p.id) not in taken and (p.kind == "refund") == (amt < 0) and money(p.amount) <= abs(amt) * 2:
            who = f"{'Refund to' if p.kind == 'refund' else 'Payment from'} {gname or 'a guest'}"
            near.append({"kind": "payment", "ref": p.id, "amount": float(money(p.amount)),
                         "label": f"{who} · {p.paid_on:%d %b}", "stay_id": p.stay_id})
    if amt > 0:
        from app.models.accounts_more import OtaPayout

        for o in db.query(OtaPayout).filter(
            OtaPayout.tenant_id == tenant.id, OtaPayout.status == "posted", OtaPayout.payout_date.between(lo, hi)
        ):
            if ("ota_payout", o.id) not in taken:
                near.append({"kind": "ota_payout", "ref": o.id, "amount": float(money(o.net)),
                             "label": f"{o.channel.replace('_', ' ').title()} payout · {o.payout_date:%d %b}"})
    return {"records": out[:20], "open_bills": bills[:50], "other_banks": others, "near": near[:30]}


@router.get("/bank/lines/{line_id}")
def bank_line(line_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    ln, a = _line(db, tenant.id, line_id)
    names = _names(db, tenant.id)
    out = bank_matching.line_out(ln, names)
    kind = ln.match_kind or (ln.suggestion or {}).get("kind")
    ref = ln.match_ref or (ln.suggestion or {}).get("ref")
    if kind == "settlement" and ref:
        s = db.query(RazorpaySettlement).filter(RazorpaySettlement.tenant_id == tenant.id, RazorpaySettlement.settlement_id == ref).first()
        out["settlement"] = (
            {"id": s.settlement_id, "utr": s.utr, "settled_on": s.settled_on.isoformat() if s.settled_on else None,
             "amount": float(money(s.amount)), "fees": float(money(s.fees)), "tax": float(money(s.tax)),
             "payments": _settlement_payments(db, tenant.id, s.settlement_id)}
            if s else None
        )
        if s and not ln.match_detail:
            out["settlement_tax"] = float(money(s.tax))
    out["account_name"] = a.name
    keys = dict(db.query(LedgerAccount.system_key, LedgerAccount.name).filter(
        LedgerAccount.tenant_id == tenant.id, LedgerAccount.system_key.isnot(None)))
    tax = Decimal(str(out["settlement"]["tax"])) if out.get("settlement") else None
    out["posts"] = bank_matching.posts_entry(ln, a.name, names, keys, accounts_pnl.settings(tenant).claims_itc, tax)
    out["candidates"] = _candidates(db, tenant, ln, today) if ln.state != "matched" else None
    return out


@router.post("/bank/lines/{line_id}/match")
def match_line(line_id: str, body: MatchIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    ln, a = _line(db, tenant.id, line_id)
    if body.kind != "pay_bill" and not body.ref:
        raise HTTPException(status_code=422, detail="Pick what this line is.")
    if body.kind == "pay_bill" and not body.bills:
        if body.ref and "|" in body.ref:
            from app.schemas.payables import PayLine

            t, r = body.ref.split("|", 1)
            body.bills = [PayLine(bill_type=t, bill_ref=r, amount=abs(money(ln.amount)))]
        else:
            raise HTTPException(status_code=422, detail="Pick the bills this payment settles.")
    bank_matching.match(db, tenant, user.id, a, ln, body, today)
    db.commit()
    _queue_sync(tenant.id)
    return bank_matching.line_out(ln, _names(db, tenant.id))


@router.post("/bank/lines/{line_id}/exclude")
def exclude_line(line_id: str, body: ExcludeIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    ln, _a = _line(db, tenant.id, line_id)
    bank_matching.exclude(db, tenant, user.id, ln, body.reason)
    db.commit()
    return bank_matching.line_out(ln, _names(db, tenant.id))


@router.post("/bank/lines/{line_id}/undo")
def undo_line(line_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    ln, a = _line(db, tenant.id, line_id)
    bank_matching.undo(db, tenant, user.id, a, ln, today)
    db.commit()
    _queue_sync(tenant.id)
    return bank_matching.line_out(ln, _names(db, tenant.id))


# ── Rules ────────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/bank/rules")
def rules(user: User = Depends(_read), db: Session = Depends(get_db)):
    names = _names(db, user.tenant_id)
    rows = (
        db.query(BankMatchRule)
        .filter(BankMatchRule.tenant_id == user.tenant_id)
        .order_by(BankMatchRule.position, BankMatchRule.created_at)
        .all()
    )
    return {"rules": [bank_matching.rule_out(r, names) for r in rows]}


@router.post("/bank/rules", status_code=201)
def add_rule(body: RuleIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    r = bank_matching.save_rule(db, tenant, user.id, body)
    db.commit()
    return bank_matching.rule_out(r, _names(db, tenant.id))


def _rule(db: Session, tenant_id: str, rule_id: str) -> BankMatchRule:
    r = db.query(BankMatchRule).filter(BankMatchRule.id == rule_id, BankMatchRule.tenant_id == tenant_id).first()
    if r is None:
        raise HTTPException(status_code=404, detail="Rule not found")
    return r


@router.patch("/bank/rules/{rule_id}")
def change_rule(rule_id: str, body: RuleIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    r = bank_matching.save_rule(db, tenant, user.id, body, _rule(db, tenant.id, rule_id))
    db.commit()
    return bank_matching.rule_out(r, _names(db, tenant.id))


@router.delete("/bank/rules/{rule_id}", status_code=204)
def delete_rule(rule_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    from app.core.audit import append_audit

    tenant, _ = _tenant(db, user)
    r = _rule(db, tenant.id, rule_id)
    append_audit(db, tenant_id=tenant.id, actor_user_id=user.id, action="accounts.bank_rule_removed",
                 target_type="bank_rule", target_id=r.id, payload={"name": r.name})
    db.delete(r)
    db.commit()
    return Response(status_code=204)


# ── Reconcile ────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/bank/accounts/{account_id}/reconcile")
def reconcile_status(
    account_id: str, on: date, closing: Decimal | None = None, user: User = Depends(_read), db: Session = Depends(get_db)
):
    tenant, _ = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    return bank_reconcile.status(db, tenant, a, on, closing)


@router.post("/bank/accounts/{account_id}/reconcile", status_code=201)
def reconcile(account_id: str, body: ReconcileIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    rec = bank_reconcile.save(db, tenant, user.id, a, body.period_end, body.closing, body.note)
    db.commit()
    return {"id": rec.id, "period_end": rec.period_end.isoformat(), "closing": float(rec.closing)}


@router.post("/bank/accounts/{account_id}/reconcile/{rec_id}/undo")
def undo_reconcile(account_id: str, rec_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    a = bank_import.get_account(db, tenant.id, account_id)
    bank_reconcile.undo(db, tenant, user.id, a, rec_id)
    db.commit()
    return {"undone": rec_id}


@router.post("/bank/razorpay/sync", status_code=202)
def razorpay_sync(user: User = Depends(_manage), db: Session = Depends(get_db)):
    from app.services.payment_reconcile_service import _keys
    from app.workers.tasks.razorpay_fees import razorpay_fees_tenant

    if _keys(db, user.tenant_id) is None:
        raise HTTPException(status_code=409, detail="Connect Razorpay first (Settings › Payments).")
    razorpay_fees_tenant.delay(user.tenant_id)
    return {"queued": True}
