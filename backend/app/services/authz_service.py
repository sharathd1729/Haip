"""Capability-based authorization (HAIP_MCP_Connector_Plan.md Phase 1,
target architecture §1). This is the *only* place that reads
`role_capabilities` -- REST endpoints and the MCP layer must both call
through here so they can never disagree (plan's invariant #2: "the MCP
layer owns zero permission rules").

A tenant with zero `role_capabilities` rows at all is unprovisioned (the
backfill in migration 057 should have prevented this for every tenant
that existed at deploy time, but a tenant created after a rollback/restore
gap could still land here) -- fails closed, same lesson as
get_workspace_context's zero-row handling for modules.
"""
from typing import Optional

import structlog
from fastapi import Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.cache import _rget, _rset
from app.core.database import get_db
from app.models.capability import Capability, RoleCapability
from app.models.user import User
from app.api.v1.deps import get_current_user

log = structlog.get_logger()

_CACHE_TTL = 300  # seconds

# Default role matrix (HAIP_MCP_Connector_Plan.md §2.3, "finance" column
# dropped per product decision 2026-08-02 -- UserRole has no FINANCE
# member). Duplicated from migration 057's one-time backfill copy rather
# than imported from it -- same convention as pipeline_stage_service's
# _DEFAULT_TAXONOMY vs. migrations 043/049's own inline seed SQL: a
# migration is a frozen snapshot of "what to do at that revision" and must
# not import live app code that can change after the migration ships.
# This copy is the one used for provisioning *new* tenants going forward.
_ROLES = ("owner", "manager", "reservations", "concierge", "foh", "marketing", "compliance", "read_only")

