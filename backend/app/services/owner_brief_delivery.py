"""Who gets the owner brief, when, and how (spec 3.6, Dec 2026). Settings live in ``users.notification_prefs``:

  morning_brief_email     the master switch (kept from Oct 2026; default on)
  owner_brief_morning     8 AM morning brief (default on)
  owner_brief_evening     7 PM evening check (default on)
  owner_brief_channel     "email" (default) | "whatsapp" | "both"
  owner_brief_wa_opt_in_at  when the person chose WhatsApp (their consent to messages on their own phone)
  owner_brief_wa_last     the last WhatsApp attempt: {at, status, reason}

WhatsApp goes from the workspace's own number with the UTILITY template ``haip_owner_brief_v1``: a business-started message
outside the 24-hour window needs an approved template, and HAIP does not track a staff member's window, so the brief always
uses the template. Until Meta approves it the state is ``template_needed``: the person sees it in Settings, the attempt is
recorded with that reason, and the email still goes when it is on. Nothing fails silently.
"""

from __future__ import annotations

from datetime import UTC, datetime

import structlog
from sqlalchemy.orm import Session

from app.models.user import User

log = structlog.get_logger()

MASTER = "morning_brief_email"
KIND_KEY = {"morning": "owner_brief_morning", "evening": "owner_brief_evening"}
CHANNEL = "owner_brief_channel"
CHANNELS = ("email", "whatsapp", "both")
OPT_IN = "owner_brief_wa_opt_in_at"
LAST = "owner_brief_wa_last"
CAPABILITY = "reports.business"  # who gets the daily brief: owners and managers by default


def eligible(db: Session, user: User) -> bool:
    from app.services.authz_service import get_capabilities

    return CAPABILITY in get_capabilities(db, user)


def _prefs(user: User) -> dict:
    return user.notification_prefs or {}


def channel(user: User) -> str:
    c = _prefs(user).get(CHANNEL)
    return c if c in CHANNELS else "email"


def wants(user: User, kind: str) -> bool:
    p = _prefs(user)
    return p.get(MASTER, True) is not False and p.get(KIND_KEY.get(kind, ""), True) is not False


def by_email(user: User) -> bool:
    return bool(user.email) and channel(user) in ("email", "both")


def by_whatsapp(user: User) -> bool:
    return channel(user) in ("whatsapp", "both")


def whatsapp_state(db: Session, user: User) -> tuple[str, str | None]:
    """("ready", None) or (state, the reason in plain words)."""
    from app.services import lead_alert_sender as las
    from app.services.wa_lead_pack import OWNER_BRIEF

    if not user.phone:
        return "phone_needed", "Add your phone number to your profile first."
    phone_number_id, token = las.wa_credentials(db, user.tenant_id)
    if not phone_number_id or not token:
        return "not_connected", "WhatsApp isn't connected for this workspace."
    if las.template_approved(db, user.tenant_id, OWNER_BRIEF) is None:
        return "template_needed", (
            f"The message template {OWNER_BRIEF} needs Meta's approval before the brief can go on WhatsApp. "
            "Until then it goes by email."
        )
    return "ready", None


def _template_status(db: Session, tenant_id: str) -> str | None:
    """ "approved" / "pending" / "draft" / "rejected" ... of the brief's template, or None when it was never added."""
    from app.services.wa_lead_pack import OWNER_BRIEF, _model

    WATemplate, _, _ = _model()
    rank = {"approved": 5, "pending": 4, "draft": 3, "submission_failed": 2, "rejected": 1}
    states = [
        getattr(s, "value", s)
        for (s,) in db.query(WATemplate.status)
        .filter(WATemplate.tenant_id == tenant_id, WATemplate.name == OWNER_BRIEF)
        .all()
    ]
    return max(states, key=lambda s: rank.get(s, 0)) if states else None


