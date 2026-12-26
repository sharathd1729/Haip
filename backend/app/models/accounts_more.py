"""Accounts: approvals, petty cash and OTA payouts (plan Phases 3-4, owner 15 Dec 2026 "Build them all", migration 234).

- ``ApprovalRequest``: one document waiting for a person's OK. ``doc_type`` bill | bill_payment | journal | refund |
  deposit_deduction; ``doc_ref`` names the record (a bill ref, payment id, draft entry id) or, for an action that does
  not exist until it is approved (a refund, a deposit deduction), ``payload`` holds what to do. ``steps`` = who must
  approve, in order (services/approvals.py); ``status`` pending | approved | rejected | recalled.
- ``PettyFloat``: a cash float a named person holds, on its own ledger cash account, topped back up to ``fixed_amount``.
  ``PettyVoucher``: one numbered in/out with its receipt; a spend counts only once a reviewer approves it.
  ``PettyCount``: a month-end count against the book balance.
- ``OtaPayout``: one payout from an OTA, its commission, GST on the commission, TDS (194-O) and TCS; ``OtaPayoutLine``
  = per booking. Real commission replaces the estimated % for those bookings (services/accounts_pnl).
"""

from sqlalchemy import JSON, Boolean, Column, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, Text

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class ApprovalRequest(Base, TimestampMixin, TenantMixin):
    __tablename__ = "approval_requests"
    __table_args__ = (
        Index("ix_approval_requests_doc", "tenant_id", "doc_type", "doc_ref"),
        Index("ix_approval_requests_status", "tenant_id", "status"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    doc_type = Column(String(20), nullable=False)
    doc_ref = Column(String(120), nullable=False)
    amount = Column(Numeric(14, 2), nullable=False, default=0)
    summary = Column(String(300), nullable=True)
    payload = Column(JSON, nullable=True)
    steps = Column(JSON, nullable=True)  # [{"who": "role:owner" | "user:<id>", "by": id, "at": iso, "decision": ...}]
    step = Column(Integer, nullable=False, default=0)
    status = Column(String(10), nullable=False, default="pending")
    submitted_by = Column(String, nullable=True)
    decided_by = Column(String, nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)
    reason = Column(String(300), nullable=True)


class PettyFloat(Base, TimestampMixin, TenantMixin):
    __tablename__ = "petty_floats"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    ledger_account_id = Column(String, nullable=False)  # a cash account of its own
    holder_name = Column(String(120), nullable=True)
    holder_user_id = Column(String, nullable=True)
    holder_staff_id = Column(String, nullable=True)  # an Ops staff profile: their WhatsApp bill photos come here
    property_id = Column(String, nullable=True)
    fixed_amount = Column(Numeric(12, 2), nullable=False, default=0)  # the float it is topped back up to
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(String, nullable=True)


class PettyVoucher(Base, TimestampMixin, TenantMixin):
    __tablename__ = "petty_vouchers"
    __table_args__ = (
        Index("uq_petty_vouchers_number", "tenant_id", "float_id", "number", unique=True),
        Index("ix_petty_vouchers_float_date", "tenant_id", "float_id", "voucher_date"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    float_id = Column(String, ForeignKey("petty_floats.id", ondelete="CASCADE"), nullable=False)
    number = Column(String(30), nullable=False)  # PC/2026-27/0001, per float
    voucher_date = Column(Date, nullable=False)
    direction = Column(String(3), nullable=False)  # in (top-up) | out (a spend)
    amount = Column(Numeric(12, 2), nullable=False)
    gst_amount = Column(Numeric(12, 2), nullable=True)
    category = Column(String(40), nullable=True)  # a cost key: overhead:<cat> or bill:<cat>
    label = Column(String(200), nullable=True)
    from_account_id = Column(String, nullable=True)  # a top-up: the bank or cash it came from
    receipt_key = Column(String, nullable=True)
    status = Column(String(10), nullable=False, default="pending")  # pending | approved | rejected
    source = Column(String(10), nullable=False, default="manual")  # manual | whatsapp
    ops_expense_id = Column(String, nullable=True)  # a trip/stay bill the holder sent: it counts on the booking
    account_expense_id = Column(String, nullable=True)  # the running cost an approved spend became
    property_id = Column(String, nullable=True)
    submitted_by = Column(String, nullable=True)
    submitted_staff_id = Column(String, nullable=True)
    reviewed_by = Column(String, nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    reason = Column(String(300), nullable=True)
    note = Column(Text, nullable=True)


class PettyCount(Base, TimestampMixin, TenantMixin):
    __tablename__ = "petty_counts"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    float_id = Column(String, ForeignKey("petty_floats.id", ondelete="CASCADE"), nullable=False)
    counted_on = Column(Date, nullable=False)
    counted = Column(Numeric(12, 2), nullable=False)
    book = Column(Numeric(12, 2), nullable=False)
    difference = Column(Numeric(12, 2), nullable=False)  # counted - book (a shortfall is negative)
    note = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)


class OtaPayout(Base, TimestampMixin, TenantMixin):
    __tablename__ = "ota_payouts"
    __table_args__ = (Index("ix_ota_payouts_date", "tenant_id", "payout_date"),)

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    channel = Column(String(40), nullable=False)  # accounts_pnl.channel_key value
    payout_date = Column(Date, nullable=False)
    reference = Column(String(80), nullable=True)
    gross = Column(Numeric(14, 2), nullable=False, default=0)  # what guests paid the OTA for these bookings
    commission = Column(Numeric(12, 2), nullable=False, default=0)  # without GST
    commission_gst = Column(Numeric(12, 2), nullable=False, default=0)
    tds = Column(Numeric(12, 2), nullable=False, default=0)  # section 194-O
    tcs = Column(Numeric(12, 2), nullable=False, default=0)  # GST TCS
    other = Column(Numeric(12, 2), nullable=False, default=0)  # other deductions (taken as commission)
    net = Column(Numeric(14, 2), nullable=False, default=0)  # what reached the bank
    account_id = Column(String, nullable=True)  # ledger account it was paid into (default: Bank)
    source = Column(String(10), nullable=False, default="typed")  # typed | file
    filename = Column(String(200), nullable=True)
    status = Column(String(10), nullable=False, default="posted")  # posted | void
    note = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)


class OtaPayoutLine(Base, TimestampMixin, TenantMixin):
    __tablename__ = "ota_payout_lines"
    __table_args__ = (Index("ix_ota_payout_lines_stay", "tenant_id", "stay_id"),)

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    payout_id = Column(String, ForeignKey("ota_payouts.id", ondelete="CASCADE"), nullable=False, index=True)
    stay_id = Column(String, nullable=True)
    booking_ref = Column(String(80), nullable=True)
    guest = Column(String(120), nullable=True)
    gross = Column(Numeric(12, 2), nullable=False, default=0)
    commission = Column(Numeric(12, 2), nullable=False, default=0)
    commission_gst = Column(Numeric(12, 2), nullable=False, default=0)
    tds = Column(Numeric(12, 2), nullable=False, default=0)
    tcs = Column(Numeric(12, 2), nullable=False, default=0)
