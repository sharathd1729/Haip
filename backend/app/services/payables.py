"""Money out (plan Phase 3, owner asked 15 Dec 2026): vendors, bills, paying them, TDS, what is owed and when.

A BILL is a cost HAIP already records, addressed as (bill_type, bill_ref):
- ("ops", <ops_expenses.id>): a bill on a booking or a unit (photographed by the ops team or typed on the file);
- ("overhead", "<account_expenses.id>:<YYYY-MM>"): an overhead, one bill per month when it repeats. The ref is the same
  as the ledger's overhead source id (services/ledger_posting.overheads), so a bill and its entry name each other.

How it was settled lives on the cost row (``settle``): ``paid`` = paid on the spot from a bank, cash, card or the
owner's pocket; ``owed`` = the vendor is paid later through a bill payment (``bill_payments`` + lines, TDS held back at
payment); NULL = not recorded (every bill before Phase 3). Status is computed, never stored: not_recorded | paid |
unpaid | part_paid, and ``overdue`` when an owed bill is past its due date. The ledger (ledger_posting) credits the
account it was paid from, "Vendors we owe", or "Paid from: not recorded" by the same field.
"""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from cryptography.fernet import InvalidToken
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.encryption import _get_fernet
from app.models.account_expense import AccountExpense
from app.models.ledger import LedgerAccount
from app.models.ops_files import OpsExpense, OpsFile
from app.models.payables import BillPayment, BillPaymentLine, MoneyParty
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.schemas.accounts import OVERHEAD_CATEGORIES
from app.services import accounts_pnl as pnl
from app.services import tds
from app.services.ledger_service import money

D0 = Decimal(0)
TOL = Decimal("0.01")
MSME_DAYS = 45  # income-tax rule 43B(h): an MSME bill unpaid after 45 days is not a cost that year
MONTHLY_LOOKBACK_DAYS = 730
PAY_FROM_GROUPS = ("bank", "cash", "equity", "payable")


# ── Small helpers ────────────────────────────────────────────────────────────────────────────────────────────────────


def _pan_enc(pan: str | None) -> tuple[str | None, str | None, str | None]:
    if not pan:
        return None, None, None
    enc = _get_fernet().encrypt(pan.encode()).decode()
    return enc, pan[-4:], hashlib.sha256(pan.encode()).hexdigest()


def pan_of(p: MoneyParty) -> str | None:
    if not p.pan_enc:
        return None
    try:
        return _get_fernet().decrypt(p.pan_enc.encode()).decode()
    except InvalidToken:
        return None


def _bank_enc(account: str | None, upi: str | None) -> str | None:
    if not account and not upi:
        return None
    return _get_fernet().encrypt(json.dumps({"account": account, "upi": upi}).encode()).decode()


def bank_of(p: MoneyParty) -> dict:
    """The vendor's account number and UPI id in full (for paying them; the endpoint audits each read)."""
    if not p.bank_enc:
        return {"account": None, "upi": None}
    try:
        return json.loads(_get_fernet().decrypt(p.bank_enc.encode()).decode())
    except (InvalidToken, ValueError):
        return {"account": None, "upi": None}


def _set_bank(p: MoneyParty, v: dict) -> bool:
    """Apply bank_account / upi from a body (popped from ``v``); True when they changed."""
    if "bank_account" not in v and "upi" not in v:
        return False
    cur = bank_of(p)
    account = v.pop("bank_account", cur.get("account"))
    upi = v.pop("upi", cur.get("upi"))
    if account == cur.get("account") and upi == cur.get("upi"):
        return False
    p.bank_enc = _bank_enc(account, upi)
    p.bank_last4 = account[-4:] if account else None
    p.has_upi = bool(upi)
    return True


def _check_guest(db: Session, tenant_id: str, guest_id: str | None) -> None:
    if not guest_id:
        return
    from app.models.guest import Guest

    if not db.query(Guest.id).filter(Guest.id == guest_id, Guest.tenant_id == tenant_id).first():
        raise HTTPException(status_code=422, detail="That guest is not part of this business.")


def _audit(db: Session, tenant_id: str, actor: str | None, action: str, target_type: str, target_id: str, payload):
    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor,
        action=action,
        target_type=target_type,
        target_id=target_id,
        payload=payload,
    )


def pay_from_accounts(db: Session, tenant_id: str) -> list[LedgerAccount]:
    """Where money can leave from: banks, cash, a card or loan the client added, the owner's capital (own pocket)."""
    rows = (
        db.query(LedgerAccount)
        .filter(
            LedgerAccount.tenant_id == tenant_id,
            LedgerAccount.is_active.is_(True),
            LedgerAccount.group_key.in_(PAY_FROM_GROUPS),
        )
        .order_by(LedgerAccount.code)
        .all()
    )
    return [
        a
        for a in rows
        if a.group_key in ("bank", "cash")
        or a.system_key == "equity:capital"
        or (a.group_key == "payable" and a.system_key is None)
    ]


def check_pay_from(db: Session, tenant_id: str, account_id: str) -> LedgerAccount:
    for a in pay_from_accounts(db, tenant_id):
        if a.id == account_id:
            return a
    raise HTTPException(status_code=422, detail="Pick a bank, cash, card or the owner's own money to pay from.")


# ── Vendors ──────────────────────────────────────────────────────────────────────────────────────────────────────────


def vendor_out(p: MoneyParty, open_amount: Decimal | None = None, advance: Decimal | None = None,
               guest_name: str | None = None) -> dict:
    return {
        "bank_holder": p.bank_holder,
        "bank_ifsc": p.bank_ifsc,
        "bank_last4": p.bank_last4,
        "has_bank": bool(p.bank_enc),
        "has_upi": bool(p.has_upi),
        "guest_id": p.guest_id,
        "guest_name": guest_name,
        "advance": float(money(advance)) if advance else 0.0,
        "id": p.id,
        "name": p.name,
        "gstin": p.gstin,
        "pan_last4": p.pan_last4,
        "has_pan": bool(p.pan_enc),
        "msme": p.msme,
        "tds_section": p.tds_section,
        "payment_terms_days": p.payment_terms_days,
        "default_account": p.default_account,
        "note": p.note,
        "is_active": p.is_active,
        "open": float(money(open_amount)) if open_amount is not None else None,
    }


