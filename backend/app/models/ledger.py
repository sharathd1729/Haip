"""The double-entry ledger under Accounts (migration 232; plan: reports/Accounts full accounting plan.md, Phase 1).

HAIP's own records (payments, deposits, bookings, bills, overheads, Meta ad spend) stay where they are; services/ledger_posting
turns each into one balanced entry, and services/ledger_service posts it. People type only manual journals.

- ``ledger_books``: one per workspace that keeps books in HAIP; ``start_on`` = the switch-over date (nothing before it is
  posted: opening balances carry it).
- ``ledger_accounts``: the chart. ``system_key`` names the accounts posting code uses ("income:food", "bank:default"...);
  a person's own accounts have none. ``kind`` = asset | liability | equity | income | expense.
- ``ledger_journals``: SAL sales, PUR purchases, BNK bank, CSH cash, CRD credit card, MSC miscellaneous (Odoo's six).
- ``ledger_entries``: one entry = one source record (``source_type`` + ``source_id``) at one ``source_version`` (a hash of
  its lines). A posted entry is never edited: a change posts a reversal (``reversal_of``) and a new entry. Partial unique
  index = one live posted entry per source. ``status`` draft | posted | reversed.
- ``ledger_lines``: debit or credit on one account, tagged with the property and booking (no guest name: a DPDP erasure
  leaves the books intact, like invoices). On PostgreSQL a deferred trigger refuses a posted entry whose debits and credits
  differ.
"""

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    event,
    inspect,
    text,
)

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid

ACCOUNT_KINDS = ("asset", "liability", "equity", "income", "expense")
ENTRY_STATUSES = ("draft", "posted", "reversed")


class LedgerBook(Base, TimestampMixin, TenantMixin):
    __tablename__ = "ledger_books"
    __table_args__ = (UniqueConstraint("tenant_id", name="uq_ledger_books_tenant"),)

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    start_on = Column(Date, nullable=False)
    status = Column(String(12), nullable=False, default="active")  # active | paused
    last_sync_at = Column(String(40), nullable=True)  # ISO time of the last finished sync
    last_sync = Column(JSON, nullable=True)  # {posted, reversed, unchanged, errors, seconds}
    created_by = Column(String, nullable=True)


class LedgerAccount(Base, TimestampMixin, TenantMixin):
    __tablename__ = "ledger_accounts"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_ledger_accounts_code"),
        Index(
            "uq_ledger_accounts_system_key",
            "tenant_id",
            "system_key",
            unique=True,
            postgresql_where=text("system_key IS NOT NULL"),
            sqlite_where=text("system_key IS NOT NULL"),
        ),
        CheckConstraint("kind IN ('asset','liability','equity','income','expense')", name="ck_ledger_accounts_kind"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    code = Column(String(10), nullable=False)
    name = Column(String(120), nullable=False)
    kind = Column(String(10), nullable=False)
    group_key = Column(String(30), nullable=False)  # ledger_chart.GROUPS: bank, income, direct_cost, ...
    system_key = Column(String(60), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    note = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)


class LedgerJournal(Base, TimestampMixin, TenantMixin):
    __tablename__ = "ledger_journals"
    __table_args__ = (UniqueConstraint("tenant_id", "code", name="uq_ledger_journals_code"),)

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    code = Column(String(6), nullable=False)  # SAL | PUR | BNK | CSH | CRD | MSC
    name = Column(String(60), nullable=False)
    next_number = Column(Integer, nullable=False, default=1)


class LedgerEntry(Base, TimestampMixin, TenantMixin):
    __tablename__ = "ledger_entries"
    __table_args__ = (
        Index("ix_ledger_entries_tenant_date", "tenant_id", "entry_date"),
        Index("ix_ledger_entries_tenant_source", "tenant_id", "source_type", "source_id"),
        Index(
            "uq_ledger_entries_live_source",
            "tenant_id",
            "source_type",
            "source_id",
            unique=True,
            postgresql_where=text("status = 'posted' AND reversal_of IS NULL AND source_type <> 'manual'"),
            sqlite_where=text("status = 'posted' AND reversal_of IS NULL AND source_type <> 'manual'"),
        ),
        CheckConstraint("status IN ('draft','posted','reversed')", name="ck_ledger_entries_status"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    journal_id = Column(String, ForeignKey("ledger_journals.id"), nullable=False)
    number = Column(String(20), nullable=True)  # given when posted: "SAL/00012"
    entry_date = Column(Date, nullable=False)
    status = Column(String(10), nullable=False, default="draft")
    source_type = Column(String(30), nullable=False)  # ledger_posting.SOURCES or "manual" / "opening"
    source_id = Column(String(80), nullable=False)
    source_version = Column(String(64), nullable=True)
    reversal_of = Column(String, nullable=True)  # the entry this one cancels
    reversed_by = Column(String, nullable=True)  # set on the cancelled entry
    reverse_on = Column(Date, nullable=True)  # a manual accrual that cancels itself on this day
    memo = Column(String(300), nullable=True)
    posted_at = Column(String(40), nullable=True)
    created_by = Column(String, nullable=True)  # NULL = posted by HAIP


class LedgerLine(Base, TenantMixin):
    __tablename__ = "ledger_lines"
    __table_args__ = (
        Index("ix_ledger_lines_entry", "entry_id"),
        Index("ix_ledger_lines_tenant_account", "tenant_id", "account_id"),
        Index("ix_ledger_lines_tenant_stay", "tenant_id", "stay_id"),
        CheckConstraint(
            "debit >= 0 AND credit >= 0 AND NOT (debit > 0 AND credit > 0)", name="ck_ledger_lines_one_side"
        ),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    entry_id = Column(String, ForeignKey("ledger_entries.id", ondelete="CASCADE"), nullable=False)
    account_id = Column(String, ForeignKey("ledger_accounts.id"), nullable=False)
    debit = Column(Numeric(14, 2), nullable=False, default=0)
    credit = Column(Numeric(14, 2), nullable=False, default=0)
    property_id = Column(String, nullable=True)  # analytic tag (no FK: books outlive a removed unit)
    stay_id = Column(String, nullable=True)  # analytic tag (no FK: books outlive an erased booking)
    text = Column(String(200), nullable=True)
    line_no = Column(Integer, nullable=False, default=0)


@event.listens_for(LedgerLine, "before_update")
def _lines_never_change(mapper, connection, target):  # noqa: ARG001
    changed = [a.key for a in inspect(target).attrs if a.history.has_changes()]
    if changed and _entry_status(connection, target.entry_id) != "draft":
        raise ValueError("A posted ledger line cannot be edited. Reverse the entry and post a new one.")


@event.listens_for(LedgerEntry, "before_update")
def _posted_entries_never_change(mapper, connection, target):  # noqa: ARG001
    state = inspect(target)
    changed = {a.key for a in state.attrs if a.history.has_changes()}
    before = state.attrs.status.history.deleted
    was = before[0] if before else target.status
    if was == "draft":
        return
    real = changed - {"updated_at"}
    bad = (
        bool(real - {"status", "reversed_by"})
        or (was == "reversed" and bool(real))
        or (was == "posted" and "status" in real and target.status != "reversed")
    )
    if bad:
        raise ValueError("A posted ledger entry cannot be edited. Reverse it and post a new one.")


def _entry_status(connection, entry_id: str) -> str | None:
    row = connection.execute(text("SELECT status FROM ledger_entries WHERE id = :i"), {"i": entry_id}).first()
    return row[0] if row else None
