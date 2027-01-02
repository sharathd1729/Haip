"""SQLAlchemy models for the multi-tenant Self-Service Itinerary & Structured Quotation Builder.

Tables (all tenant-scoped with forced PostgreSQL RLS in migration 248):
  * itinerary_tenant_configs  — one-time brand theme, rate card, caravans, inclusions, terms & contact footer
  * itinerary_templates       — curated circuit presets with lat/lng stops and default day-by-day copy
  * itinerary_quotes          — saved quotations linked optionally to an inquiry/booking, with share_token & edit history
"""
from __future__ import annotations

from sqlalchemy import (
    Boolean,
    Column,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class ItineraryTenantConfig(Base, TimestampMixin, TenantMixin):
    __tablename__ = "itinerary_tenant_configs"
    __table_args__ = (
        UniqueConstraint("tenant_id", name="uq_itinerary_tenant_configs_tenant"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    origin_name = Column(String(120), nullable=False, default="Base Location")
    origin_lat = Column(String(32), nullable=False, default="12.9716")
    origin_lng = Column(String(32), nullable=False, default="77.5946")
    theme_json = Column(JSON, nullable=False, default=dict)
    pricing_rules_json = Column(JSON, nullable=False, default=dict)
    inclusions_json = Column(JSON, nullable=False, default=dict)
    terms_json = Column(JSON, nullable=False, default=dict)
    caravans_json = Column(JSON, nullable=False, default=list)
    contact_footer_json = Column(JSON, nullable=False, default=dict)


class ItineraryTemplate(Base, TimestampMixin, TenantMixin):
    __tablename__ = "itinerary_templates"
    __table_args__ = (
        UniqueConstraint("tenant_id", "slug", name="uq_itinerary_templates_tenant_slug"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    slug = Column(String(100), nullable=False)
    name = Column(String(160), nullable=False)
    subtitle = Column(String(280), nullable=True)
    category = Column(String(60), nullable=False, default="circuit")
    stops_json = Column(JSON, nullable=False, default=list)
    default_days = Column(Integer, nullable=False, default=2)
    days_json = Column(JSON, nullable=False, default=list)
    stay_type = Column(String(40), nullable=False, default="partner_estate")
    default_parking_per_night = Column(Integer, nullable=False, default=0)
    interstate = Column(Boolean, nullable=False, default=False)
    default_permits_note = Column(Text, nullable=True)
    hero_image_url = Column(String(500), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    sort_order = Column(Integer, nullable=False, default=0)


class ItineraryQuote(Base, TimestampMixin, TenantMixin):
    __tablename__ = "itinerary_quotes"
    __table_args__ = (
        UniqueConstraint("tenant_id", "quote_ref", name="uq_itinerary_quotes_tenant_ref"),
        UniqueConstraint("share_token", name="uq_itinerary_quotes_share_token"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    inquiry_id = Column(String, ForeignKey("inquiries.id"), nullable=True, index=True)
    booking_id = Column(String, ForeignKey("stays.id"), nullable=True, index=True)
    template_id = Column(String, ForeignKey("itinerary_templates.id"), nullable=True, index=True)
    created_by = Column(String, ForeignKey("users.id"), nullable=True)

    quote_ref = Column(String(64), nullable=False)
    share_token = Column(String(64), nullable=False, index=True)
    valid_until = Column(String(32), nullable=True)

    guest_name = Column(String(160), nullable=True)
    guest_phone = Column(String(40), nullable=True)
    guest_email = Column(String(160), nullable=True)

    title = Column(String(200), nullable=False, default="Custom Itinerary")
    subtitle = Column(String(320), nullable=True)
    route_label = Column(String(320), nullable=True)
    departure_date = Column(String(32), nullable=True)
    duration_days = Column(Integer, nullable=False, default=2)
    guest_count = Column(Integer, nullable=False, default=4)
    caravan_key = Column(String(80), nullable=True)
    caravan_name = Column(String(160), nullable=True)

    stops_json = Column(JSON, nullable=False, default=list)
    route_geometry_json = Column(JSON, nullable=True)
    config_snapshot_json = Column(JSON, nullable=False, default=dict)
    days_json = Column(JSON, nullable=False, default=list)
    selected_kits = Column(JSON, nullable=False, default=list)
    pricing_overrides_json = Column(JSON, nullable=False, default=dict)
    computed_quote_json = Column(JSON, nullable=False, default=dict)
    custom_notes_json = Column(JSON, nullable=False, default=dict)
    edit_history_json = Column(JSON, nullable=False, default=list)

    status = Column(String(32), nullable=False, default="draft", index=True)
    origin = Column(String(40), nullable=False, default="staff_desk")
