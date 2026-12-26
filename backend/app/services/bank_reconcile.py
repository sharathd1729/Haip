"""Bank reconciliation (plan Phase 4): the statement's closing balance on a day = what the books say is in that bank on
that day. When every line up to the day is matched or excluded and the difference is zero, the person saves the month:
its lines are locked (no match can change under a reconciled month). Only the LATEST reconciliation can be undone.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.banking import BankAccount, BankReconciliation, BankStatementLine
from app.models.ledger import LedgerBook
from app.models.tenant import Tenant
from app.services.ledger_reports import _sums
from app.services.ledger_service import money

TOL = Decimal("0.01")


def _last(db: Session, tenant_id: str, account_id: str) -> BankReconciliation | None:
    return (
        db.query(BankReconciliation)
        .filter(
            BankReconciliation.tenant_id == tenant_id,
            BankReconciliation.bank_account_id == account_id,
            BankReconciliation.status == "done",
        )
        .order_by(BankReconciliation.period_end.desc())
        .first()
    )


def statement_closing(db: Session, tenant_id: str, account_id: str, on: date) -> Decimal | None:
    """The running balance printed on the statement's last line on or before ``on`` (None when the file had none)."""
    ln = (
        db.query(BankStatementLine)
        .filter(
            BankStatementLine.tenant_id == tenant_id,
            BankStatementLine.bank_account_id == account_id,
            BankStatementLine.line_date <= on,
            BankStatementLine.balance.isnot(None),
        )
        .order_by(BankStatementLine.line_date.desc(), BankStatementLine.created_at.desc(), BankStatementLine.seq.desc())
        .first()
    )
    return money(ln.balance) if ln is not None else None


def book_balance(db: Session, tenant_id: str, account: BankAccount, on: date) -> Decimal:
    d, c = _sums(db, tenant_id, None, on).get(account.ledger_account_id, (Decimal(0), Decimal(0)))
    return money(d - c)


def status(db: Session, tenant: Tenant, account: BankAccount, on: date, closing: Decimal | None = None) -> dict:
    last = _last(db, tenant.id, account.id)
    printed = statement_closing(db, tenant.id, account.id, on)
    closing = money(closing) if closing is not None else printed
    books = book_balance(db, tenant.id, account, on)
    open_lines = (
        db.query(BankStatementLine)
        .filter(
            BankStatementLine.tenant_id == tenant.id,
            BankStatementLine.bank_account_id == account.id,
            BankStatementLine.line_date <= on,
            BankStatementLine.state.in_(("to_check", "suggested")),
        )
        .count()
    )
    book = db.query(LedgerBook).filter(LedgerBook.tenant_id == tenant.id).first()
    diff = None if closing is None else money(closing - books)
    problems = []
    if book is None or book.status != "active":
        problems.append("Start the books first (Accounts › Books).")
    if last is not None and on <= last.period_end:
        problems.append(f"Already reconciled up to {last.period_end.isoformat()}.")
    if open_lines:
        problems.append(f"{open_lines} line{'s' if open_lines != 1 else ''} up to this day still to check.")
    if closing is None:
        problems.append("Type the statement's closing balance (the file had no balance column).")
    elif abs(diff) > TOL:
        problems.append("The books and the statement differ. Check the lines still to match; a match reaches the books within 15 minutes.")
    return {
        "period_end": on.isoformat(),
        "last_reconciled": last.period_end.isoformat() if last else None,
        "last_id": last.id if last else None,
        "opening": float(last.closing) if last else None,
        "statement_closing": float(closing) if closing is not None else None,
        "printed_closing": float(printed) if printed is not None else None,
        "books": float(books),
        "difference": float(diff) if diff is not None else None,
        "open_lines": open_lines,
        "can_save": not problems,
        "problems": problems,
    }


def save(db: Session, tenant: Tenant, actor: str | None, account: BankAccount, on: date, closing: Decimal | None, note: str | None) -> BankReconciliation:
    st = status(db, tenant, account, on, closing)
    if not st["can_save"]:
        raise HTTPException(status_code=409, detail=" ".join(st["problems"]))
    last = _last(db, tenant.id, account.id)
    rec = BankReconciliation(
        tenant_id=tenant.id,
        bank_account_id=account.id,
        period_end=on,
        opening=money(last.closing) if last else Decimal(0),
        closing=Decimal(str(st["statement_closing"])),
        note=(note or "")[:500] or None,
        created_by=actor,
    )
    db.add(rec)
    db.flush()
    locked = (
        db.query(BankStatementLine)
        .filter(
            BankStatementLine.tenant_id == tenant.id,
            BankStatementLine.bank_account_id == account.id,
            BankStatementLine.line_date <= on,
            BankStatementLine.reconciliation_id.is_(None),
        )
        .update({BankStatementLine.reconciliation_id: rec.id}, synchronize_session="fetch")
    )
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_reconciled",
        target_type="bank_account", target_id=account.id,
        payload={"period_end": on.isoformat(), "closing": str(rec.closing), "lines": locked},
    )
    return rec


def undo(db: Session, tenant: Tenant, actor: str | None, account: BankAccount, rec_id: str) -> None:
    last = _last(db, tenant.id, account.id)
    if last is None or last.id != rec_id:
        raise HTTPException(status_code=409, detail="Only the latest reconciliation can be undone.")
    db.query(BankStatementLine).filter(
        BankStatementLine.tenant_id == tenant.id, BankStatementLine.reconciliation_id == last.id
    ).update({BankStatementLine.reconciliation_id: None}, synchronize_session="fetch")
    last.status, last.undone_by, last.undone_at = "undone", actor, datetime.now(UTC)
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_reconciliation_undone",
        target_type="bank_account", target_id=account.id, payload={"period_end": last.period_end.isoformat()},
    )


def history(db: Session, tenant_id: str, account_id: str) -> list[dict]:
    return [
        {"id": r.id, "period_end": r.period_end.isoformat(), "opening": float(r.opening), "closing": float(r.closing),
         "status": r.status, "note": r.note}
        for r in db.query(BankReconciliation)
        .filter(BankReconciliation.tenant_id == tenant_id, BankReconciliation.bank_account_id == account_id)
        .order_by(BankReconciliation.period_end.desc())
        .limit(24)
    ]
