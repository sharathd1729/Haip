"""The workspace's guest app settings, ``tenants.brand_config.guest_app`` (schemas/guest_app.GuestAppConfig).

Changed only through the /ops/guest-app endpoints (ops.manage, audited ``guest_app.settings_changed``); PATCH /tenants/me
refuses the key. Off until the owner switches it on, so no guest gets a link or a message before that.
"""

from __future__ import annotations

import hashlib
import json

import structlog
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.tenant import Tenant
from app.schemas.guest_app import EMERGENCY, GuestAppConfig, Guide, RequestType

log = structlog.get_logger()

KEY = "guest_app"


def _t(key: str, label: str, icon: str, duty: str, severity: str, accept: int, fix: int) -> RequestType:
    return RequestType(
        key=key, label=label, icon=icon, duty=duty, severity=severity, accept_minutes=accept, fix_minutes=fix
    )


_COMMON = [
    _t("booking", "Change my booking", "calendar", "front_desk", "normal", 15, 120),
    _t("lost", "Lost something", "bag", "front_desk", "normal", 30, 1440),
    _t("complaint", "Complaint or praise", "star", "ops_manager", "high", 5, 60),
    _t("other", "Something else", "message", "front_desk", "high", 10, 60),
]
_TRIP = [
    _t("broken", "Something is broken", "wrench", "maintenance", "high", 5, 30),
    _t("cleaning", "Cleaning and linen", "bath", "housekeeping", "high", 10, 45),
    _t("food", "Food and supplies", "utensils", "fnb", "high", 10, 45),
    _t("water_power", "Water, gas, power", "fuel", "maintenance", "high", 5, 30),
    _t("route", "Change the route", "route", "driver", "high", 10, 30),
]
_STAY = [
    _t("broken", "Something is broken", "wrench", "maintenance", "high", 5, 30),
    _t("cleaning", "Cleaning and linen", "bath", "housekeeping", "high", 10, 45),
    _t("food", "Food and drinks", "utensils", "fnb", "high", 10, 45),
    _t("wifi", "Wi-Fi and TV", "wifi", "maintenance", "high", 10, 45),
    _t("transport", "Car and transport", "car", "front_desk", "high", 15, 60),
]
# Always there, never edited away: the safety path alerts the manager on duty and every owner at the same moment.
EMERGENCY_TYPE = _t(EMERGENCY, "Emergency", "siren", "ops_manager", "critical", 2, 60)
QUICK_REPLIES = ["I am 10 minutes away", "Can you send a photo?", "Is it better now?"]


def default_types(business_type: str | None) -> list[RequestType]:
    from app.services import ops_pack_catalog as packs

    pack = packs.pack_for_business_type(business_type)
    trip = pack is not None and packs.get(pack)["file_word"] == "trip"
    return [t.model_copy() for t in (_TRIP if trip else _STAY) + _COMMON]


def get(tenant: Tenant | None) -> GuestAppConfig:
    raw = ((getattr(tenant, "brand_config", None) or {}) if tenant else {}).get(KEY)
    try:
        cfg = GuestAppConfig.model_validate(raw) if isinstance(raw, dict) else GuestAppConfig()
    except ValidationError as exc:
        log.error("guest_app_settings_unreadable", tenant_id=getattr(tenant, "id", None), errors=exc.error_count())
        cfg = GuestAppConfig()  # off: a broken setting must not send anything to a guest
    if not cfg.request_types:
        cfg.request_types = default_types(tenant.business_type if tenant else None)
    if not cfg.quick_replies:
        cfg.quick_replies = list(QUICK_REPLIES)
    return cfg


def for_tenant(db: Session, tenant_id: str) -> GuestAppConfig:
    return get(db.get(Tenant, tenant_id))


def request_type(cfg: GuestAppConfig, key: str | None) -> RequestType | None:
    if key == EMERGENCY:
        return EMERGENCY_TYPE
    return next((t for t in cfg.request_types if t.key == key), None)


def guide_for(cfg: GuestAppConfig, property_id: str | None) -> Guide:
    return cfg.guides.get(property_id or "") or cfg.guides.get("default") or Guide()


def indemnity_sha(cfg: GuestAppConfig) -> str:
    """Of the exact words: a guest signs what they saw, and a later edit never changes an old signature."""
    words = [cfg.indemnity_title, [c.model_dump() for c in cfg.indemnity]]
    return hashlib.sha256(json.dumps(words, sort_keys=True).encode()).hexdigest()


def update(db: Session, tenant: Tenant, actor_id: str, new: GuestAppConfig) -> list[str]:
    """Save; returns the changed keys. The Wi-Fi password and the indemnity's words stay out of the audit row."""
    before, after = get(tenant).model_dump(), new.model_dump()
    changed = sorted(k for k in after if before.get(k) != after[k])
    if changed:
        brand = dict(tenant.brand_config or {})
        brand[KEY] = after
        tenant.brand_config = brand
        append_audit(
            db,
            tenant_id=tenant.id,
            actor_user_id=actor_id,
            action="guest_app.settings_changed",
            target_type="tenant",
            target_id=tenant.id,
            payload={
                "changed": changed,
                **{k: {"from": before[k], "to": after[k]} for k in ("enabled", "features", "scan_ids") if k in changed},
            },
        )
        db.flush()
    return changed
