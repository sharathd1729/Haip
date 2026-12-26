"""Sign-in without a password for the guest app and the staff phone pages: phone number -> a 6-digit WhatsApp code -> the
person's own private link(s). The link in the booking message opens the app directly; this is for a new phone or a lost chat.

  * start() only queues ``guest_app.send_code`` and always answers the same, so nobody can test whose number is a guest's.
  * The code lives in Redis as a hash (10 minutes, 5 tries, one use); it is never logged, stored in the inbox or returned.
  * It goes as Meta's AUTHENTICATION template CODE_TEMPLATE once approved, else as plain text while the person's 24-hour
    window is open. Backup that needs no template: the person writes "My trip" (guest) or "My jobs" (staff) on WhatsApp
    and HAIP replies with their link (on_guest_message / on_staff_message): the number itself is the proof.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
from datetime import UTC, datetime, timedelta

import structlog
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core import cache
from app.core.config import settings
from app.models.guest import Guest
from app.models.ops import StaffProfile
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.services import guest_app_config, phone_identity

log = structlog.get_logger()

CODE_TEMPLATE = "haip_sign_in_code_v1"
TTL = 600
MAX_TRIES = 5
MAX_SENDS, SEND_WINDOW = 3, 900
OPEN_AFTER_DAYS = 7  # a stay stays in the app this long after check-out (invoice, rating, lost items)
_GUEST_ASKS = re.compile(r"^\W*(open )?my (trip|stay|booking|room)\W*$", re.IGNORECASE)
_STAFF_ASKS = re.compile(r"^\W*(open )?my jobs?\W*$", re.IGNORECASE)


def tenant_by_slug(db: Session, slug: str) -> Tenant:
    t = db.query(Tenant).filter_by(slug=(slug or "").strip().lower(), is_active=True).first() if slug else None
    if t is None:
        raise HTTPException(status_code=404, detail="We could not find this page.")
    return t


def _key(tenant_id: str, kind: str, phone: str, what: str) -> str:
    who = hmac.new(settings.SECRET_KEY.encode(), f"{tenant_id}:{kind}:{phone}".encode(), hashlib.sha256).hexdigest()
    return f"haip:signin:{what}:{who}"


def _code_hash(tenant_id: str, phone: str, code: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), f"{tenant_id}:{phone}:{code}".encode(), hashlib.sha256).hexdigest()


def _redis():
    r = cache._client()
    if r is None:
        raise HTTPException(status_code=503, detail="Sign-in is not available right now. Please try again in a minute.")
    return r


def _phone(raw: str) -> str:
    phone = phone_identity.normalize(raw)
    if not phone:
        raise HTTPException(status_code=422, detail="Check the phone number. Write it with its country code.")
    return phone


def start(tenant: Tenant, kind: str, raw_phone: str) -> dict:
    phone, r = _phone(raw_phone), _redis()
    key = _key(tenant.id, kind, phone, "sends")
    sends = r.incr(key)
    if sends == 1:
        r.expire(key, SEND_WINDOW)
    if sends > MAX_SENDS:
        raise HTTPException(status_code=429, detail="Too many codes. Please wait 15 minutes or message us on WhatsApp.")
    from app.workers.tasks.guest_app import send_code

    send_code.delay(tenant.id, kind, phone)
    return {"sent": True, "ending": phone[-4:], "minutes": TTL // 60}


def person_for(db: Session, tenant_id: str, kind: str, phone: str) -> Guest | StaffProfile | None:
    if kind == "staff":
        from app.services.staff_service import find_active_staff_by_phone

        return find_active_staff_by_phone(db, tenant_id, phone)
    from app.services.identity_service import find_person_by_phone

    gid = find_person_by_phone(db, tenant_id, phone)
    guest = db.query(Guest).filter_by(id=gid, tenant_id=tenant_id).first() if gid else None
    return guest if guest is not None and stays_for(db, tenant_id, guest.id) else None


def deliver_code(db: Session, tenant_id: str, kind: str, phone: str) -> str:
    """Celery ``guest_app.send_code``. Returns what happened (for the log): sent | unknown | not_connected | no_way."""
    from app.services import lead_alert_sender as wa
    from app.services.booking_agenda_service import whatsapp_state

    person = person_for(db, tenant_id, kind, phone)
    if person is None:
        return "unknown"
    number_id, token = wa.wa_credentials(db, tenant_id)
    if not number_id or not token:
        return "not_connected"
    language = wa.template_approved(db, tenant_id, CODE_TEMPLATE)
    if language is None:
        if kind == "staff":
            last = person.last_inbound_at
            last = last.replace(tzinfo=UTC) if last and last.tzinfo is None else last
            window = bool(last and datetime.now(UTC) - last < timedelta(hours=24))
        else:
            window = whatsapp_state(db, tenant_id, person.id)["window_open"]
        if not window:
            return "no_way"
    code = f"{secrets.randbelow(10**6):06d}"
    r = _redis()
    r.set(
        _key(tenant_id, kind, phone, "code"),
        json.dumps({"h": _code_hash(tenant_id, phone, code), "id": person.id}),
        ex=TTL,
    )
    r.delete(_key(tenant_id, kind, phone, "tries"))
    adapter = wa._adapter(number_id, token)
    if language:
        parts = [
            {"type": "body", "parameters": [{"type": "text", "text": code}]},
            {"type": "button", "sub_type": "url", "index": "0", "parameters": [{"type": "text", "text": code}]},
        ]
        wa._run(adapter.send_template(to=phone, template_name=CODE_TEMPLATE, language_code=language, components=parts))
    else:
        wa._run(
            adapter.send_text(
                to=phone, body=f"{code} is your sign-in code. It works for 10 minutes. Don't share it with anyone."
            )
        )
    return "sent"


def verify(db: Session, tenant: Tenant, kind: str, raw_phone: str, code: str) -> Guest | StaffProfile:
    phone, r = _phone(raw_phone), _redis()
    wrong = HTTPException(status_code=401, detail="That code is not right, or it is too old. Ask for a new one.")
    tries_key = _key(tenant.id, kind, phone, "tries")
    tries = r.incr(tries_key)
    if tries == 1:
        r.expire(tries_key, TTL)
    code_key = _key(tenant.id, kind, phone, "code")
    raw = r.get(code_key)
    if tries > MAX_TRIES or not raw:
        r.delete(code_key)
        raise wrong
    saved = json.loads(raw)
    if not hmac.compare_digest(saved["h"], _code_hash(tenant.id, phone, re.sub(r"\D", "", code or ""))):
        raise wrong
    if not r.delete(code_key):  # used in the same moment on another phone
        raise wrong
    person = person_for(db, tenant.id, kind, phone)
    if person is None or person.id != saved["id"]:
        raise wrong
    return person


# ── The guest's bookings ────────────────────────────────────────────────────


def stays_for(db: Session, tenant_id: str, guest_id: str) -> list[Stay]:
    from app.services.booking_agenda_service import tenant_today

    return (
        db.query(Stay)
        .filter(
            Stay.tenant_id == tenant_id,
            Stay.guest_id == guest_id,
            Stay.status != "cancelled",
            Stay.check_out >= tenant_today(db, tenant_id) - timedelta(days=OPEN_AFTER_DAYS),
        )
        .order_by(Stay.check_in)
        .limit(10)
        .all()
    )


def guest_app_url() -> str:
    """The guest app's own address (Jolliday). Staff links stay on FRONTEND_URL."""
    return (settings.GUEST_APP_URL or settings.FRONTEND_URL).rstrip("/")