def get_vendor(db: Session, tenant_id: str, vendor_id: str) -> MoneyParty:
    p = db.query(MoneyParty).filter(MoneyParty.id == vendor_id, MoneyParty.tenant_id == tenant_id).first()
    if p is None:
        raise HTTPException(status_code=404, detail="Vendor not found")
    return p


def add_vendor(db: Session, tenant: Tenant, actor: str | None, body) -> MoneyParty:
    v = body.model_dump()
    _check_guest(db, tenant.id, v.get("guest_id"))
    enc, last4, h = _pan_enc(v.pop("pan"))
    p = MoneyParty(tenant_id=tenant.id, created_by=actor, is_vendor=True, pan_enc=enc, pan_last4=last4, pan_hash=h)
    _set_bank(p, v)
    for k, val in v.items():
        setattr(p, k, val)
    p.state_code = p.gstin[:2] if p.gstin else None
    db.add(p)
    db.flush()
    _audit(db, tenant.id, actor, "accounts.vendor_added", "money_party", p.id, {"name": p.name, "msme": p.msme})
    return p


def change_vendor(db: Session, tenant: Tenant, actor: str | None, p: MoneyParty, body) -> list[str]:
    v = body.model_dump(exclude_unset=True)
    changed = []
    if v.get("guest_id"):
        _check_guest(db, tenant.id, v["guest_id"])
    if _set_bank(p, v):
        changed.append("bank")
    if "pan" in v:
        enc, last4, h = _pan_enc(v.pop("pan"))
        if h != p.pan_hash:
            p.pan_enc, p.pan_last4, p.pan_hash = enc, last4, h
            changed.append("pan")
    for k, val in v.items():
        if getattr(p, k) != val:
            setattr(p, k, val)
            changed.append(k)
    p.state_code = p.gstin[:2] if p.gstin else None
    if changed:
        _audit(db, tenant.id, actor, "accounts.vendor_changed", "money_party", p.id, {"fields": sorted(changed)})
    return changed


# ── Bills: one list over both cost tables ────────────────────────────────────────────────────────────────────────────


def _applied(db: Session, tenant_id: str, statuses=("posted",)) -> dict[tuple[str, str], Decimal]:
    out: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
    for t, ref, amt in (
        db.query(BillPaymentLine.bill_type, BillPaymentLine.bill_ref, BillPaymentLine.amount)
        .join(BillPayment, BillPayment.id == BillPaymentLine.payment_id)
        .filter(BillPaymentLine.tenant_id == tenant_id, BillPayment.status.in_(statuses))
    ):
        out[(t, ref)] += money(amt)
    return out


def _status(settle: str | None, amount: Decimal, paid: Decimal, due: date | None, today: date) -> tuple[str, bool]:
    if settle is None:
        return "not_recorded", False
    if settle == "paid":
        return "paid", False
    open_ = amount - paid
    if open_ <= TOL:
        return "paid", False
    late = due is not None and due < today
    return ("part_paid" if paid > TOL else "unpaid"), late


def _row(
    *,
    bill_type: str,
    ref: str,
    expense_id: str,
    label: str,
    account_key: str,
    account_label: str,
    bill_date: date,
    e,
    party: MoneyParty | None,
    unit: str | None,
    due: date | None,
    paid: Decimal,
    today: date,
    booking: str | None = None,
    repeats: bool = False,
) -> dict:
    amount = money(e.amount)
    gst = money(e.gst_amount) if e.gst_amount else D0
    state = getattr(e, "bill_state", None)
    status, late = _status(e.settle, amount, paid, due, today)
    open_ = amount - paid if e.settle == "owed" else D0
    if state:  # a draft from the mailbox, waiting for approval, or rejected: not counted and not payable yet
        status, late, open_ = STATE_STATUS[state], False, D0
    msme_late = bool(
        party is not None and party.msme and e.settle == "owed" and open_ > TOL and (today - bill_date).days > MSME_DAYS
    )
    return {
        "bill_type": bill_type,
        "bill_ref": ref,
        "expense_id": expense_id,
        "label": label,
        "account_key": account_key,
        "account": account_label,
        "vendor": party.name if party is not None else (e.vendor or None),
        "party_id": party.id if party is not None else None,
        "msme": bool(party is not None and party.msme),
        "tds_section": party.tds_section if party is not None else None,
        "bill_number": e.bill_number,
        "bill_date": bill_date.isoformat(),
        "due_on": due.isoformat() if due else None,
        "unit": unit,
        "booking_id": booking,
        "repeats": repeats,
        "amount": float(amount),
        "gst": float(gst),
        "paid": float(money(paid if e.settle == "owed" else (amount if e.settle == "paid" else D0))),
        "open": float(money(open_)),
        "settle": e.settle,
        "paid_from_account_id": e.paid_from_account_id,
        "status": status,
        "overdue": late,
        "msme_late": msme_late,
        "has_receipt": bool(getattr(e, "photo_key", None) or getattr(e, "receipt_key", None)),
        "state": state,
        "receipt_amount": float(money(e.receipt_amount)) if getattr(e, "receipt_amount", None) is not None else None,
    }


