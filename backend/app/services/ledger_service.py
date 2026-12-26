"""Posting into the ledger: post, reverse, sync (plan: reports/Accounts full accounting plan.md, Phase 1).

Rules (the plan's design rules):
- An entry is balanced (debits = credits) or it is not posted; PostgreSQL checks it again at commit (migration 232).
- A posted entry is never edited. When the record behind it changes, the old entry is REVERSED (a new entry with the sides
  swapped, dated like the original so that month's books correct) and a new one is posted.
- Every automatic entry knows its source (``source_type`` + ``source_id``) and a ``source_version`` = a hash of its lines,
  so syncing twice posts nothing new. ``sync`` compares what ledger_posting says the books should hold with what they hold.
- Posting runs in its own Celery job after the money is saved (workers/tasks/ledger.py), never inside a booking or payment.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.ledger import LedgerAccount, LedgerBook, LedgerEntry, LedgerLine
from app.models.tenant import Tenant
from app.services import ledger_chart

log = logging.getLogger(__name__)
D0 = Decimal("0")
_C = Decimal("0.01")
AUTO = "auto"  # entries HAIP posts from its own records
PERSON_SOURCES = ("manual", "opening")


def money(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(_C, rounding=ROUND_HALF_UP)


@dataclass
class Line:
    """One side of an entry. ``amount`` > 0 = debit, < 0 = credit. ``key`` = a system key or ``id:<account id>``."""

    key: str
    amount: Decimal
    property_id: str | None = None
    stay_id: str | None = None
    text: str | None = None


@dataclass
class Spec:
    source_type: str
    source_id: str
    journal: str
    on: date
    memo: str
    lines: list[Line] = field(default_factory=list)

    def add(self, key: str, amount, **tags) -> None:
        amt = money(amount)
        if amt:
            self.lines.append(Line(key, amt, **tags))

    def clean(self) -> list[Line]:
        """Same account + tags folded into one line; zero lines dropped."""
        merged: dict[tuple, Line] = {}
        for ln in self.lines:
            k = (ln.key, ln.property_id, ln.stay_id, ln.text)
            if k in merged:
                merged[k].amount += ln.amount
            else:
                merged[k] = Line(ln.key, ln.amount, ln.property_id, ln.stay_id, ln.text)
        return [ln for ln in merged.values() if ln.amount]

    def balance(self) -> Decimal:
        return sum((ln.amount for ln in self.lines), D0)

    def version(self) -> str:
        body = {
            "j": self.journal,
            "d": self.on.isoformat(),
            "m": self.memo,
            "l": sorted(
                [ln.key, str(ln.amount), ln.property_id or "", ln.stay_id or "", ln.text or ""] for ln in self.clean()
            ),
        }
        return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()


class Unbalanced(ValueError):
    pass


def book(db: Session, tenant_id: str) -> LedgerBook | None:
    return db.query(LedgerBook).filter(LedgerBook.tenant_id == tenant_id).first()


def _number(db: Session, tenant_id: str, code: str) -> str:
    j = ledger_chart.journal(db, tenant_id, code)
    row = db.execute(
        text(
            "UPDATE ledger_journals SET next_number = next_number + 1 "
            "WHERE id = :id AND tenant_id = :t RETURNING next_number - 1"
        ),
        {"id": j.id, "t": tenant_id},
    ).first()
    db.expire(j, ["next_number"])
    return f"{code}/{int(row[0]):05d}"


def _account(db: Session, tenant: Tenant, key: str, cache: dict[str, LedgerAccount]) -> LedgerAccount:
    if key.startswith("id:"):
        acct = db.get(LedgerAccount, key[3:])
        if acct is None or acct.tenant_id != tenant.id:
            raise KeyError("That account is not part of this business.")
        return acct
    return ledger_chart.ensure(db, tenant, key, cache)


def post(
    db: Session,
    tenant: Tenant,
    spec: Spec,
    cache: dict[str, LedgerAccount],
    *,
    actor_id: str | None = None,
    reversal_of: str | None = None,
    reverse_on: date | None = None,
) -> LedgerEntry:
    lines = spec.clean()
    if not lines:
        raise Unbalanced("An entry needs at least one amount.")
    if sum((ln.amount for ln in lines), D0) != 0:
        raise Unbalanced(f"Debits and credits differ by {sum((ln.amount for ln in lines), D0)}.")
    entry = LedgerEntry(
        tenant_id=tenant.id,
        journal_id=ledger_chart.journal(db, tenant.id, spec.journal).id,
        number=_number(db, tenant.id, spec.journal),
        entry_date=spec.on,
        status="posted",
        source_type=spec.source_type,
        source_id=spec.source_id,
        source_version=spec.version(),
        reversal_of=reversal_of,
        reverse_on=reverse_on,
        memo=spec.memo[:300],
        posted_at=datetime.now(UTC).isoformat(),
        created_by=actor_id,
    )
    db.add(entry)
    db.flush()
    for i, ln in enumerate(lines):
        acct = _account(db, tenant, ln.key, cache)
        db.add(
            LedgerLine(
                tenant_id=tenant.id,
                entry_id=entry.id,
                account_id=acct.id,
                debit=ln.amount if ln.amount > 0 else D0,
                credit=-ln.amount if ln.amount < 0 else D0,
                property_id=ln.property_id,
                stay_id=ln.stay_id,
                text=(ln.text or None) and ln.text[:200],
                line_no=i,
            )
        )
    db.flush()
    return entry


def entry_lines(db: Session, entry: LedgerEntry) -> list[LedgerLine]:
    return db.query(LedgerLine).filter(LedgerLine.entry_id == entry.id).order_by(LedgerLine.line_no).all()


def reverse(
    db: Session,
    tenant: Tenant,
    entry: LedgerEntry,
    cache: dict[str, LedgerAccount],
    *,
    on: date | None = None,
    actor_id: str | None = None,
    memo: str | None = None,
) -> LedgerEntry:
    """Cancel a posted entry with its mirror image. The original is marked reversed (its lines never change)."""
    if entry.status != "posted" or entry.reversal_of is not None:
        raise ValueError("Only a posted entry can be reversed.")
    spec = Spec(
        entry.source_type,
        entry.source_id,
        db.query(ledger_chart.LedgerJournal.code).filter(ledger_chart.LedgerJournal.id == entry.journal_id).scalar(),
        on or entry.entry_date,
        memo or f"Reversal of {entry.number}",
    )
    for ln in entry_lines(db, entry):
        spec.lines.append(
            Line(f"id:{ln.account_id}", money(ln.credit) - money(ln.debit), ln.property_id, ln.stay_id, ln.text)
        )
    rev = post(db, tenant, spec, cache, actor_id=actor_id, reversal_of=entry.id)
    entry.status, entry.reversed_by = "reversed", rev.id  # one change: a reversed entry never changes again
    db.flush()
    return rev


def live_auto_entries(db: Session, tenant_id: str) -> dict[tuple[str, str], LedgerEntry]:
    rows = (
        db.query(LedgerEntry)
        .filter(
            LedgerEntry.tenant_id == tenant_id,
            LedgerEntry.status == "posted",
            LedgerEntry.reversal_of.is_(None),
            LedgerEntry.source_type.notin_(PERSON_SOURCES),
        )
        .all()
    )
    return {(e.source_type, e.source_id): e for e in rows}


def _lock(db: Session, tenant_id: str) -> bool:
    """One sync per workspace at a time (PostgreSQL); held until the transaction ends."""
    if db.bind is None or db.bind.dialect.name != "postgresql":
        return True
    return bool(
        db.execute(text("SELECT pg_try_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": f"ledger:{tenant_id}"})
        .scalar()
    )


def sync(db: Session, tenant: Tenant, today: date) -> dict:
    """Bring the books in line with HAIP's records: post what is new, reverse and repost what changed, reverse what is
    gone; then cancel manual accruals whose day has come. Idempotent. The caller commits."""
    from app.services import ledger_posting

    started = time.monotonic()
    bk = book(db, tenant.id)
    if bk is None or bk.status != "active":
        return {"skipped": "no_books"}
    if not _lock(db, tenant.id):
        return {"skipped": "busy"}
    ledger_chart.seed(db, tenant)
    cache = ledger_chart.accounts_by_key(db, tenant.id)
    expected = ledger_posting.expected(db, tenant, bk.start_on, today)
    have = live_auto_entries(db, tenant.id)
    stats = {"posted": 0, "reversed": 0, "unchanged": 0, "errors": []}
    for key in sorted(set(expected) | set(have)):
        spec, entry = expected.get(key), have.get(key)
        if spec is not None and not spec.clean():
            spec = None
        if entry is not None and spec is not None and entry.source_version == spec.version():
            stats["unchanged"] += 1
            continue
        try:
            with db.begin_nested():
                if entry is not None:
                    reverse(db, tenant, entry, cache, memo=f"Correction: {entry.memo or entry.number}")
                    stats["reversed"] += 1
                if spec is not None:
                    post(db, tenant, spec, cache)
                    stats["posted"] += 1
        except Exception as exc:  # one bad record never stops the rest; it is listed on the screen
            log.warning("ledger_post_failed", extra={"tenant_id": tenant.id, "source": key[0], "error": type(exc).__name__})
            stats["errors"].append({"source_type": key[0], "source_id": key[1], "error": str(exc)[:200]})
    for e in (
        db.query(LedgerEntry)
        .filter(
            LedgerEntry.tenant_id == tenant.id,
            LedgerEntry.status == "posted",
            LedgerEntry.reverse_on.isnot(None),
            LedgerEntry.reverse_on <= today,
            LedgerEntry.reversed_by.is_(None),
        )
        .all()
    ):
        with db.begin_nested():
            reverse(db, tenant, e, cache, on=e.reverse_on, memo=f"Automatic reversal of {e.number}")
            stats["reversed"] += 1
    stats["seconds"] = round(time.monotonic() - started, 2)
    stats["errors"] = stats["errors"][:50]
    bk.last_sync_at = datetime.now(UTC).isoformat()
    bk.last_sync = stats
    db.flush()
    return stats


def start_books(db: Session, tenant: Tenant, actor_id: str | None, start_on: date) -> LedgerBook:
    bk = book(db, tenant.id)
    if bk is not None:
        raise ValueError("This business already keeps its books in HAIP.")
    bk = LedgerBook(tenant_id=tenant.id, start_on=start_on, status="active", created_by=actor_id)
    db.add(bk)
    added = ledger_chart.seed(db, tenant)
    db.flush()
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_id,
        action="ledger.books_started",
        target_type="ledger_book",
        target_id=bk.id,
        payload={"start_on": start_on.isoformat(), "accounts_added": added},
    )
    return bk


def reset_books(db: Session, tenant: Tenant, actor_id: str | None) -> dict:
    """Owner only, during set-up: remove every entry and the book (the chart stays) so the start date can change."""
    bk = book(db, tenant.id)
    if bk is None:
        return {"entries": 0}
    ids = [i for (i,) in db.query(LedgerEntry.id).filter(LedgerEntry.tenant_id == tenant.id)]
    if ids:
        db.query(LedgerLine).filter(LedgerLine.tenant_id == tenant.id).delete(synchronize_session=False)
        db.query(LedgerEntry).filter(LedgerEntry.tenant_id == tenant.id).delete(synchronize_session=False)
    start = bk.start_on.isoformat()
    db.delete(bk)
    db.flush()
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_id,
        action="ledger.books_reset",
        target_type="tenant",
        target_id=tenant.id,
        payload={"entries_removed": len(ids), "start_on": start},
    )
    return {"entries": len(ids)}
