"""Operations module tables (migration 178).

Staff are NOT guests. A phone number on an active StaffProfile is routed to the ops handler on inbound WhatsApp and never
reaches identity resolution, leads, the inbox or the concierge (workers/tasks/whatsapp.py).

Who gets an alert is decided only by roster_service.recipients_for_step (shift patterns + overrides + escalation chains).
"""

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class StaffProfile(Base, TimestampMixin, TenantMixin):
    """An on-ground staff member. May have no HAIP login (user_id NULL): they act through WhatsApp buttons."""

    __tablename__ = "staff_profiles"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=True)
    name = Column(String(120), nullable=False)
    phone_e164 = Column(String(20), nullable=False)
    languages = Column(JSON, default=list)
    whatsapp_opt_in_at = Column(DateTime(timezone=True), nullable=True)
    active = Column(Boolean, nullable=False, default=True)
    notes = Column(Text, nullable=True)
    # Their last WhatsApp message to us (migration 180): inside 24 hours a plain text can reach them, else a template.
    last_inbound_at = Column(DateTime(timezone=True), nullable=True)
    # Their private phone page (/r/team/<token>, services/staff_app.py, migration 238). A new nonce cancels the old link.
    app_nonce = Column(String(32), nullable=True)
    app_token_hash = Column(String(64), nullable=True)

    __table_args__ = (
        UniqueConstraint("tenant_id", "phone_e164", name="uq_staff_profiles_phone"),
        Index("uq_staff_profiles_app_token", "app_token_hash", unique=True),
    )