def all_bills(db: Session, tenant: Tenant, today: date) -> list[dict]:
    tid = tenant.id
    parties = {p.id: p for p in db.query(MoneyParty).filter(MoneyParty.tenant_id == tid)}
    units = pnl.unit_names(db, tid)
    applied = _applied(db, tid)
    files = {fid: sid for fid, sid in db.query(OpsFile.id, OpsFile.stay_id).filter(OpsFile.tenant_id == tid)}
    stay_props = dict(
        db.query(Stay.id, Stay.property_id).filter(Stay.tenant_id == tid, Stay.id.in_(set(files.values()) or {""}))
    )
    rows: list[dict] = []
    for e in db.query(OpsExpense).filter(OpsExpense.tenant_id == tid):
        day = pnl._bill_day(e)
        stay_id = files.get(e.file_id) if e.file_id else None
        prop = stay_props.get(stay_id) or e.property_id
        cat_label = pnl.BILL_LABELS.get(e.category, e.category.title())
        rows.append(
            _row(
                bill_type="ops",
                ref=e.id,
                expense_id=e.id,
                label=e.note or cat_label,
                account_key=f"bill:{e.category}",
                account_label=cat_label,
                bill_date=day,
                e=e,
                party=parties.get(e.party_id),
                unit=units.get(prop) if prop else None,
                due=e.due_on,
                paid=applied.get(("ops", e.id), D0),
                today=today,
                booking=stay_id,
            )
        )
    since = today - timedelta(days=MONTHLY_LOOKBACK_DAYS)
    for e in db.query(AccountExpense).filter(AccountExpense.tenant_id == tid, AccountExpense.spent_on <= today):
        cat_label = OVERHEAD_CATEGORIES.get(e.category, e.category.title())
        common = {
            "expense_id": e.id,
            "label": e.label,
            "account_key": f"overhead:{e.category}",
            "account_label": cat_label,
            "e": e,
            "party": parties.get(e.party_id),
            "unit": units.get(e.property_id) if e.property_id else None,
            "today": today,
        }
        if e.repeats != "monthly":
            ref = f"{e.id}:{e.spent_on:%Y-%m}"
            rows.append(
                _row(
                    bill_type="overhead",
                    ref=ref,
                    bill_date=e.spent_on,
                    due=e.due_on,
                    paid=applied.get(("overhead", ref), D0),
                    **common,
                )
            )
            continue
        cur = max(e.spent_on, since).replace(day=1)
        last = min(today, e.ends_on) if e.ends_on else today
        while cur <= last:
            on = max(cur, e.spent_on)
            if on <= last:
                ref = f"{e.id}:{cur:%Y-%m}"
                due = on + timedelta(days=e.due_days) if e.due_days is not None else None
                rows.append(
                    _row(
                        bill_type="overhead",
                        ref=ref,
                        bill_date=on,
                        due=due,
                        paid=applied.get(("overhead", ref), D0),
                        repeats=True,
                        **common,
                    )
                )
            cur = pnl._month_end(cur) + timedelta(days=1)
    return rows


FILTERS = ("all", "unpaid", "due_week", "overdue", "paid", "not_recorded", "drafts", "approval")
STATE_STATUS = {"draft": "draft", "pending": "waiting_approval", "rejected": "rejected"}


def _keep(r: dict, status: str, today: date) -> bool:
    owed_open = r["settle"] == "owed" and r["open"] > 0
    if status == "unpaid":
        return owed_open
    if status == "overdue":
        return owed_open and r["overdue"]
    if status == "due_week":
        return owed_open and r["due_on"] is not None and today.isoformat() <= r["due_on"] <= (today + timedelta(days=7)).isoformat()
    if status == "paid":
        return r["status"] == "paid"
    if status == "not_recorded":
        return r["status"] == "not_recorded"
    if status == "drafts":
        return r["state"] in ("draft", "rejected")
    if status == "approval":
        return r["state"] == "pending"
    return True


def list_bills(
    db: Session,
    tenant: Tenant,
    today: date,
    *,
    status: str = "all",
    vendor_id: str | None = None,
    property_name: str | None = None,
    q: str | None = None,
    month: str | None = None,
    page: int = 1,
    size: int = 50,
) -> dict:
    rows = [r for r in all_bills(db, tenant, today) if _keep(r, status, today)]
    if vendor_id:
        rows = [r for r in rows if r["party_id"] == vendor_id]
    if property_name:
        rows = [r for r in rows if r["unit"] == property_name]
    if month:
        rows = [r for r in rows if r["bill_date"][:7] == month]
    if q:
        needle = q.lower()
        rows = [
            r
            for r in rows
            if needle in " ".join(str(r[k] or "") for k in ("vendor", "label", "bill_number", "account")).lower()
        ]
    # Owed and open first (soonest due first), then the rest newest first.
    open_rows = sorted((r for r in rows if r["open"] > 0), key=lambda r: (r["due_on"] or "9999", r["bill_date"]))
    rest = sorted((r for r in rows if r["open"] <= 0), key=lambda r: r["bill_date"], reverse=True)
    rows = open_rows + rest
    total = len(rows)
    start = (page - 1) * size
    return {"total": total, "page": page, "size": size, "bills": rows[start : start + size]}


def _find(db: Session, tenant: Tenant, bill_type: str, bill_ref: str, today: date) -> dict:
    for r in all_bills(db, tenant, today):
        if r["bill_type"] == bill_type and r["bill_ref"] == bill_ref:
            return r
    raise HTTPException(status_code=404, detail="Bill not found")


def _expense_row(db: Session, tenant_id: str, bill_type: str, bill_ref: str):
    if bill_type == "ops":
        e = db.query(OpsExpense).filter(OpsExpense.id == bill_ref, OpsExpense.tenant_id == tenant_id).first()
    else:
        e = (
            db.query(AccountExpense)
            .filter(AccountExpense.id == bill_ref.split(":")[0], AccountExpense.tenant_id == tenant_id)
            .first()
        )
    if e is None:
        raise HTTPException(status_code=404, detail="Bill not found")
    return e


def _payments_of(db: Session, tenant_id: str, keys: list[tuple[str, str]]) -> list[dict]:
    if not keys:
        return []
    refs = {k[1] for k in keys}
    out = []
    for ln, pay in (
        db.query(BillPaymentLine, BillPayment)
        .join(BillPayment, BillPayment.id == BillPaymentLine.payment_id)
        .filter(BillPaymentLine.tenant_id == tenant_id, BillPaymentLine.bill_ref.in_(refs))
        .order_by(BillPayment.paid_on.desc())
    ):
        if (ln.bill_type, ln.bill_ref) in keys:
            out.append(
                {
                    "payment_id": pay.id,
                    "paid_on": pay.paid_on.isoformat(),
                    "applied": float(money(ln.amount)),
                    "amount": float(money(pay.amount)),
                    "tds_amount": float(money(pay.tds_amount)),
                    "tds_section": pay.tds_section,
                    "reference": pay.reference,
                    "status": pay.status,
                    "account_id": pay.account_id,
                }
            )
    return out


