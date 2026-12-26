"""Bank and cash (plan Phase 4, owner approved 15 Dec 2026, migration 233): bank accounts, imported statements, matching
rules and month reconciliations.

A ``bank_accounts`` row sits on a ledger account (group bank, or cash) and remembers the statement file's column
mapping. Each imported line is kept once (``dedupe_key``) with its own state: to_check | suggested | matched |
excluded. A line's description often names the payer, so it is stored only encrypted (``description_enc``). What a match
means for the books is decided in services/ledger_posting.py (a matched guest payment moves to this bank; a cost,
transfer or Razorpay settlement created from a line posts its own entry). A reconciled month locks its lines.
"""

from sqlalchemy import JSON, Boolean, Column, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, Text

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class BankAccount(Base, TimestampMixin, TenantMixin):
    __tablename__ = "bank_accounts"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    ledger_account_id = Column(String, ForeignKey("ledger_accounts.id"), nullable=False)
    name = Column(String(120), nullable=False)
    bank = Column(String(20), nullable=True)  # services/bank_import.PRESETS key
    last4 = Column(String(4), nullable=True)
    kind = Column(String(10), nullable=False, default="current")  # current | savings | card | cash
    column_map = Column(JSON, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(String, nullable=True)

    __table_args__ = (Index("uq_bank_accounts_ledger", "tenant_id", "ledger_account_id", unique=True),)


class BankImport(Base, TimestampMixin, TenantMixin):
    __tablename__ = "bank_imports"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    bank_account_id = Column(String, ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    filename = Column(String(200), nullable=True)
    rows = Column(Integer, nullable=False, default=0)
    added = Column(Integer, nullable=False, default=0)
    duplicates = Column(Integer, nullable=False, default=0)
    created_by = Column(String, nullable=True)
    undone_at = Column(DateTime(timezone=True), nullable=True)


class BankStatementLine(Base, TimestampMixin, TenantMixin):
    __tablename__ = "bank_statement_lines"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    bank_account_id = Column(String, ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=False)
    import_id = Column(String, ForeignKey("bank_imports.id", ondelete="SET NULL"), nullable=True)
    line_date = Column(Date, nullable=False)
    description_enc = Column(Text, nullable=True)
    reference = Column(String(80), nullable=True)
    amount = Column(Numeric(14, 2), nullable=False)  # + money in, - money out
    balance = Column(Numeric(14, 2), nullable=True)
    seq = Column(Integer, nullable=False, default=0)  # its place in the file, oldest first: orders lines of one day
    dedupe_key = Column(String(64), nullable=False)
    state = Column(String(12), nullable=False, default="to_check")  # to_check | suggested | matched | excluded
    match_kind = Column(String(16), nullable=True)
    match_ref = Column(String(80), nullable=True)
    match_detail = Column(JSON, nullable=True)
    suggestion = Column(JSON, nullable=True)
    reason = Column(String(200), nullable=True)
    matched_by = Column(String, nullable=True)
    matched_at = Column(DateTime(timezone=True), nullable=True)
    reconciliation_id = Column(String, nullable=True)

    __table_args__ = (
        Index("uq_bank_lines_dedupe", "tenant_id", "bank_account_id", "dedupe_key", unique=True),
        Index("ix_bank_lines_account_date", "tenant_id", "bank_account_id", "line_date"),
    )


class BankMatchRule(Base, TimestampMixin, TenantMixin):
    """The client's own rule: a statement line whose description contains ``contains`` goes to ``account_id``.
    ``auto`` = posted without a person (else only suggested)."""

    __tablename__ = "bank_match_rules"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    bank_account_id = Column(String, ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=True)
    name = Column(String(120), nullable=False)
    contains = Column(String(80), nullable=False)
    direction = Column(String(4), nullable=False, default="any")  # in | out | any
    account_id = Column(String, nullable=False)  # ledger account
    auto = Column(Boolean, nullable=False, default=False)
    split = Column(String(10), nullable=True)  # nights = spread the cost over the units by nights sold that month
    position = Column(Integer, nullable=False, default=0)
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(String, nullable=True)


class BankReconciliation(Base, TimestampMixin, TenantMixin):
    __tablename__ = "bank_reconciliations"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    bank_account_id = Column(String, ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    period_end = Column(Date, nullable=False)
    opening = Column(Numeric(14, 2), nullable=False)
    closing = Column(Numeric(14, 2), nullable=False)  # the statement's closing balance
    status = Column(String(10), nullable=False, default="done")  # done | undone
    note = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)
    undone_by = Column(String, nullable=True)
    undone_at = Column(DateTime(timezone=True), nullable=True)
