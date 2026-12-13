"""Overheads (migration 230): costs that belong to no single booking (salaries, rent, insurance...), typed on Accounts.

Bills on a booking stay in ops_expenses; Meta ad spend is read from ad_metrics. A ``monthly`` row counts once in every
month from ``spent_on`` until ``ends_on`` (open = until stopped); nothing is copied per month. ``amount`` includes GST.
"""

from sqlalchemy import Column, Date, ForeignKey, Index, Numeric, String, Text

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class AccountExpense(Base, TimestampMixin, TenantMixin):
    __tablename__ = "account_expenses"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    label = Column(String(200), nullable=False)
    category = Column(String(30), nullable=False)  # schemas/accounts.OVERHEAD_CATEGORIES
    amount = Column(Numeric(12, 2), nullable=False)  # GST included
    gst_amount = Column(Numeric(12, 2), nullable=True)  # GST printed on the bill, when typed
    spent_on = Column(Date, nullable=False)  # the bill's date; a monthly cost's first month
    repeats = Column(String(10), nullable=False, default="none")  # none | monthly
    ends_on = Column(Date, nullable=True)  # monthly only: last day it still counts
    property_id = Column(
        String, ForeignKey("properties.id", ondelete="SET NULL"), nullable=True
    )  # NULL = whole business
    vendor = Column(String(120), nullable=True)
    note = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)

    __table_args__ = (Index("ix_account_expenses_tenant_spent", "tenant_id", "spent_on"),)