class StaffDuty(Base, TimestampMixin, TenantMixin):
    __tablename__ = "staff_duties"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    staff_id = Column(
        String,
        ForeignKey("staff_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    duty = Column(String(30), nullable=False)
    property_id = Column(String, ForeignKey("properties.id"), nullable=True)  # NULL = every property


class ShiftPattern(Base, TimestampMixin, TenantMixin):
    """Weekly repeating shift. Minutes are local (tenant timezone). end_minute <= start_minute = crosses midnight."""

    __tablename__ = "shift_patterns"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    staff_id = Column(
        String,
        ForeignKey("staff_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    duty = Column(String(30), nullable=False)
    property_id = Column(String, ForeignKey("properties.id"), nullable=True)
    weekday = Column(Integer, nullable=False)  # 0 = Monday
    start_minute = Column(Integer, nullable=False)  # 0..1439
    end_minute = Column(Integer, nullable=False)  # 1..1440
    active = Column(Boolean, nullable=False, default=True)


class ShiftOverride(Base, TimestampMixin, TenantMixin):
    """leave = off in the window; swap = off, replacement covers their duties; extra = on duty in the window."""

    __tablename__ = "shift_overrides"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    staff_id = Column(
        String,
        ForeignKey("staff_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    kind = Column(String(10), nullable=False)
    starts_at = Column(DateTime(timezone=True), nullable=False)
    ends_at = Column(DateTime(timezone=True), nullable=False)
    duty = Column(String(30), nullable=True)
    property_id = Column(String, ForeignKey("properties.id"), nullable=True)
    replacement_staff_id = Column(String, ForeignKey("staff_profiles.id"), nullable=True)
    note = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)


class EscalationChain(Base, TimestampMixin, TenantMixin):
    __tablename__ = "escalation_chains"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    duty = Column(String(30), nullable=False)
    property_id = Column(String, ForeignKey("properties.id"), nullable=True)
    # A chain for one kind of guest request (guest_app_config request types); NULL = the duty's chain (migration 238).
    request_type = Column(String(30), nullable=True)
    steps = Column(JSON, nullable=False)


class OpsSettings(Base, TimestampMixin, TenantMixin):
    __tablename__ = "ops_settings"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, unique=True)
    alerts_enabled = Column(Boolean, nullable=False, default=True)
    sla = Column(JSON, nullable=True)
    quiet_hours = Column(JSON, nullable=True)
    templates = Column(JSON, nullable=True)
    template_language = Column(String(10), nullable=False, default="en")
    # Mid-stay check (ops_midstay_check): NULL = on once its template is approved; TRUE/FALSE = the owner's choice.
    midstay_check_enabled = Column(Boolean, nullable=True)
    # The business's copy of its pack's data (ops_pack_seed, migration 192): {pack: {duties, issue_types, paperwork, addons,
    # auto_messages, flow}}. Seeding fills missing keys only; a person's edit is never overwritten.
    pack_config = Column(JSON, nullable=True)
    # Staff assistant (ops_staff_assistant, migration 193): NULL/FALSE = off; TRUE = the owner turned it on.
    staff_assistant_enabled = Column(Boolean, nullable=True)
    # Review request (ops_review_request): NULL = on once its template is approved; TRUE/FALSE = the owner's choice.
    review_request_enabled = Column(Boolean, nullable=True)
    # Phase 1 follow & automatic work switch (migration 239).
    auto_work_on = Column(Boolean, nullable=False, default=False)
    auto_work_from = Column(Date, nullable=True)
    rules = Column(JSON, nullable=True)


class OpsItem(Base, TimestampMixin, TenantMixin):
    """Something that needs a person: an incident, an unpaid balance at check-out, an overdue checklist."""

    __tablename__ = "ops_items"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    kind = Column(String(20), nullable=False)
    title = Column(String(200), nullable=False)
    summary = Column(Text, nullable=True)
    category = Column(String(30), nullable=True)
    severity = Column(String(10), nullable=False)
    duty = Column(String(30), nullable=False)
    status = Column(String(15), nullable=False, default="open")
    source = Column(String(20), nullable=False, default="staff")  # staff | guest_chat | service_request | system | manager
    # Idempotency key of what opened it ("msg:<message id>" for a guest's chat, "ssr:<service request id>"): unique per
    # tenant when set (migration 191), so the same message or request never opens a second ticket.
    source_ref = Column(String(120), nullable=True)

    property_id = Column(String, ForeignKey("properties.id"), nullable=True)
    stay_id = Column(String, ForeignKey("stays.id"), nullable=True)
    guest_id = Column(String, ForeignKey("guests.id"), nullable=True)
    conversation_id = Column(String, nullable=True)
    service_request_id = Column(String, nullable=True)

    current_step = Column(Integer, nullable=False, default=0)
    dispatched_step = Column(Integer, nullable=True)  # last step actually alerted
    dispatch_after = Column(DateTime(timezone=True), nullable=True)  # quiet hours: hold the first alert until then
    step_started_at = Column(DateTime(timezone=True), nullable=True)
    ack_due_at = Column(DateTime(timezone=True), nullable=True)
    resolve_due_at = Column(DateTime(timezone=True), nullable=True)
    resolve_breached_at = Column(DateTime(timezone=True), nullable=True)
    repeat_count = Column(Integer, nullable=False, default=0)  # re-alerts after the chain ran out
    escalation_exhausted = Column(Boolean, nullable=False, default=False)

    acknowledged_at = Column(DateTime(timezone=True), nullable=True)
    acknowledged_by_staff_id = Column(String, nullable=True)
    acknowledged_by_user_id = Column(String, nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)
    resolved_by_staff_id = Column(String, nullable=True)
    resolved_by_user_id = Column(String, nullable=True)
    resolution_note = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)
    # A guest's request (guest app, migration 238): its kind, the person on the way, what was wrong, where the guest is.
    request_type = Column(String(30), nullable=True)
    on_way_at = Column(DateTime(timezone=True), nullable=True)
    eta_minutes = Column(Integer, nullable=True)
    cause = Column(String(80), nullable=True)
    location = Column(JSON, nullable=True)  # {lat, lng, at}: shared by the guest on an emergency
    # Phase 1 SLA & merge fields (migration 239).
    first_promise_at = Column(DateTime(timezone=True), nullable=True)
    joined_into_id = Column(String, ForeignKey("ops_items.id", ondelete="SET NULL"), nullable=True)
    new_time_asked_at = Column(DateTime(timezone=True), nullable=True)
    late_told_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        Index("ix_ops_items_stay", "tenant_id", "stay_id"),
        Index("ix_ops_items_open", "tenant_id", "status"),
        Index(
            "uq_ops_items_source_ref",
            "tenant_id",
            "source_ref",
            unique=True,
            postgresql_where=text("source_ref IS NOT NULL"),
            sqlite_where=text("source_ref IS NOT NULL"),
        ),
    )


class OpsItemMessage(Base, TimestampMixin, TenantMixin):
    """The chat on one guest request (migration 238). side: guest | staff | note (team only, never shown to the guest)."""

    __tablename__ = "ops_item_messages"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False)
    item_id = Column(String, ForeignKey("ops_items.id", ondelete="CASCADE"), nullable=False)
    side = Column(String(8), nullable=False)
    author = Column(String(120), nullable=True)
    body = Column(Text, nullable=True)
    photo_key = Column(String, nullable=True)

    __table_args__ = (Index("ix_ops_item_messages_item", "tenant_id", "item_id", "created_at"),)


class OpsEscalationEvent(Base, TenantMixin):
    __tablename__ = "ops_escalation_events"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    item_id = Column(
        String,
        ForeignKey("ops_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    event = Column(String(30), nullable=False)
    step = Column(Integer, nullable=True)
    actor_staff_id = Column(String, nullable=True)
    actor_user_id = Column(String, nullable=True)
    detail = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False)


class OpsAlertSend(Base, TimestampMixin, TenantMixin):
    """One alert to one recipient for one step. The quick-reply payload carries this row's id + nonce."""

    __tablename__ = "ops_alert_sends"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    item_id = Column(
        String,
        ForeignKey("ops_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    step = Column(Integer, nullable=False)
    staff_id = Column(String, nullable=True)
    user_id = Column(String, nullable=True)
    phone_e164 = Column(String(20), nullable=True)
    channel = Column(String(10), nullable=False)  # whatsapp | push
    template = Column(String(80), nullable=True)
    wamid = Column(String(128), nullable=True, unique=True)
    status = Column(String(12), nullable=False, default="queued")  # queued|sent|delivered|read|failed|skipped
    error = Column(Text, nullable=True)
    nonce = Column(String(32), nullable=True)
    response = Column(String(12), nullable=True)  # ack | decline
