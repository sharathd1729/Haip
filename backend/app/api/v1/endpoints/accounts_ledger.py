"""Accounts › Books: the double-entry ledger (services/ledger_*; plan Phase 1). Reading = revenue.read, changing =
money.manage (owner and manager); "Start again" is the owner's alone. Every change is audited (ledger.*).

GET    /accounts/ledger/status                        books on or not, start date, last posting, things to know
POST   /accounts/ledger/start {start_on}              start keeping books (the 1st of a month), posts at once
POST   /accounts/ledger/reset {confirm:"RESET"}       owner: remove every entry so the start date can change
POST   /accounts/ledger/sync                          post now (also every 15 minutes by Celery ledger.sync_all)
GET    /accounts/ledger/accounts?as_of=               the chart with balances
POST   /accounts/ledger/accounts                      add an account (a bank, a loan, a cost...)
PATCH  /accounts/ledger/accounts/{id}                 rename / switch off / note
GET    /accounts/ledger/accounts/{id}/lines?from&to   that account's ledger with a running balance
GET    /accounts/ledger/entries?from&to&journal&source&corrections&page   the day book
GET    /accounts/ledger/entries/{id}                  one entry with its lines and where it came from
POST   /accounts/ledger/entries                       a manual journal (draft, or posted with post=true)
PUT    /accounts/ledger/entries/{id}                  change a draft (or post it)
DELETE /accounts/ledger/entries/{id}                  delete a draft
POST   /accounts/ledger/entries/{id}/reverse          reverse a posted manual or opening entry
GET    /accounts/ledger/opening   PUT /accounts/ledger/opening    opening balances on the start date
GET    /accounts/ledger/trial-balance?from&to
GET    /accounts/ledger/pnl?month=                    P&L read from the books + the difference check vs today's P&L
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.api.v1.deps import require_roles
from app.core.database import get_db
from app.core.tenant_tz import get_tenant_now
from app.models.ledger import LedgerAccount
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.ledger import (
    AccountIn,
    AccountPatch,
    JournalIn,
    OpeningIn,
    ResetBooks,
    ReverseIn,
    StartBooks,
)
from app.services import accounts_pnl, ledger_manual, ledger_reports, ledger_service
from app.services.authz_service import require_capability

router = APIRouter(prefix="/accounts/ledger", tags=["accounts-ledger"])
_read = require_capability("revenue.read")
_manage = require_capability("money.manage")
_MONTH = Query(None, pattern=r"^\d{4}-\d{2}$")


def _tenant(db: Session, user: User) -> tuple[Tenant, date]:
    tenant = db.query(Tenant).filter(Tenant.id == user.tenant_id).one()
    return tenant, get_tenant_now(tenant).date()


def _book(db: Session, tenant: Tenant):
    bk = ledger_service.book(db, tenant.id)
    if bk is None:
        raise HTTPException(status_code=409, detail="Start your books first (Accounts › Books).")
    return bk


def _status(db: Session, tenant: Tenant, today: date) -> dict:
    bk = ledger_service.book(db, tenant.id)
    if bk is None:
        return {"on": False, "today": today.isoformat(), "suggested_start": date(today.year if today.month >= 4 else today.year - 1, 4, 1).isoformat()}
    return {
        "on": True,
        "today": today.isoformat(),
        "start_on": bk.start_on.isoformat(),
        "status": bk.status,
        "last_sync_at": bk.last_sync_at,
        "last_sync": bk.last_sync,
        "basis": accounts_pnl.settings(tenant).basis,
        "to_check": ledger_reports.to_check(db, tenant, bk.start_on),
    }


@router.get("/status")
def status(user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return _status(db, tenant, today)


@router.post("/start", status_code=201)
def start(body: StartBooks, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    if body.start_on > today:
        raise HTTPException(status_code=422, detail="The start date cannot be in the future.")
    try:
        ledger_service.start_books(db, tenant, user.id, body.start_on)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    db.flush()
    ledger_service.sync(db, tenant, today)
    db.commit()
    return _status(db, tenant, today)


@router.post("/reset")
def reset(body: ResetBooks, user: User = Depends(require_roles("owner")), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    out = ledger_service.reset_books(db, tenant, user.id)
    db.commit()
    return {**_status(db, tenant, today), "removed": out["entries"]}


@router.post("/sync")
def sync(user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    _book(db, tenant)
    out = ledger_service.sync(db, tenant, today)
    db.commit()
    return {**_status(db, tenant, today), "result": out}


# ── Chart ────────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/accounts")
def accounts(as_of: date | None = None, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    _book(db, tenant)
    return ledger_reports.chart(db, tenant, as_of or today)


@router.post("/accounts", status_code=201)
def add_account(body: AccountIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    a = ledger_manual.add_account(db, tenant, user.id, body)
    db.commit()
    return ledger_reports.account_out(a)


def _account(db: Session, tenant_id: str, account_id: str) -> LedgerAccount:
    a = db.query(LedgerAccount).filter(LedgerAccount.id == account_id, LedgerAccount.tenant_id == tenant_id).first()
    if a is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return a


@router.patch("/accounts/{account_id}")
def change_account(account_id: str, body: AccountPatch, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    a = _account(db, tenant.id, account_id)
    changes = ledger_manual.change_account(db, tenant, user.id, a, body)
    db.commit()
    return {**ledger_reports.account_out(a), "changed": sorted(changes)}


@router.get("/accounts/{account_id}/lines")
def account_lines(
    account_id: str,
    from_: date | None = Query(None, alias="from"),
    to: date | None = None,
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    tenant, today = _tenant(db, user)
    bk = _book(db, tenant)
    lo, hi = from_ or today.replace(day=1), to or today
    lo = max(lo, bk.start_on)
    out = ledger_reports.account_ledger(db, tenant, account_id, lo, hi)
    if out is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return out


# ── Entries ──────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/entries")
def entries(
    from_: date | None = Query(None, alias="from"),
    to: date | None = None,
    journal: str | None = Query(None, pattern=r"^[A-Z]{3}$"),
    source: str | None = Query(None, max_length=30),
    corrections: bool = False,
    page: int = Query(1, ge=1, le=10000),
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    tenant, _ = _tenant(db, user)
    _book(db, tenant)
    return ledger_reports.entries(
        db, tenant, lo=from_, hi=to, journal=journal, source=source, corrections=corrections, page=page
    )


@router.get("/entries/{entry_id}")
def entry(entry_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    out = ledger_reports.entry_detail(db, tenant, entry_id)
    if out is None:
        raise HTTPException(status_code=404, detail="Entry not found")
    return out


@router.post("/entries", status_code=201)
def add_entry(body: JournalIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    return _save_or_wait(db, tenant, user, body, None)


def _journal_waiting(db: Session, tenant_id: str, entry_id: str) -> bool:
    from app.models.accounts_more import ApprovalRequest

    return db.query(ApprovalRequest.id).filter(
        ApprovalRequest.tenant_id == tenant_id, ApprovalRequest.doc_type == "journal",
        ApprovalRequest.doc_ref == entry_id, ApprovalRequest.status == "pending",
    ).first() is not None


def _save_or_wait(db: Session, tenant, user: User, body: JournalIn, draft):
    """Post, or (journals need approval) keep it as a draft and ask for the OK; approving posts it."""
    from app.services import approvals

    steps = None
    if body.post:
        total = sum((ln.debit or 0 for ln in body.lines), 0)
        steps = approvals.needed(tenant, "journal", total)
        if steps:
            body = body.model_copy(update={"post": False})
    e = ledger_manual.save_journal(db, tenant, user.id, body, draft=draft)
    req = None
    if steps:
        req = approvals.request(db, tenant, user.id, "journal", e.id, total, f"Journal: {body.memo[:120]}", steps)
    db.commit()
    if req is not None:
        approvals.notify(db, tenant, req)
    out = ledger_reports.entry_detail(db, tenant, e.id)
    return {**out, "waiting_for_approval": req.id} if req is not None and isinstance(out, dict) else out


@router.put("/entries/{entry_id}")
def change_entry(entry_id: str, body: JournalIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    draft = ledger_manual.get_entry(db, tenant.id, entry_id)
    if draft.status != "draft":
        raise HTTPException(status_code=409, detail="A posted entry cannot be edited. Reverse it and post a new one.")
    if _journal_waiting(db, tenant.id, draft.id):
        raise HTTPException(status_code=409, detail="This journal is waiting for approval. Take it back to change it.")
    return _save_or_wait(db, tenant, user, body, draft)


@router.delete("/entries/{entry_id}", status_code=204)
def delete_entry(entry_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    if _journal_waiting(db, tenant.id, entry_id):
        raise HTTPException(status_code=409, detail="This journal is waiting for approval. Take it back first.")
    ledger_manual.delete_draft(db, tenant, user.id, ledger_manual.get_entry(db, tenant.id, entry_id))
    db.commit()
    return Response(status_code=204)


@router.post("/entries/{entry_id}/reverse")
def reverse_entry(entry_id: str, body: ReverseIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    e = ledger_manual.get_entry(db, tenant.id, entry_id)
    rev = ledger_manual.reverse_entry(db, tenant, user.id, e, body.on, body.reason)
    db.commit()
    return ledger_reports.entry_detail(db, tenant, rev.id)


@router.get("/opening")
def get_opening(user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    bk = _book(db, tenant)
    return {**ledger_manual.opening(db, tenant), "start_on": bk.start_on.isoformat()}


@router.put("/opening")
def put_opening(body: OpeningIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    e = ledger_manual.save_opening(db, tenant, user.id, body)
    db.commit()
    return ledger_reports.entry_detail(db, tenant, e.id)


# ── Reports ──────────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/trial-balance")
def trial_balance(
    from_: date | None = Query(None, alias="from"),
    to: date | None = None,
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    tenant, today = _tenant(db, user)
    bk = _book(db, tenant)
    lo, hi = from_ or bk.start_on, to or today
    if hi < lo:
        raise HTTPException(status_code=422, detail="'to' is before 'from'.")
    return ledger_reports.trial_balance(db, tenant, lo, hi)


@router.get("/pnl")
def ledger_pnl(month: str | None = _MONTH, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    _book(db, tenant)
    ms, me = accounts_pnl.month_bounds(month, today)
    return {
        "month": ms.strftime("%Y-%m"),
        "statement": ledger_reports.ledger_pnl(db, tenant, ms, me),
        "check": ledger_reports.difference(db, tenant, month, today),
    }