_DEFAULT_GRANTS: dict[str, set[str]] = {
    "leads.read": {"owner", "manager", "reservations", "concierge", "foh", "marketing", "read_only"},
    "leads.write": {"owner", "manager", "reservations", "concierge"},
    "leads.merge": {"owner", "manager"},
    "conversations.read": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "conversations.send": {"owner", "manager", "reservations", "concierge", "foh"},
    "calls.read": {"owner", "manager", "reservations", "concierge", "marketing", "read_only"},
    "calls.transcript.read": {"owner", "manager", "reservations", "concierge", "compliance"},
    "calls.recording.read": {"owner", "manager", "compliance"},
    "guests.read": {"owner", "manager", "reservations", "concierge", "foh", "marketing", "compliance", "read_only"},
    "guests.pii.reveal": {"owner", "manager", "reservations", "concierge", "compliance"},
    "bookings.read": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "revenue.read": {"owner", "manager", "marketing"},
    # Role-aware dashboard rebuild: agent-facing roles get their own scoped
    # view (endpoint scopes internally by current_user.id, this capability
    # just admits them past the door) instead of being locked out entirely.
    "analytics.read": {"owner", "manager", "reservations", "concierge", "foh", "marketing", "read_only"},
    "qa.read": {"owner", "manager", "concierge", "compliance", "read_only"},
    # Compliance overrides call-quality scores today (POST /qa/scores/{id}/override); migration 228 sets the cell.
    "qa.override": {"owner", "manager", "compliance"},
    "compliance.export": {"owner", "compliance"},
    "users.read": {"owner", "manager", "compliance"},
    "users.manage": {"owner"},
    "settings.manage": {"owner"},
    # Quote builder (migration 140 adds these cells for existing tenants).
    "quotes.write": {"owner", "manager", "reservations", "concierge"},
    "business_data.draft": {"owner", "manager", "reservations"},
    "business_data.publish": {"owner", "manager"},
    # Marketing Studio (migration 153). Approve is owner + manager by owner decision D3
    # (docs/marketing-website/PHASE0_AUDIT.md); nobody may approve a version they wrote or asked the AI for, except the owner.
    "marketing.read": {"owner", "manager", "marketing"},
    "marketing.edit": {"owner", "manager", "marketing"},
    "marketing.approve": {"owner", "manager"},
    # Website builder (migration 158). Same split as Marketing Studio: approve/publish = owner + manager, and nobody but
    # the owner may approve a version they wrote or asked the AI developer for.
    "website.read": {"owner", "manager", "marketing"},
    "website.edit": {"owner", "manager", "marketing"},
    "website.approve": {"owner", "manager"},
    # Operations module (migration 178 grants these to existing tenants).
    "ops.read": {"owner", "manager", "reservations", "concierge", "foh"},
    "ops.write": {"owner", "manager", "concierge", "foh"},
    "ops.manage": {"owner", "manager"},
    # Dynamic SOPs / Get found (migration 188 grants these to existing tenants). Anyone with sops.read may also work on
    # an SOP assigned to them (services/sops/service.py::can_work).
    "sops.read": {"owner", "manager", "marketing", "reservations", "concierge", "foh"},
    "sops.work": {"owner", "manager", "marketing"},
    "sops.manage": {"owner", "manager"},
    # Owner-defined roles (migration 224 grants these to existing tenants). Holders match who reaches the same screens
    # today, so nobody gains or loses anything; services/access_map.py groups them into the Roles editor's modules.
    "leads.manage": {"owner", "manager"},
    # Scope keys = who sees everyone's records today (migration 228 corrects 224's cells): leads were always limited to
    # "mine and unclaimed" below owner/manager (leads.py _visibility_scope); every role saw every call.
    "leads.scope.all": {"owner", "manager"},
    "conversations.scope.all": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "conversations.whatsapp": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "conversations.instagram": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "conversations.email_web": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "conversations.personal": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "calls.write": {"owner", "manager", "reservations", "concierge"},
    "calls.scope.all": set(_ROLES),
    "bookings.write": {"owner", "manager", "reservations"},
    "money.read": {"owner", "manager", "reservations", "concierge", "foh", "read_only"},
    "money.collect": {"owner", "manager", "reservations"},
    "ig_automations.read": {"owner", "manager"},
    "ig_automations.manage": {"owner", "manager"},
    "wa_campaigns.read": {"owner", "manager", "marketing"},
    "wa_campaigns.send": {"owner", "manager", "marketing"},
    "wa_campaigns.manage": {"owner", "manager"},
    "automations.manage": {"owner", "manager"},
    "ads.read": {"owner", "manager", "marketing"},
    "reports.read": {"owner", "manager", "reservations", "concierge", "compliance"},
    "reports.export": {"owner", "manager"},
    "targets.manage": {"owner", "manager"},
    # Phase 0b (migration 228): every endpoint guard is a capability. These keys cover what require_roles() guarded
    # with no matching key; holders are exactly the roles those guards admitted (tests/api/test_endpoint_access_unchanged).
    "settings.workspace": {"owner", "manager"},
    "users.invite": {"owner", "manager"},
    "money.manage": {"owner", "manager"},
    "ai.read": {"owner", "manager"},
    "ai.manage": {"owner", "manager"},
    "reports.business": {"owner", "manager"},
    "reports.scope.all": {"owner", "manager", "compliance"},
    # Access cleanup (migration 229): the inline role checks left after phase 0b. Holders = the roles those checks
    # admitted (inquiry_service BACKWARD_ROLES, quote privileged(), leads add-signal, mcp/server allowed roles).
    "leads.reopen": {"owner", "manager"},
    "quotes.approve": {"owner", "manager"},
    "guests.identity": {"owner", "manager", "reservations"},
    "mcp.use": {"owner", "manager"},
}

# Ready-made templates (access_map.TEMPLATE_ROLES): custom keys, so require_roles() denies them; every grant here is a
# capability. Scope keys are left out on purpose: these people see their own leads, chats and calls.
_TEMPLATE_GRANTS: dict[str, set[str]] = {
    "social_media": {"leads.read", "guests.read", "conversations.read", "conversations.send", "conversations.instagram",
                     "ig_automations.read", "ig_automations.manage", "marketing.read", "marketing.edit",
                     "analytics.read", "reports.read", "sops.read", "sops.work"},
    "wa_campaigns": {"leads.read", "guests.read", "conversations.read", "conversations.whatsapp", "wa_campaigns.read",
                     "wa_campaigns.send", "wa_campaigns.manage", "analytics.read", "reports.read"},
    "operations": {"guests.read", "bookings.read", "ops.read", "ops.write", "ops.manage", "conversations.read",
                   "conversations.send", "conversations.whatsapp", "analytics.read", "reports.read"},
    "accounts": {"guests.read", "bookings.read", "money.read", "money.collect", "revenue.read", "analytics.read",
                 "reports.read", "reports.export"},
}