def sign_in_url(tenant: Tenant) -> str:
    return f"{guest_app_url()}/{tenant.slug}" if settings.GUEST_APP_URL else f"{guest_app_url()}/r/app/in/{tenant.slug}"


def app_url(tenant: Tenant, token: str) -> str:
    return f"{guest_app_url()}/r/app/{token}"


def link_for(db: Session, stay: Stay) -> str:
    """The stay's private guest app link. Flushes; the caller commits."""
    from app.services import guest_addons

    return app_url(db.get(Tenant, stay.tenant_id), guest_addons.token_for(guest_addons.ensure_link(db, stay)))


def trips(db: Session, tenant: Tenant, guest: Guest) -> list[dict]:
    from app.services import guest_addons, guest_app

    out = []
    for s in stays_for(db, tenant.id, guest.id):
        link = guest_addons.ensure_link(db, s)
        prop = db.get(Property, s.property_id)
        out.append(
            {
                "token": guest_addons.token_for(link),
                "key": device_key(link),
                "title": guest_app.title_for(db, s),
                "photo": guest_app.cover(guest_app_config.get(tenant), prop),
                "check_in": s.check_in.isoformat(),
                "check_out": s.check_out.isoformat(),
            }
        )
    db.commit()
    return out


def device_key(link) -> str:
    """Proof that this phone passed the code, for workspaces that ask for it on every new phone."""
    mac = hmac.new(settings.SECRET_KEY.encode(), f"guest-device:{link.id}:{link.nonce}".encode(), hashlib.sha256)
    return mac.hexdigest()[:40]


# ── "My trip" / "My jobs" on WhatsApp ───────────────────────────────────────


def on_guest_message(db: Session, tenant: Tenant, guest: Guest, body: str, message_id: str) -> bool:
    """True = answered with the private link (the AI stays out). Never on a number with no open booking."""
    if not _GUEST_ASKS.match(body or "") or not guest_app_config.get(tenant).enabled:
        return False
    stays = stays_for(db, tenant.id, guest.id)
    if not stays:
        return False
    from app.services import guest_app
    from app.services.guest_names import best_first_name
    from app.services.wa_booking_messages import Target, send_guest_text

    lines = [f"{guest_app.title_for(db, s)}, {guest_app.dates(s)}:\n{link_for(db, s)}" for s in stays[:3]]
    db.commit()
    text = (
        f"Hello {best_first_name(db, tenant.id, guest)}. Here is your private link. Please don't share it.\n\n"
        + "\n\n".join(lines)
    )
    out = send_guest_text(
        db,
        tenant.id,
        guest,
        text,
        target=Target("guest", guest.id, "gapp:", {"source": "guest_app"}, "guest_app"),
        event=f"link:{message_id}"[:60],
        sender_kind="system",
        autonomous=True,
    )
    return out["status"] in ("queued", "duplicate")


def on_staff_message(db: Session, tenant: Tenant, staff: StaffProfile, body: str) -> bool:
    if not _STAFF_ASKS.match(body or ""):
        return False
    from app.services import lead_alert_sender, staff_app

    url = staff_app.url_for(db, staff)
    db.commit()
    lead_alert_sender.send_text(db, tenant.id, staff.phone_e164, f"Your jobs page. Please don't share it:\n{url}")
    return True