def bill_detail(db: Session, tenant: Tenant, bill_type: str, bill_ref: str, today: date, viewer=None) -> dict:
    """``viewer`` = the User looking: their Approve / Take back buttons depend on it."""
    r = _find(db, tenant, bill_type, bill_ref, today)
    warnings = []
    if r["msme_late"]:
        warnings.append(
            f"MSME vendor unpaid after {MSME_DAYS} days: the cost may not count against this year's income tax until "
            "it is paid (rule 43B(h)). Your CA confirms."
        )
    if r["bill_number"] and r["party_id"]:
        dupes = [
            x
            for x in all_bills(db, tenant, today)
            if x["party_id"] == r["party_id"]
            and (x["bill_number"] or "").lower() == r["bill_number"].lower()
            and (x["bill_type"], x["bill_ref"]) != (bill_type, bill_ref)
            and not (x["repeats"] and x["expense_id"] == r["expense_id"])
        ]
        if dupes:
            warnings.append(f"Another bill from this vendor has the same number ({r['bill_number']}).")
    if r["settle"] == "owed" and not r["has_receipt"]:
        warnings.append("No receipt photo on this bill.")
    if r["receipt_amount"] is not None and abs(Decimal(str(r["receipt_amount"])) - Decimal(str(r["amount"]))) > 1:
        warnings.append(
            f"The receipt says ₹{r['receipt_amount']:,.2f}, but the bill was saved as ₹{r['amount']:,.2f}. Check which is right."
        )
    accounts = {a.id: a.name for a in pay_from_accounts(db, tenant.id)}
    pays = _payments_of(db, tenant.id, [(bill_type, bill_ref)])
    for p in pays:
        p["account"] = accounts.get(p["account_id"])
    from app.models.accounts_more import ApprovalRequest
    from app.services import approvals

    req = (
        db.query(ApprovalRequest)
        .filter(ApprovalRequest.tenant_id == tenant.id, ApprovalRequest.doc_type == "bill",
                ApprovalRequest.doc_ref == f"{bill_type}|{bill_ref}")
        .order_by(ApprovalRequest.created_at.desc())
        .first()
    )
    return {
        **r,
        "approval": approvals.out(req, approvals.user_names(db, tenant.id), viewer, tenant if viewer is not None else None) if req is not None else None,
        "paid_from": accounts.get(r["paid_from_account_id"]) if r["paid_from_account_id"] else None,
        "payments": pays,
        "warnings": warnings,
        "posts": _posts_words(r, accounts, pnl.settings(tenant).claims_itc),
    }


def _posts_words(r: dict, accounts: dict, itc: bool) -> str:
    gst = Decimal(str(r["gst"])) if itc else D0
    cost = Decimal(str(r["amount"])) - gst
    head = f"Dr {r['account']} ₹{cost:,.2f}" + (f" · Dr Input GST ₹{gst:,.2f}" if gst else "")
    total = f"₹{Decimal(str(r['amount'])):,.2f}"
    if r["settle"] == "paid":
        return f"Bill: {head} · Cr {accounts.get(r['paid_from_account_id']) or 'the account it was paid from'} {total}."
    if r["settle"] == "owed":
        return f"Bill: {head} · Cr Vendors we owe {total}. Each payment: Dr Vendors we owe · Cr the bank, and Cr TDS payable for TDS held back."
    return f"Bill: {head} · Cr Paid from: not recorded {total}, until you say how it was paid."


def update_bill(db: Session, tenant: Tenant, actor: str | None, bill_type: str, bill_ref: str, body, today: date) -> dict:
    e = _expense_row(db, tenant.id, bill_type, bill_ref)
    if getattr(e, "bill_state", None) == "pending":
        raise HTTPException(status_code=409, detail="This bill is waiting for approval. Take it back to change it.")
    v = body.model_dump(exclude_unset=True)
    if "party_id" in v and v["party_id"]:
        party = get_vendor(db, tenant.id, v["party_id"])
        if not e.vendor or e.vendor != party.name:
            e.vendor = party.name
    else:
        party = db.get(MoneyParty, e.party_id) if e.party_id else None
    if "paid_from_account_id" in v and v["paid_from_account_id"]:
        check_pay_from(db, tenant.id, v["paid_from_account_id"])
    new_settle = v.get("settle", e.settle)
    if e.settle == "owed" and new_settle != "owed" and bill_has_payments(db, tenant.id, e.id, bill_type):
        raise HTTPException(status_code=409, detail="This bill has payments. Void them first to change how it is settled.")
    if new_settle == "paid" and not (v.get("paid_from_account_id") or e.paid_from_account_id):
        raise HTTPException(status_code=422, detail="Pick the bank, cash or card it was paid from.")
    if "due_days" in v and bill_type == "ops":
        v.pop("due_days")
    before = {k: getattr(e, k) for k in v}
    for k, val in v.items():
        setattr(e, k, val)
    if new_settle != "paid":
        e.paid_from_account_id = None
    if (
        new_settle == "owed"
        and party is not None
        and party.payment_terms_days is not None
        and "due_on" not in v
        and e.due_on is None
    ):
        if bill_type == "ops":
            e.due_on = pnl._bill_day(e) + timedelta(days=party.payment_terms_days)
        elif e.repeats == "monthly":
            e.due_days = e.due_days if e.due_days is not None else party.payment_terms_days
        else:
            e.due_on = e.spent_on + timedelta(days=party.payment_terms_days)
    changed = sorted(k for k in v if before[k] != getattr(e, k))
    if changed:
        _audit(
            db, tenant.id, actor, "accounts.bill_changed", f"bill_{bill_type}", bill_ref, {"fields": changed, "settle": e.settle}
        )
    db.flush()
    return bill_detail(db, tenant, bill_type, bill_ref, today)


# ── Paying bills ─────────────────────────────────────────────────────────────────────────────────────────────────────


def payment_out(db: Session, p: BillPayment) -> dict:
    lines = db.query(BillPaymentLine).filter(BillPaymentLine.payment_id == p.id).all()
    party = db.get(MoneyParty, p.party_id) if p.party_id else None
    acct = db.get(LedgerAccount, p.account_id)
    return {
        "id": p.id,
        "paid_on": p.paid_on.isoformat(),
        "vendor": party.name if party else None,
        "party_id": p.party_id,
        "account_id": p.account_id,
        "account": acct.name if acct else None,
        "amount": float(money(p.amount)),
        "tds_amount": float(money(p.tds_amount)),
        "tds_section": p.tds_section,
        "reference": p.reference,
        "note": p.note,
        "status": p.status,
        "kind": p.kind or "payment",
        "bank_line_id": p.bank_line_id,
        "lines": [{"bill_type": ln.bill_type, "bill_ref": ln.bill_ref, "amount": float(money(ln.amount))} for ln in lines],
    }


def _system_account(db: Session, tenant: Tenant, key: str) -> LedgerAccount:
    from app.services import ledger_chart

    return ledger_chart.ensure(db, tenant, key, ledger_chart.accounts_by_key(db, tenant.id))


