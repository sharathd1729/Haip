"""Post-checkout guest loyalty & referral program (Phase 4, migration 243).

One referral code per checked-out stay (or guest); tracks friend discount %, referrer credit earned, and usage count.
Strictly tenant-scoped with forced RLS.
"""
from sqlalchemy import Column, ForeignKey, Integer, String, UniqueConstraint

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class GuestReferral(Base, TimestampMixin, TenantMixin):
    __tablename__ = "guest_referrals"
    __table_args__ = (
        UniqueConstraint("tenant_id", "referral_code", name="uq_guest_referrals_code"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    referrer_guest_id = Column(String, ForeignKey("guests.id"), nullable=False, index=True)
    stay_id = Column(String, ForeignKey("stays.id"), nullable=True, index=True)
    referral_code = Column(String(32), nullable=False)
    friend_discount_pct = Column(Integer, nullable=False, default=10)
    referrer_credit_inr = Column(Integer, nullable=False, default=1000)
    uses_count = Column(Integer, nullable=False, default=0)
    credits_earned_inr = Column(Integer, nullable=False, default=0)
    status = Column(String(20), nullable=False, default="active")   # active | paused | redeemed
