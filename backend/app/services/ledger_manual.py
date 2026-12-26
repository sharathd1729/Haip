"""What a person types into the books: their own accounts, manual journals (draft or posted, optionally reversing
themselves on a day), opening balances on the start date, and reversing a posted entry. Everything is audited.

HAIP's automatic entries are never typed or edited here: change the booking, payment or bill and the next sync corrects
the books (ledger_service.sync). Only manual and opening entries can be reversed by hand: an automatic entry reversed by
a person would simply be posted again by the next sync.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.ledger import LedgerAccount, LedgerBook, LedgerEntry, LedgerLine
from app.models.property import Property
from app.models.tenant import Tenant
from app.services import ledger_chart, ledger_service
from app.services.ledger_chart import GROUPS
from app.services.ledger_service import Line, Spec, money


def _audit(db, tenant, actor, action, target_type, target_id, payload) -> None:
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor,
        action=action,
        target_type=target_type,
        target_id=target_id,
        payload=payload,
    )


def _book(db: Session, tenant: Tenant) -> LedgerBook:
    bk = ledger_service.book(db, tenant.id)
    if bk is None:
        raise HTTPException(status_code=409, detail="Start your books first (Accounts › Books).")
    return bk


# ── Accounts ─────────────────────────────────────────────────────────────────────────────────────────────────────────


def add_account(db: Session, tenant: Tenant, actor: str | None, body) -> LedgerAccount:
    _book(db, tenant)
    group = body.group
    if body.code:
        if db.query(LedgerAccount.id).filter(LedgerAccount.tenant_id == tenant.id, LedgerAccount.code == body.code).first():
            raise HTTPException(status_code=409, detail=f"Account code {body.code} is taken.")
        code = body.code
    else:
        base = {
            "bank": 1101,
            "cash": 1151,
            "current_asset": 1401,
            "fixed_asset": 1501,
            "payable": 2401,
            "loans": 2501,
            "equity": 3001,
            "income": 4901,
            "other_income": 7301,
            "direct_cost": 5901,
            "running_cost": 6901,
            "other_cost": 7901,
            "below_ebitda": 8201,
        }[group]
        code = ledger_chart._free_code(db, tenant.id, base)
    a = LedgerAccount(
        tenant_id=tenant.id,
        code=code,
        name=body.name,
        kind=GROUPS[group][0],
        group_key=group,
        note=body.note,
        created_by=actor,
    )
    db.add(a)
    db.flush()
    _audit(db, tenant, actor, "ledger.account_added", "ledger_account", a.id, {"code": a.code, "group": group})
    return a


def change_account(db: Session, tenant: Tenant, actor: str | None, a: LedgerAccount, body) -> dict:
    values = body.model_dump(exclude_unset=True)
    if values.get("is_active") is False and a.system_key is not None:
        raise HTTPException(status_code=409, detail="HAIP posts to this account, so it cannot be switched off.")
    changes = {k: {"from": getattr(a, k), "to": v} for k, v in values.items() if getattr(a, k) != v}
    for k, v in values.items():
        setattr(a, k, v)
    if changes:
        _audit(db, tenant, actor, "ledger.account_changed", "ledger_account", a.id, {"changes": changes})
    return changes


# ── Manual journals ──────────────────────────────────────────────────────────────────────────────────────────────────


def _check_lines(db: Session, tenant: Tenant, lines, on: date, bk: LedgerBook) -> None:
    if on < bk.start_on:
        raise HTTPException(status_code=422, detail=f"Your books start on {bk.start_on:%d %b %Y}; date the entry on or after it.")
    ids = {ln.account_id for ln in lines}
    found = {
        a.id: a for a in db.query(LedgerAccount).filter(LedgerAccount.tenant_id == tenant.id, LedgerAccount.id.in_(ids))
    }
    if len(found) != len(ids):
        raise HTTPException(status_code=422, detail="One of the accounts is not part of this business.")
    if any(not a.is_active for a in found.values()):
        raise HTTPException(status_code=422, detail="One of the accounts is switched off.")
    props = {ln.property_id for ln in lines if getattr(ln, "property_id", None)}
    if props and db.query(Property.id).filter(Property.tenant_id == tenant.id, Property.id.in_(props)).count() != len(props):
        raise HTTPException(status_code=422, detail="One of the units is not part of this business.")


def _spec(body, source_type: str, source_id: str) -> Spec:
    spec = Spec(source_type, source_id, body.journal, body.entry_date, body.memo)
    for ln in body.lines:
        spec.lines.append(
            Line(f"id:{ln.account_id}", money(ln.debit) - money(ln.credit), property_id=ln.property_id, text=ln.text)
        )
    return spec


def save_journal(db: Session, tenant: Tenant, actor: str | None, body, draft: LedgerEntry | None = None) -> LedgerEntry:
    """Create (or replace a draft's) manual journal; ``body.post`` posts it at once."""
    bk = _book(db, tenant)
    _check_lines(db, tenant, body.lines, body.entry_date, bk)
    spec = _spec(body, "manual", draft.source_id if draft else _uid())
    if body.post:
        if spec.balance() != 0:
            raise HTTPException(status_code=422, detail=f"Debits and credits differ by ₹{abs(spec.balance()):,.2f}.")
        if draft is not None:
            _drop_draft(db, draft)
        cache = ledger_chart.accounts_by_key(db, tenant.id)
        e = ledger_service.post(db, tenant, spec, cache, actor_id=actor, reverse_on=body.reverse_on)
        _audit(
            db,
            tenant,
            actor,
            "ledger.journal_posted",
            "ledger_entry",
            e.id,
            {"number": e.number, "date": e.entry_date.isoformat(), "amount": str(_total(spec)), "reverse_on": str(body.reverse_on or "")},
        )
        return e
    if draft is not None:
        _drop_draft(db, draft)
    e = LedgerEntry(
        tenant_id=tenant.id,
        journal_id=ledger_chart.journal(db, tenant.id, body.journal).id,
        entry_date=body.entry_date,
        status="draft",
        source_type="manual",
        source_id=spec.source_id,
        reverse_on=body.reverse_on,
        memo=body.memo,
        created_by=actor,
    )
    db.add(e)
    db.flush()
    for i, ln in enumerate(body.lines):
        db.add(
            LedgerLine(
                tenant_id=tenant.id,
                entry_id=e.id,
                account_id=ln.account_id,
                debit=money(ln.debit),
                credit=money(ln.credit),
                property_id=ln.property_id,
                text=ln.text,
                line_no=i,
            )
        )
    db.flush()
    _audit(db, tenant, actor, "ledger.journal_drafted", "ledger_entry", e.id, {"date": e.entry_date.isoformat()})
    return e


def _uid() -> str:
    from app.models.base import gen_uuid

    return gen_uuid()


def _total(spec: Spec) -> Decimal:
    return sum((ln.amount for ln in spec.lines if ln.amount > 0), Decimal(0))


def _drop_draft(db: Session, e: LedgerEntry) -> None:
    db.query(LedgerLine).filter(LedgerLine.entry_id == e.id).delete(synchronize_session=False)
    db.delete(e)
    db.flush()


def get_entry(db: Session, tenant_id: str, entry_id: str) -> LedgerEntry:
    e = db.query(LedgerEntry).filter(LedgerEntry.id == entry_id, LedgerEntry.tenant_id == tenant_id).first()
    if e is None:
        raise HTTPException(status_code=404, detail="Entry not found")
    return e


def delete_draft(db: Session, tenant: Tenant, actor: str | None, e: LedgerEntry) -> None:
    if e.status != "draft":
        raise HTTPException(status_code=409, detail="Only a draft can be deleted. Reverse a posted entry instead.")
    _drop_draft(db, e)
    _audit(db, tenant, actor, "ledger.journal_draft_deleted", "ledger_entry", e.id, {"memo": e.memo})


def reverse_entry(db: Session, tenant: Tenant, actor: str | None, e: LedgerEntry, on: date | None, reason: str) -> LedgerEntry:
    if e.source_type not in ledger_service.PERSON_SOURCES:
        raise HTTPException(
            status_code=409,
            detail="HAIP posted this entry from a booking, payment or bill. Change that record and the books correct themselves.",
        )
    if e.status != "posted" or e.reversal_of is not None:
        raise HTTPException(status_code=409, detail="Only a posted entry can be reversed, once.")
    bk = _book(db, tenant)
    when = on or e.entry_date
    if when < max(e.entry_date, bk.start_on):
        raise HTTPException(status_code=422, detail="A reversal cannot be dated before the entry it cancels.")
    cache = ledger_chart.accounts_by_key(db, tenant.id)
    rev = ledger_service.reverse(db, tenant, e, cache, on=when, actor_id=actor, memo=f"Reversal of {e.number}: {reason}")
    _audit(
        db,
        tenant,
        actor,
        "ledger.journal_reversed",
        "ledger_entry",
        e.id,
        {"number": e.number, "reversal": rev.number, "on": when.isoformat(), "reason": reason},
    )
    return rev


# ── Opening balances ─────────────────────────────────────────────────────────────────────────────────────────────────


def save_opening(db: Session, tenant: Tenant, actor: str | None, body) -> LedgerEntry:
    """One opening entry on the start date; saving again reverses the old one and posts the new. A difference between
    debits and credits goes to 'Opening balance difference' (the CA clears it)."""
    bk = _book(db, tenant)
    _check_lines(db, tenant, body.lines, bk.start_on, bk)
    cache = ledger_chart.accounts_by_key(db, tenant.id)
    spec = Spec("opening", "opening", "MSC", bk.start_on, "Opening balances")
    for ln in body.lines:
        spec.lines.append(Line(f"id:{ln.account_id}", money(ln.debit) - money(ln.credit)))
    gap = spec.balance()
    if gap:
        spec.add("equity:opening_difference", -gap, text="Difference left by the opening balances")
    if not spec.clean():
        raise HTTPException(status_code=422, detail="Type at least one balance.")
    old = (
        db.query(LedgerEntry)
        .filter(
            LedgerEntry.tenant_id == tenant.id,
            LedgerEntry.source_type == "opening",
            LedgerEntry.status == "posted",
            LedgerEntry.reversal_of.is_(None),
        )
        .first()
    )
    if old is not None:
        ledger_service.reverse(db, tenant, old, cache, actor_id=actor, memo="Opening balances replaced")
    e = ledger_service.post(db, tenant, spec, cache, actor_id=actor)
    _audit(
        db,
        tenant,
        actor,
        "ledger.opening_saved",
        "ledger_entry",
        e.id,
        {"number": e.number, "lines": len(body.lines), "difference": str(money(gap))},
    )
    return e


def opening(db: Session, tenant: Tenant) -> dict:
    e = (
        db.query(LedgerEntry)
        .filter(
            LedgerEntry.tenant_id == tenant.id,
            LedgerEntry.source_type == "opening",
            LedgerEntry.status == "posted",
            LedgerEntry.reversal_of.is_(None),
        )
        .first()
    )
    if e is None:
        return {"entry_id": None, "lines": []}
    return {
        "entry_id": e.id,
        "number": e.number,
        "lines": [
            {"account_id": ln.account_id, "debit": float(money(ln.debit)), "credit": float(money(ln.credit))}
            for ln in ledger_service.entry_lines(db, e)
        ],
    }


def post_draft(db: Session, tenant: Tenant, actor: str | None, entry_id: str) -> LedgerEntry:
    """Post a saved draft journal as it is (an approved journal, services/approvals.py)."""
    from types import SimpleNamespace

    from app.models.ledger import LedgerJournal

    e = get_entry(db, tenant.id, entry_id)
    if e.status != "draft":
        raise HTTPException(status_code=409, detail="That journal is not a draft any more.")
    lines = db.query(LedgerLine).filter(LedgerLine.entry_id == e.id).order_by(LedgerLine.line_no).all()
    jr = db.get(LedgerJournal, e.journal_id)
    body = SimpleNamespace(
        journal=jr.code if jr else "MSC",
        entry_date=e.entry_date,
        memo=e.memo,
        reverse_on=e.reverse_on,
        post=True,
        lines=[
            SimpleNamespace(account_id=ln.account_id, debit=ln.debit, credit=ln.credit, property_id=ln.property_id, text=ln.text)
            for ln in lines
        ],
    )
    return save_journal(db, tenant, actor, body, draft=e)