def advances_left(db: Session, tenant_id: str) -> dict[str, Decimal]:
    """Per vendor: advances paid (TDS included) less what bills have taken from them."""
    from app.services import ledger_chart

    adv = ledger_chart.accounts_by_key(db, tenant_id).get("advances:vendors")
    out: dict[str, Decimal] = defaultdict(Decimal)
    for pid, kind, acct, amt, t in db.query(
        BillPayment.party_id, BillPayment.kind, BillPayment.account_id, BillPayment.amount, BillPayment.tds_amount
    ).filter(BillPayment.tenant_id == tenant_id, BillPayment.status.in_(("posted", "pending"))):
        if kind == "advance":
            out[pid] += money(amt) + money(t)
        elif adv is not None and acct == adv.id:
            out[pid] -= money(amt) + money(t)
    return {k: v for k, v in out.items() if v > TOL}


def _hold_for_approval(db, tenant, actor, p: BillPayment, summary: str, bank_line_id) -> None:
    from app.services import approvals

    if bank_line_id:  # the money already left the bank: nothing to approve
        return
    steps = approvals.needed(tenant, "bill_payment", money(p.amount) + money(p.tds_amount))
    if steps:
        p.status = "pending"
        approvals.request(db, tenant, actor, "bill_payment", p.id, money(p.amount) + money(p.tds_amount), summary, steps)


def pay(db: Session, tenant: Tenant, actor: str | None, body, today: date, *, bank_line_id: str | None = None) -> BillPayment:
    """Pay one or several owed bills of one vendor. ``body.mode`` pay | tds_only (see schemas/payables.PayIn). Paying
    from "Advances paid to vendors" uses up that vendor's advance (no TDS: it was taken on the advance)."""
    if body.paid_on > today:
        raise HTTPException(status_code=422, detail="A payment cannot be dated in the future.")
    bills = {(r["bill_type"], r["bill_ref"]): r for r in all_bills(db, tenant, today)}
    held = _applied(db, tenant.id, ("pending",))
    party_ids = set()
    for ln in body.lines:
        r = bills.get((ln.bill_type, ln.bill_ref))
        if r is None:
            raise HTTPException(status_code=404, detail="A bill in this payment was not found.")
        if r["state"]:
            raise HTTPException(status_code=409, detail=f"“{r['label']}” is not approved yet.")
        if r["settle"] != "owed":
            raise HTTPException(status_code=409, detail=f"“{r['label']}” is not marked as owed to a vendor.")
        left = Decimal(str(r["open"])) - held.get((ln.bill_type, ln.bill_ref), D0)
        if money(ln.amount) > left + TOL:
            raise HTTPException(status_code=422, detail=f"“{r['label']}” has only ₹{max(left, D0):,.2f} left to pay.")
        party_ids.add(r["party_id"])
    if len(party_ids) > 1:
        raise HTTPException(status_code=422, detail="Pay one vendor at a time.")
    party_id = next(iter(party_ids))
    gross = sum((money(ln.amount) for ln in body.lines), D0)
    mode = getattr(body, "mode", "pay")
    if mode == "tds_only":
        account_id = _system_account(db, tenant, "tax:tds_payable").id
        amount = D0
    else:
        adv = _system_account(db, tenant, "advances:vendors") if body.account_id else None
        if adv is not None and body.account_id == adv.id:
            if not party_id:
                raise HTTPException(status_code=422, detail="Only a vendor's own bills can be paid from their advance.")
            if body.tds_amount:
                raise HTTPException(status_code=422, detail="TDS was taken when the advance was paid; leave it at none.")
            if gross > advances_left(db, tenant.id).get(party_id, D0) + TOL:
                raise HTTPException(status_code=422, detail="That is more than is left of this vendor's advance.")
        else:
            check_pay_from(db, tenant.id, body.account_id)
        account_id = body.account_id
        amount = gross - money(body.tds_amount)
    p = BillPayment(
        tenant_id=tenant.id,
        party_id=party_id,
        paid_on=body.paid_on,
        account_id=account_id,
        amount=amount,
        tds_amount=money(body.tds_amount),
        tds_section=body.tds_section if body.tds_amount else None,
        reference=body.reference,
        note=body.note,
        bank_line_id=bank_line_id,
        created_by=actor,
        kind="payment",
    )
    db.add(p)
    db.flush()
    for ln in body.lines:
        db.add(
            BillPaymentLine(
                tenant_id=tenant.id, payment_id=p.id, bill_type=ln.bill_type, bill_ref=ln.bill_ref, amount=money(ln.amount)
            )
        )
    db.flush()
    vendor = db.get(MoneyParty, party_id).name if party_id else "a vendor"
    _hold_for_approval(db, tenant, actor, p, f"Pay {vendor} ₹{gross:,.2f} ({len(body.lines)} bill{'s' if len(body.lines) > 1 else ''})", bank_line_id)
    _audit(
        db,
        tenant.id,
        actor,
        "accounts.bill_paid" if mode == "pay" else "accounts.bill_tds_booked",
        "bill_payment",
        p.id,
        {"bills": len(body.lines), "amount": str(p.amount), "tds": str(p.tds_amount), "status": p.status},
    )
    return p


def pay_advance(db: Session, tenant: Tenant, actor: str | None, body, today: date) -> BillPayment:
    """Pay a vendor before a bill exists: Dr Advances paid to vendors · Cr the account (· Cr TDS payable)."""
    if body.paid_on > today:
        raise HTTPException(status_code=422, detail="A payment cannot be dated in the future.")
    party = get_vendor(db, tenant.id, body.party_id)
    check_pay_from(db, tenant.id, body.account_id)
    _system_account(db, tenant, "advances:vendors")
    p = BillPayment(
        tenant_id=tenant.id, party_id=party.id, paid_on=body.paid_on, account_id=body.account_id, amount=money(body.amount),
        tds_amount=money(body.tds_amount), tds_section=body.tds_section if body.tds_amount else None,
        reference=body.reference, note=body.note, created_by=actor, kind="advance",
    )
    db.add(p)
    db.flush()
    _hold_for_approval(db, tenant, actor, p, f"Advance to {party.name} ₹{money(body.amount):,.2f}", None)
    _audit(db, tenant.id, actor, "accounts.vendor_advance_paid", "bill_payment", p.id,
           {"amount": str(p.amount), "tds": str(p.tds_amount), "status": p.status})
    return p


