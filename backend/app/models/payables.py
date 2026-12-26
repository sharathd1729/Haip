"""Money out (plan Phase 3, owner approved 15 Dec 2026, migration 233): vendors, bill payments and real gateway fees.

A BILL is not a new table: it is a cost the business already records (``ops_expenses`` = a bill on a booking or a unit,
``account_expenses`` = an overhead, one bill per month when it repeats), with the payable fields added on those rows:
vendor, bill number, due date and how it was settled (``settle``: paid on the spot from an account, owed to the vendor,
or NULL = how it was paid is not recorded, the old rows). A bill is addressed as (bill_type, bill_ref): ("ops", expense
id) or ("overhead", "<expense id>:<YYYY-MM>").

``bill_payments`` pay one or several owed bills (``bill_payment_lines`` = how much of each), from a bank, cash, card or
the owner's pocket (a ledger account), with TDS held back at payment. A void payment stays, marked void; the ledger
reverses it. ``payment_fees`` = Razorpay's REAL fee and its GST per guest payment, read from a settlement; the P&L uses
it in place of the estimate.
"""

from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, Text

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class MoneyParty(Base, TimestampMixin, TenantMixin):
    """Someone the business pays (a vendor) or, from Phase 2, bills (a customer that is not a guest). PAN is stored only
    encrypted, with its last 4 and a hash so TDS thresholds can be added up per PAN."""

    __tablename__ = "money_parties"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    name = Column(String(200), nullable=False)
    is_vendor = Column(Boolean, nullable=False, default=True)
    is_customer = Column(Boolean, nullable=False, default=False)
    gstin = Column(String(15), nullable=True)
    state_code = Column(String(2), nullable=True)  # from the GSTIN's first two digits
    pan_enc = Column(Text, nullable=True)
    pan_last4 = Column(String(4), nullable=True)
    pan_hash = Column(String(64), nullable=True)
    msme = Column(Boolean, nullable=False, default=False)
    tds_section = Column(String(12), nullable=True)  # services/tds.SECTIONS key
    payment_terms_days = Column(Integer, nullable=True)
    default_account = Column(String(60), nullable=True)  # a cost key (bill:repair, overhead:rent ...)
    note = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(String, nullable=True)
    # Where to pay them (234): the account number and UPI id only encrypted (bank_enc = Fernet JSON), last 4 shown.
    bank_holder = Column(String(120), nullable=True)
    bank_ifsc = Column(String(11), nullable=True)
    bank_enc = Column(Text, nullable=True)
    bank_last4 = Column(String(4), nullable=True)
    has_upi = Column(Boolean, nullable=False, default=False)
    guest_id = Column(String, nullable=True)  # the guest / agent this vendor also is (netting what each owes)

    __table_args__ = (Index("ix_money_parties_tenant_name", "tenant_id", "name"),)


class BillPayment(Base, TimestampMixin, TenantMixin):
    __tablename__ = "bill_payments"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    party_id = Column(String, ForeignKey("money_parties.id", ondelete="SET NULL"), nullable=True)
    paid_on = Column(Date, nullable=False)
    account_id = Column(String, nullable=False)  # ledger account the money left from (bank, cash, card, capital)
    amount = Column(Numeric(12, 2), nullable=False)  # what left the account
    tds_amount = Column(Numeric(12, 2), nullable=False, default=0)
    tds_section = Column(String(12), nullable=True)
    reference = Column(String(80), nullable=True)
    note = Column(Text, nullable=True)
    status = Column(String(10), nullable=False, default="posted")  # posted | void | pending (approval) | rejected
    kind = Column(String(10), nullable=False, default="payment")  # payment | advance (no bill yet) | netting
    stay_payment_id = Column(String, nullable=True)  # netting: the guest-side payment it made on the booking
    bank_line_id = Column(String, nullable=True)
    voided_by = Column(String, nullable=True)
    voided_at = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(String, nullable=True)

    __table_args__ = (Index("ix_bill_payments_tenant_paid", "tenant_id", "paid_on"),)


class BillPaymentLine(Base, TenantMixin):
    __tablename__ = "bill_payment_lines"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    payment_id = Column(String, ForeignKey("bill_payments.id", ondelete="CASCADE"), nullable=False, index=True)
    bill_type = Column(String(10), nullable=False)  # ops | overhead
    bill_ref = Column(String(80), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)  # applied to the bill, TDS included

    __table_args__ = (Index("ix_bill_payment_lines_bill", "tenant_id", "bill_type", "bill_ref"),)


class PaymentFee(Base, TimestampMixin, TenantMixin):
    __tablename__ = "payment_fees"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    stay_payment_id = Column(String, ForeignKey("stay_payments.id", ondelete="CASCADE"), nullable=False)
    fee = Column(Numeric(12, 2), nullable=False)  # GST included, as Razorpay reports it
    tax = Column(Numeric(12, 2), nullable=False, default=0)
    settlement_id = Column(String(40), nullable=False)
    settled_on = Column(Date, nullable=True)

    __table_args__ = (Index("uq_payment_fees_payment", "tenant_id", "stay_payment_id", unique=True),)


class RazorpaySettlement(Base, TimestampMixin, TenantMixin):
    """One Razorpay payout to the client's bank (from the settlement report): what landed, and the fees and GST taken
    before it. A bank line of that amount is matched to it (services/bank_matching)."""

    __tablename__ = "razorpay_settlements"
    __table_args__ = (Index("uq_razorpay_settlements_id", "tenant_id", "settlement_id", unique=True),)

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    settlement_id = Column(String(40), nullable=False)
    utr = Column(String(40), nullable=True)
    settled_on = Column(Date, nullable=True)
    amount = Column(Numeric(14, 2), nullable=False, default=0)  # what reached the bank
    fees = Column(Numeric(12, 2), nullable=False, default=0)  # incl. GST on the fees
    tax = Column(Numeric(12, 2), nullable=False, default=0)
    items = Column(Integer, nullable=False, default=0)
