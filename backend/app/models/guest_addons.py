"""Guest add-ons bought from a private link (migration 194; services/guest_addons.py)."""

from sqlalchemy import JSON, Column, Date, DateTime, ForeignKey, Numeric, String, UniqueConstraint

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class GuestAddonLink(Base, TimestampMixin, TenantMixin):
    """One private link per stay: the add-ons page and the guest app (/r/app/<token>). Only the token's SHA-256 is stored;
    the token is an HMAC of id + nonce."""

    __tablename__ = "guest_addon_links"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    stay_id = Column(String, ForeignKey("stays.id", ondelete="CASCADE"), nullable=False)
    nonce = Column(String(32), nullable=False)
    token_hash = Column(String(64), nullable=False)
    # Guest app (migration 238). indemnity = {name, clauses, sha, signature, signed_at}: the exact words signed.
    indemnity = Column(JSON, nullable=True)
    signed_at = Column(DateTime(timezone=True), nullable=True)
    rating = Column(JSON, nullable=True)  # {stars, words}
    rated_at = Column(DateTime(timezone=True), nullable=True)
    opened_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("stay_id", name="uq_guest_addon_links_stay"),
        UniqueConstraint("token_hash", name="uq_guest_addon_links_token"),
    )


class GuestAddonOrder(Base, TimestampMixin, TenantMixin):
    """What a guest picked. status: awaiting_approval -> awaiting_payment -> paid; or declined / cancelled.
    items = [{addon_id, name, quantity, unit_price, line_total, category, needs_approval, stay_change}]."""

    __tablename__ = "guest_addon_orders"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    stay_id = Column(String, ForeignKey("stays.id", ondelete="CASCADE"), nullable=False)
    items = Column(JSON, nullable=False)
    amount = Column(Numeric(10, 2), nullable=False)
    status = Column(String(20), nullable=False)
    payment_link_id = Column(String, ForeignKey("stay_payment_links.id", ondelete="SET NULL"), nullable=True)
    ops_item_id = Column(String, nullable=True)
    decided_by = Column(String, nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)
    decline_reason = Column(String(200), nullable=True)
    paid_at = Column(DateTime(timezone=True), nullable=True)
    # Delivery (migration 238): which day it is for, how far it is, and a refund when the team cannot do it.
    wanted_on = Column(Date, nullable=True)
    progress = Column(String(12), nullable=True)  # preparing | on_way | delivered
    refund_status = Column(String(10), nullable=True)  # due | done

    __table_args__ = (UniqueConstraint("payment_link_id", name="uq_guest_addon_orders_link"),)