def netting(db: Session, tenant: Tenant, actor: str | None, party: MoneyParty, body, today: date) -> BillPayment:
    """A partner who is both customer and vendor: what they owe on a booking is set against what we owe them, in one
    go. Makes a guest payment on the booking (method "netting") and a vendor payment (kind netting) of the same amount;
    both post through "Set against what they owe us", which nets to nothing."""
    from app.models.stay_finance import StayPayment
    from app.services import booking_service

    if not party.guest_id:
        raise HTTPException(status_code=422, detail="Link this vendor to the guest or agent they also are first.")
    if body.on > today:
        raise HTTPException(status_code=422, detail="It cannot be dated in the future.")
    stay = db.query(Stay).filter(Stay.id == body.stay_id, Stay.tenant_id == tenant.id).first()
    if stay is None or stay.guest_id != party.guest_id:
        raise HTTPException(status_code=422, detail="Pick a booking of the guest this vendor is linked to.")
    owed_us = Decimal(str(booking_service.financials_for(db, tenant.id, [stay])[stay.id]["outstanding"]))
    amount = money(body.amount)
    if amount > owed_us + TOL:
        raise HTTPException(status_code=422, detail=f"They owe only ₹{owed_us:,.2f} on that booking.")
    held = _applied(db, tenant.id, ("pending",))
    open_bills = sorted(
        (r for r in all_bills(db, tenant, today) if r["party_id"] == party.id and r["settle"] == "owed" and r["open"] > 0 and not r["state"]),
        key=lambda r: (r["due_on"] or r["bill_date"], r["bill_date"]),
    )
    left, lines = amount, []
    for r in open_bills:
        avail = Decimal(str(r["open"])) - held.get((r["bill_type"], r["bill_ref"]), D0)
        take = min(avail, left)
        if take > TOL:
            lines.append((r["bill_type"], r["bill_ref"], money(take)))
            left -= take
        if left <= TOL:
            break
    if left > TOL:
        raise HTTPException(status_code=422, detail=f"We owe this vendor only ₹{amount - left:,.2f} on open bills.")
    sp = StayPayment(
        tenant_id=tenant.id, stay_id=stay.id, kind="payment", amount=amount, method="netting",
        reference="Set against vendor bills", paid_on=body.on, notes=body.note, created_by=actor,
    )
    db.add(sp)
    db.flush()
    p = BillPayment(
        tenant_id=tenant.id, party_id=party.id, paid_on=body.on, account_id=_system_account(db, tenant, "clearing:netting").id,
        amount=amount, tds_amount=D0, reference="Set against their booking", note=body.note, created_by=actor,
        kind="netting", stay_payment_id=sp.id,
    )
    db.add(p)
    db.flush()
    for t, ref, amt in lines:
        db.add(BillPaymentLine(tenant_id=tenant.id, payment_id=p.id, bill_type=t, bill_ref=ref, amount=amt))
    db.flush()
    _audit(db, tenant.id, actor, "accounts.vendor_netted", "bill_payment", p.id,
           {"amount": str(amount), "stay_id": stay.id, "bills": len(lines)})
    return p


def netting_bookings(db: Session, tenant: Tenant, party: MoneyParty) -> list[dict]:
    """The linked guest's bookings that still owe money (what netting can be set against)."""
    from app.services import booking_service

    if not party.guest_id:
        return []
    stays = db.query(Stay).filter(Stay.tenant_id == tenant.id, Stay.guest_id == party.guest_id, Stay.status != "cancelled").all()
    fin = booking_service.financials_for(db, tenant.id, stays)
    units = pnl.unit_names(db, tenant.id)
    return [
        {"stay_id": s.id, "check_in": s.check_in.isoformat(), "unit": units.get(s.property_id), "owed": fin[s.id]["outstanding"]}
        for s in sorted(stays, key=lambda s: s.check_in, reverse=True)
        if fin[s.id]["outstanding"] > 0
    ]


def get_payment(db: Session, tenant_id: str, payment_id: str) -> BillPayment:
    p = db.query(BillPayment).filter(BillPayment.id == payment_id, BillPayment.tenant_id == tenant_id).first()
    if p is None:
        raise HTTPException(status_code=404, detail="Payment not found")
    return p


def void_payment(db: Session, tenant: Tenant, actor: str | None, p: BillPayment, reason: str) -> None:
    from app.models.banking import BankStatementLine

    if p.status != "posted":
        raise HTTPException(status_code=409, detail="Only a made payment can be voided (one waiting for approval is taken back instead).")
    if p.kind == "advance" and advances_left(db, tenant.id).get(p.party_id, D0) < money(p.amount) + money(p.tds_amount) - TOL:
        raise HTTPException(status_code=409, detail="Bills have already been paid from this advance. Void those first.")
    if p.bank_line_id:
        line = db.get(BankStatementLine, p.bank_line_id)
        if line is not None and line.reconciliation_id:
            raise HTTPException(status_code=409, detail="Its bank line is in a reconciled month. Undo that month first.")
        if line is not None:
            line.state, line.match_kind, line.match_ref, line.match_detail = "to_check", None, None, None
            line.matched_by = line.matched_at = None
    if p.kind == "netting" and p.stay_payment_id:
        from app.models.stay_finance import StayPayment

        sp = db.get(StayPayment, p.stay_payment_id)
        if sp is not None:
            db.delete(sp)
            db.flush()
    p.status = "void"
    p.voided_by = actor
    p.voided_at = datetime.now(UTC)
    _audit(db, tenant.id, actor, "accounts.bill_payment_voided", "bill_payment", p.id, {"reason": reason[:200]})


