from sqlalchemy import Column, String, Boolean, JSON, ForeignKey, DateTime
from sqlalchemy.types import TypeDecorator
from sqlalchemy.orm import relationship
from app.core.database import Base
from app.models.base import TimestampMixin, TenantMixin, SoftDeleteMixin, gen_uuid
import enum


class UserRole(str, enum.Enum):
    OWNER = "owner"
    MANAGER = "manager"
    RESERVATIONS = "reservations"
    CONCIERGE = "concierge"
    FOH = "foh"
    MARKETING = "marketing"
    COMPLIANCE = "compliance"
    READ_ONLY = "read_only"


class CustomRole(str):
    """An owner-created access role (tenant_roles, migration 224): a plain key that is not a UserRole. `.value` lets
    the many `user.role.value` call sites keep working; it never equals a UserRole, so every require_roles() check
    denies it (a custom role reaches endpoints only through capabilities)."""

    @property
    def value(self) -> str:
        return str(self)

    @property
    def name(self) -> str:
        return str(self).upper()


def coerce_role(raw: "str | UserRole | None") -> "UserRole | CustomRole | None":
    """A stored or submitted role -> UserRole for the eight built-in keys (stored as names, 'OWNER', or values,
    'owner'), else a CustomRole."""
    if raw is None or isinstance(raw, (UserRole, CustomRole)):
        return raw
    if raw in UserRole.__members__:
        return UserRole[raw]
    try:
        return UserRole(raw)
    except ValueError:
        return CustomRole(raw)


class RoleType(TypeDecorator):
    """users.role / user_invitations.role: a VARCHAR holding a tenant role key (migration 224 turned a native enum
    column into VARCHAR). Built-in roles are written as the enum NAME ('OWNER'), exactly what the old SAEnum wrote,
    so existing rows need no rewrite and a rollback still reads them; custom keys are lowercase slugs."""

    impl = String(64)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        value = coerce_role(value)
        if value is None:
            return None
        return value.name if isinstance(value, UserRole) else str(value)

    def process_result_value(self, value, dialect):
        return coerce_role(value)


class User(Base, TimestampMixin, TenantMixin, SoftDeleteMixin):
    __tablename__ = "users"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    email = Column(String(255), nullable=False, index=True)
    phone = Column(String(20), nullable=True)
    name = Column(String(255), nullable=False)
    hashed_password = Column(String(255), nullable=True)
    role = Column(RoleType(), default=UserRole.CONCIERGE, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    is_deleted = Column(Boolean, default=False, nullable=False)
    is_available_for_assignment = Column(Boolean, default=True, nullable=False)  # K14
    is_mfa_enabled = Column(Boolean, default=False, nullable=False)
    # IVR call routing (migration 084): opt-in to being in the round-robin/
    # parallel-ring agent pool for inbound calls. Needs `phone` set to be
    # actually eligible -- see ivr_routing_service.get_eligible_agents().
    ivr_call_routing_enabled = Column(Boolean, default=False, nullable=False)
    # migration 085: when this agent was last dialed for an inbound call --
    # longest_idle strategy picks whoever's value is oldest (NULL = never
    # dialed, treated as most idle).
    ivr_last_dialed_at = Column(DateTime(timezone=True), nullable=True)
    last_seen_at = Column(DateTime(timezone=True), nullable=True)  # W18: presence heartbeat
    # The person agreed to get lead alerts on their own WhatsApp (migration 151; used by the staff alert chain).
    whatsapp_alerts_opt_in_at = Column(DateTime(timezone=True), nullable=True)
    mfa_secret = Column(String(64), nullable=True)   # base32 TOTP secret (encrypted at rest recommended)
    # migration 090: staff avatar photo. Fixed S3 key (media_storage.upload_user_avatar),
    # presigned on read -- never store a URL directly, same convention as
    # tenants.ivr_greeting_audio_key.
    avatar_s3_key = Column(String(500), nullable=True)

    # Google/Microsoft SSO
    google_id = Column(String(255), nullable=True)
    microsoft_id = Column(String(255), nullable=True)

    # Villa-level scope (for ABAC) — list of property IDs
    property_scope = Column(JSON, default=list)

    # Notification prefs
    notification_prefs = Column(JSON, default=dict)

    # A7: daily owner digest opt-in (default False — explicit opt-in required)
    digest_opt_in = Column(Boolean, default=False, nullable=False)

    # Platform-level signup consent (HAIP's own terms/marketing/analytics —
    # distinct from the guest-facing Consent model in models/consent.py,
    # which tracks DPDP consent for hospitality guests, not HAIP users).
    consent_transactional = Column(Boolean, default=True, nullable=False)
    consent_marketing = Column(Boolean, default=False, nullable=False)
    consent_analytics = Column(Boolean, default=False, nullable=False)
    consent_recorded_at = Column(DateTime(timezone=True), nullable=True)

    tenant = relationship("Tenant", back_populates="users")
    refresh_tokens = relationship("RefreshToken", back_populates="user", lazy="dynamic")

    @property
    def avatar_url(self) -> str | None:
        """Presigned read URL for avatar_s3_key -- computed on access so
        UserOut's from_attributes picks it up for free on every endpoint
        that already returns a User. generate_presigned_url is a local
        HMAC signature, not a network call, so this is cheap even across
        a list of users."""
        if not self.avatar_s3_key:
            return None
        from app.services.media_storage import get_presigned_media_url
        return get_presigned_media_url(self.avatar_s3_key)


class RefreshToken(Base, TimestampMixin):
    __tablename__ = "refresh_tokens"

    id = Column(String, primary_key=True, default=gen_uuid)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    tenant_id = Column(String, nullable=False, index=True)
    token_hash = Column(String(255), nullable=False, index=True)
    is_revoked = Column(Boolean, default=False, nullable=False)
    # Grace-window reuse detection (migration 056) -- see auth.py's refresh_token().
    revoked_at = Column(DateTime(timezone=True), nullable=True)
    replaced_by_token_hash = Column(String(255), nullable=True, index=True)

    user = relationship("User", back_populates="refresh_tokens")


class UserInvitation(Base, TimestampMixin):
    __tablename__ = "user_invitations"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    invited_by = Column(String, ForeignKey("users.id"), nullable=False)
    email = Column(String(255), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    role = Column(RoleType(), nullable=False, default=UserRole.CONCIERGE)
    token = Column(String(255), nullable=False, unique=True, index=True)
    is_accepted = Column(Boolean, default=False, nullable=False)
    is_revoked = Column(Boolean, default=False, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)

    inviter = relationship("User", foreign_keys=[invited_by])