def default_allowed(role: str, key: str) -> bool:
    return role in _DEFAULT_GRANTS.get(key, set()) or key in _TEMPLATE_GRANTS.get(role, set())


def seed_default_roles(db: Session, tenant_id: str) -> None:
    """Insert any missing built-in role and template rows for a tenant (idempotent; never renames an owner's edit)."""
    from app.models.capability import TenantRole
    from app.services.access_map import SYSTEM_ROLES, TEMPLATE_ROLES

    have = {k for (k,) in db.query(TenantRole.key).filter_by(tenant_id=tenant_id).all()}
    system = {k for k, _, _ in SYSTEM_ROLES}
    for key, label, description in SYSTEM_ROLES + TEMPLATE_ROLES:
        if key not in have:
            db.add(TenantRole(tenant_id=tenant_id, key=key, label=label, description=description,
                              is_system=key in system))
    db.flush()


def seed_default_capabilities(db: Session, tenant_id: str) -> None:
    """Seed the full role_capabilities matrix for a new tenant from the
    default grants above. Idempotent -- a tenant that already has rows is
    left untouched (safe to call from both /auth/register and any future
    one-off backfill)."""
    seed_default_roles(db, tenant_id)
    existing = db.query(RoleCapability.id).filter_by(tenant_id=tenant_id).first()
    if existing is not None:
        return

    cap_keys = [k for (k,) in db.query(Capability.key).all()]
    if not cap_keys:
        # Catalogue itself is unseeded (e.g. a fresh install whose migration
        # 057 hasn't run yet) -- nothing to grant against. Log and bail
        # rather than silently creating a matrix with unknown keys.
        log.error("capability_catalogue_empty", tenant_id=tenant_id)
        return

    rows = [
        RoleCapability(tenant_id=tenant_id, role=role, capability_key=key, allowed=default_allowed(role, key))
        for key in cap_keys
        for role in (*_ROLES, *_TEMPLATE_GRANTS)
    ]
    db.add_all(rows)
    db.commit()


def _cache_key(tenant_id: str, role: str) -> str:
    return f"cap:{tenant_id}:{role}"


def get_capabilities(db: Session, user: User) -> set[str]:
    """Returns the set of capability keys granted to this user's role in
    their tenant. Empty set means "no capabilities" -- callers must treat
    that as a real denial, not a fallback-to-permissive case."""
    tenant_id = user.tenant_id
    role = user.role.value if hasattr(user.role, "value") else user.role

    cached = _rget(_cache_key(tenant_id, role))
    if cached is not None:
        return set(cached)

    # Distinguish "unprovisioned tenant" (zero rows at all) from "this role
    # legitimately has zero granted capabilities" (rows exist, all denied).
    any_row = db.query(RoleCapability.id).filter_by(tenant_id=tenant_id).first()
    if any_row is None:
        log.error("tenant_capabilities_unprovisioned", tenant_id=tenant_id)
        return set()

    rows = (
        db.query(RoleCapability.capability_key)
        .filter_by(tenant_id=tenant_id, role=role, allowed=True)
        .all()
    )
    capabilities = {r[0] for r in rows}
    _rset(_cache_key(tenant_id, role), list(capabilities), _CACHE_TTL)
    return capabilities


def has_capability(db: Session, user: User, key: str) -> bool:
    return key in get_capabilities(db, user)


def own_scope(db: Session, user: User, key: str) -> Optional[str]:
    """Record scope for a list: None = everyone's; otherwise the user id it is limited to (the role lacks `key`, one of
    leads.scope.all / conversations.scope.all / calls.scope.all / reports.scope.all)."""
    return None if has_capability(db, user, key) else user.id


def require_capability(*keys: str):
    """FastAPI dependency: 403s unless the current user's role has at least
    one of the given capabilities. Mirrors require_roles()'s shape in
    deps.py so it can be dropped into any endpoint the same way."""
    def _check(
        current_user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> User:
        granted = get_capabilities(db, current_user)
        if not any(k in granted for k in keys):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
        return current_user
    return _check