def suggest_tds(db: Session, tenant: Tenant, party_id: str | None, base: Decimal, paid_on: date) -> dict:
    """What TDS to hold back on this payment: the vendor's section, its rate and the threshold words. A suggestion only;
    the person may change the amount."""
    if not party_id:
        return {"section": None, "rate": None, "amount": 0, "note": None, "ca_note": tds.CA_NOTE}
    party = get_vendor(db, tenant.id, party_id)
    if not party.tds_section:
        return {"section": None, "rate": None, "amount": 0, "note": None, "ca_note": tds.CA_NOTE}
    pan = pan_of(party)
    pct = tds.rate(party.tds_section, pan)
    fy0 = tds.fy_start(paid_on)
    same = db.query(MoneyParty.id).filter(MoneyParty.tenant_id == tenant.id)
    same = same.filter(MoneyParty.pan_hash == party.pan_hash) if party.pan_hash else same.filter(MoneyParty.id == party.id)
    year = month = D0
    for pdate, amt, t in db.query(BillPayment.paid_on, BillPayment.amount, BillPayment.tds_amount).filter(
        BillPayment.tenant_id == tenant.id,
        BillPayment.status == "posted",
        BillPayment.party_id.in_([r[0] for r in same]),
        BillPayment.paid_on >= fy0,
    ):
        year += money(amt) + money(t)
        if (pdate.year, pdate.month) == (paid_on.year, paid_on.month):
            month += money(amt) + money(t)
    note = tds.threshold_note(party.tds_section, base, year + base, month + base)
    applies = note is not None and "close to" not in note
    return {
        "section": party.tds_section,
        "rate": float(pct) if pct is not None else None,
        "amount": float(tds.amount(base, pct)) if applies else 0,
        "note": note or tds.below_note(party.tds_section),
        "no_pan": pan is None,
        "ca_note": tds.CA_NOTE,
    }


# ── What is owed, by when ────────────────────────────────────────────────────────────────────────────────────────────


def summary(db: Session, tenant: Tenant, today: date) -> dict:
    rows = all_bills(db, tenant, today)
    owed = [r for r in rows if r["settle"] == "owed" and r["open"] > 0]
    week_end = (today + timedelta(days=7)).isoformat()
    due_week = [r for r in owed if r["due_on"] and today.isoformat() <= r["due_on"] <= week_end]
    late = [r for r in owed if r["overdue"]]
    ms = today.replace(day=1)
    paid_month = [
        p
        for p in db.query(BillPayment).filter(
            BillPayment.tenant_id == tenant.id, BillPayment.status == "posted", BillPayment.paid_on >= ms
        )
    ]
    buckets = {"not_due": D0, "1_30": D0, "31_60": D0, "61_90": D0, "over_90": D0}
    for r in owed:
        due = date.fromisoformat(r["due_on"] or r["bill_date"])
        days = (today - due).days
        key = "not_due" if days <= 0 else "1_30" if days <= 30 else "31_60" if days <= 60 else "61_90" if days <= 90 else "over_90"
        buckets[key] += Decimal(str(r["open"]))
    tds_rows: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
    for p in db.query(BillPayment).filter(
        BillPayment.tenant_id == tenant.id,
        BillPayment.status == "posted",
        BillPayment.tds_amount > 0,
        BillPayment.paid_on >= tds.fy_start(today),
    ):
        tds_rows[(p.paid_on.strftime("%Y-%m"), p.tds_section or "")] += money(p.tds_amount)
    tds_months: dict[str, dict] = {}
    for (ym, sec), amt in sorted(tds_rows.items(), reverse=True):
        y, m = map(int, ym.split("-"))
        t = tds_months.setdefault(ym, {"month": ym, "due_on": tds.due_date(date(y, m, 1)).isoformat(), "total": 0.0, "sections": []})
        t["total"] += float(amt)
        t["sections"].append({"section": sec, "amount": float(amt)})

    def tot(rs):
        return float(sum((Decimal(str(r["open"])) for r in rs), D0))

    return {
        "today": today.isoformat(),
        "unpaid": {"amount": tot(owed), "count": len(owed)},
        "due_week": {"amount": tot(due_week), "count": len(due_week), "to": week_end},
        "overdue": {"amount": tot(late), "count": len(late)},
        "paid_month": {
            "amount": float(sum((money(p.amount) for p in paid_month), D0)),
            "count": len(paid_month),
            "tds": float(sum((money(p.tds_amount) for p in paid_month), D0)),
        },
        "not_recorded": {"count": sum(1 for r in rows if r["status"] == "not_recorded")},
        "aged": {k: float(v) for k, v in buckets.items()},
        "msme_late": [
            {"bill_type": r["bill_type"], "bill_ref": r["bill_ref"], "vendor": r["vendor"], "open": r["open"], "bill_date": r["bill_date"]}
            for r in owed
            if r["msme_late"]
        ],
        "tds_to_pay": list(tds_months.values())[:6],
        "tds_ca_note": tds.CA_NOTE,
    }


def vendors_with_open(db: Session, tenant: Tenant, today: date, include_inactive: bool = False) -> list[dict]:
    open_by: dict[str, Decimal] = defaultdict(Decimal)
    for r in all_bills(db, tenant, today):
        if r["party_id"] and r["settle"] == "owed":
            open_by[r["party_id"]] += Decimal(str(r["open"]))
    q = db.query(MoneyParty).filter(MoneyParty.tenant_id == tenant.id, MoneyParty.is_vendor.is_(True))
    if not include_inactive:
        q = q.filter(MoneyParty.is_active.is_(True))
    adv = advances_left(db, tenant.id)
    parties = q.order_by(MoneyParty.name).all()
    gids = {p.guest_id for p in parties if p.guest_id}
    gnames: dict[str, str] = {}
    if gids:
        from app.models.guest import Guest

        gnames = {g: n for g, n in db.query(Guest.id, Guest.name).filter(Guest.tenant_id == tenant.id, Guest.id.in_(gids))}
    return [vendor_out(p, open_by.get(p.id, D0), adv.get(p.id), gnames.get(p.guest_id)) for p in parties]


def bill_has_payments(db: Session, tenant_id: str, expense_id: str, bill_type: str) -> bool:
    q = (
        db.query(BillPaymentLine.id)
        .join(BillPayment, BillPayment.id == BillPaymentLine.payment_id)
        .filter(BillPaymentLine.tenant_id == tenant_id, BillPayment.status == "posted", BillPaymentLine.bill_type == bill_type)
    )
    q = q.filter(BillPaymentLine.bill_ref == expense_id) if bill_type == "ops" else q.filter(
        BillPaymentLine.bill_ref.like(f"{expense_id}:%")
    )
    return q.first() is not None


def unit_ids(db: Session, tenant_id: str) -> dict[str, str]:
    return dict(db.query(Property.id, Property.name).filter(Property.tenant_id == tenant_id))