def view(db: Session, user: User) -> dict:
    from app.services.authz_service import has_capability
    from app.services.wa_lead_pack import OWNER_BRIEF

    state, reason = whatsapp_state(db, user)
    p = _prefs(user)
    return {
        "eligible": eligible(db, user),
        "enabled": p.get(MASTER, True) is not False,
        "morning": p.get(KIND_KEY["morning"], True) is not False,
        "evening": p.get(KIND_KEY["evening"], True) is not False,
        "channel": channel(user),
        "has_email": bool(user.email),
        "whatsapp": {
            "state": state,
            "reason": reason,
            "template": OWNER_BRIEF,
            "template_status": _template_status(db, user.tenant_id),
            "last": p.get(LAST),
        },
        "can_add_template": has_capability(db, user, "settings.manage"),
    }


def update(db: Session, user: User, changes: dict) -> dict:
    """Apply the given fields, audit what changed, commit. Raises ValueError on a bad value."""
    from app.core.audit import append_audit

    p = dict(_prefs(user))
    before = {k: p.get(k) for k in (MASTER, *KIND_KEY.values(), CHANNEL)}
    if "enabled" in changes:
        p[MASTER] = bool(changes["enabled"])
    for kind, key in KIND_KEY.items():
        if kind in changes:
            p[key] = bool(changes[kind])
    if "channel" in changes:
        c = changes["channel"]
        if c not in CHANNELS:
            raise ValueError("channel must be email, whatsapp or both")
        if c in ("whatsapp", "both") and not user.phone:
            raise ValueError("Add your phone number to your profile first.")
        if c in ("email", "both") and not user.email:
            raise ValueError("Your account has no email address.")
        p[CHANNEL] = c
        if c != "email" and not p.get(OPT_IN):
            p[OPT_IN] = datetime.now(UTC).isoformat()
        if c == "email":
            p.pop(OPT_IN, None)
    after = {k: p.get(k) for k in before}
    user.notification_prefs = p  # a new dict, so SQLAlchemy sees the change
    if after != before:
        append_audit(
            db,
            tenant_id=user.tenant_id,
            actor_user_id=user.id,
            action="notifications.owner_brief_changed",
            target_type="user",
            target_id=user.id,
            payload={"before": before, "after": after},
        )
    db.commit()
    return view(db, user)


def _record(db: Session, user: User, status: str, reason: str | None) -> None:
    user.notification_prefs = {
        **_prefs(user),
        LAST: {"at": datetime.now(UTC).isoformat(), "status": status, "reason": reason},
    }
    db.flush()


def send_whatsapp(db: Session, user: User, brief: dict, brand: str) -> str:
    """Send the brief to this person's own WhatsApp. Returns "sent", or the state that stopped it (recorded on the person)."""
    from app.services import lead_alert_sender as las
    from app.services.wa_lead_pack import OWNER_BRIEF

    state, reason = whatsapp_state(db, user)
    if state != "ready":
        _record(db, user, state, reason)
        log.warning("owner_brief_whatsapp_not_sent", tenant_id=user.tenant_id, user_id=user.id, state=state)
        return state
    language = las.template_approved(db, user.tenant_id, OWNER_BRIEF) or "en"
    phone_number_id, token = las.wa_credentials(db, user.tenant_id)
    label = "morning brief" if brief["kind"] == "morning" else "evening check"
    body = " ".join(f"{ln['label']}: {ln['text']}." for ln in brief.get("lines") or []) or " ".join(
        brief.get("sentences") or []
    )
    components = [
        {
            "type": "body",
            "parameters": [
                {"type": "text", "text": las.clean(v, 900 if i == 3 else 120)}
                for i, v in enumerate((label, brand, brief["day_label"], body))
            ],
        }
    ]
    try:
        las._run(
            las._adapter(phone_number_id, token).send_template(
                to=user.phone, template_name=OWNER_BRIEF, language_code=language, components=components
            )
        )
    except Exception as exc:  # noqa: BLE001 -- the reason is kept on the person and shown in Settings
        reason = las.meta_error(exc)[1]
        _record(db, user, "failed", reason)
        log.error("owner_brief_whatsapp_failed", tenant_id=user.tenant_id, user_id=user.id, reason=reason)
        return "failed"
    _record(db, user, "sent", None)
    return "sent"