def add_bill(db: Session, tenant: Tenant, actor: str | None, body, today: date) -> dict:
    """Add bill: an overhead cost with who it is from, its number, due date and how it is settled."""
    from types import SimpleNamespace

    if body.bill_date > today:
        raise HTTPException(status_code=422, detail="A bill cannot be dated in the future.")
    party = get_vendor(db, tenant.id, body.party_id) if body.party_id else None
    if body.paid_from_account_id:
        check_pay_from(db, tenant.id, body.paid_from_account_id)
    if body.receipt_key and not body.receipt_key.startswith(f"{tenant.id}/accounts/receipts/"):
        raise HTTPException(status_code=422, detail="That receipt is not from this workspace.")
    base = SimpleNamespace(
        model_dump=lambda: {
            "label": body.label,
            "category": body.category,
            "amount": body.amount,
            "gst_amount": body.gst_amount,
            "spent_on": body.bill_date,
            "repeats": "none",
            "ends_on": None,
            "property_id": body.property_id,
            "vendor": party.name if party else None,
            "note": body.note,
        }
    )
    e = pnl.add_expense(db, tenant, actor, base)
    e.party_id = party.id if party else None
    e.bill_number = body.bill_number
    e.settle = body.settle
    e.paid_from_account_id = body.paid_from_account_id if body.settle == "paid" else None
    e.receipt_key = body.receipt_key
    e.receipt_amount = body.receipt_amount
    e.due_on = body.due_on or (
        body.bill_date + timedelta(days=party.payment_terms_days)
        if body.settle == "owed" and party is not None and party.payment_terms_days is not None
        else None
    )
    db.flush()
    ref = f"{e.id}:{e.spent_on:%Y-%m}"
    send_for_approval(db, tenant, actor, e, ref)
    return bill_detail(db, tenant, "overhead", ref, today)


def send_for_approval(db: Session, tenant: Tenant, actor: str | None, e: AccountExpense, ref: str) -> bool:
    """When bills need approval: the bill waits (bill_state pending, not counted) until approved. True if it waits."""
    from app.services import approvals

    steps = approvals.needed(tenant, "bill", money(e.amount))
    if not steps:
        e.bill_state = None
        return False
    e.bill_state = "pending"
    approvals.request(
        db, tenant, actor, "bill", f"overhead|{ref}", money(e.amount),
        f"{e.label}{f' from {e.vendor}' if e.vendor else ''}, ₹{money(e.amount):,.2f}", steps,
    )
    return True


def confirm_draft(db: Session, tenant: Tenant, actor: str | None, bill_ref: str, today: date) -> dict:
    """A draft (from the bills mailbox) or a rejected bill, checked by a person: counted now, or sent for approval."""
    e = _expense_row(db, tenant.id, "overhead", bill_ref)
    if e.bill_state not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="This bill is not a draft.")
    if e.settle == "paid" and not e.paid_from_account_id:
        raise HTTPException(status_code=422, detail="Say where it was paid from, or mark it as owed.")
    waits = send_for_approval(db, tenant, actor, e, bill_ref)
    _audit(db, tenant.id, actor, "accounts.bill_confirmed", "bill_overhead", bill_ref, {"waits_for_approval": waits})
    db.flush()
    return bill_detail(db, tenant, "overhead", bill_ref, today)


def receipt_key_of(db: Session, tenant_id: str, bill_type: str, bill_ref: str) -> str | None:
    e = _expense_row(db, tenant_id, bill_type, bill_ref)
    return getattr(e, "receipt_key", None) or getattr(e, "photo_key", None)


def attach_receipt(db: Session, tenant: Tenant, actor: str | None, bill_type: str, bill_ref: str, key: str) -> None:
    if bill_type != "overhead":
        raise HTTPException(status_code=409, detail="Bills on a booking keep the photo the ops team sent.")
    e = _expense_row(db, tenant.id, bill_type, bill_ref)
    e.receipt_key = key
    _audit(db, tenant.id, actor, "accounts.bill_changed", "bill_overhead", bill_ref, {"fields": ["receipt"]})


def vendor_statement(db: Session, tenant: Tenant, party: MoneyParty, today: date, start: date | None = None) -> dict:
    """Everything with one vendor in date order, with what we owe them after each line (below zero = they hold an
    advance of ours). Bills paid on the spot are listed but move nothing. A bill paid from their advance shows as a
    note: the advance itself was the money."""
    from app.services import ledger_chart

    adv = ledger_chart.accounts_by_key(db, tenant.id).get("advances:vendors")
    accts = {a.id: a.name for a in pay_from_accounts(db, tenant.id)}
    rows: list[dict] = []
    for r in all_bills(db, tenant, today):
        if r["party_id"] != party.id or r["state"]:
            continue
        owed = r["settle"] == "owed"
        rows.append({
            "on": r["bill_date"], "kind": "bill", "text": r["label"] + (f" · bill {r['bill_number']}" if r.get("bill_number") else ""),
            "debit": r["amount"] if owed else 0.0, "credit": 0.0, "note": None if owed else "Paid on the spot",
            "bill_type": r["bill_type"], "bill_ref": r["bill_ref"],
        })
    for p in db.query(BillPayment).filter(
        BillPayment.tenant_id == tenant.id, BillPayment.party_id == party.id, BillPayment.status == "posted"
    ):
        total = float(money(p.amount) + money(p.tds_amount))
        from_adv = adv is not None and p.account_id == adv.id
        text = {"advance": "Advance paid", "netting": "Set against their booking"}.get(p.kind or "payment", "Payment")
        rows.append({
            "on": p.paid_on.isoformat(), "kind": p.kind or "payment",
            "text": f"{text}{f' from {accts[p.account_id]}' if p.account_id in accts else ''}" + (f" · {p.reference}" if p.reference else ""),
            "debit": 0.0, "credit": 0.0 if from_adv else total,
            "note": f"₹{total:,.2f} taken from their advance" if from_adv else (f"TDS ₹{float(p.tds_amount):,.2f} held back" if p.tds_amount else None),
            "payment_id": p.id,
        })
    order = {"bill": 0, "advance": 1, "payment": 2, "netting": 2}
    rows.sort(key=lambda r: (r["on"], order.get(r["kind"], 3)))
    bal = D0
    opening = D0
    out = []
    for r in rows:
        bal += Decimal(str(r["debit"])) - Decimal(str(r["credit"]))
        if start and r["on"] < start.isoformat():
            opening = bal
            continue
        out.append({**r, "balance": float(bal)})
    return {
        "vendor": vendor_out(party),
        "from": start.isoformat() if start else None,
        "opening": float(opening),
        "rows": out,
        "closing": float(bal),
        "advance_left": float(advances_left(db, tenant.id).get(party.id, D0)),
    }
