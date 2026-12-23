"""HAIP's calendar -> the workspace's own Google Calendar, so the client and their team see bookings there (owner, 22 Dec 2026).

One owner or manager signs in with Google; HAIP makes its OWN calendar "<business> bookings" in that account (scope
calendar.app.created: it cannot see or touch their other events), and they share it with the team inside Google. Integration
kind `google_booking_calendar` (refresh token Fernet-encrypted). Redirect URI to register in Google Cloud:
  {API_BASE_URL}/api/v1/calendar/google/oauth-callback
ONE-WAY, HAIP -> Google: each run compares what HAIP holds now with what it last wrote (config["events"]), so an edit, a
cancellation or a removed block carries over. Changes made inside Google are not read back.
An event says the unit, the guest's name, dates, times and guest count. Never a phone number, an amount or a note.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, date, datetime, timedelta

import httpx
import structlog
from sqlalchemy.orm import Session

from app.adapters import google_business as gbp
from app.adapters import google_calendar as gcal
from app.adapters.instagram.publishing import PublishError
from app.core.audit import append_audit
from app.core.config import settings
from app.core.tenant_tz import get_tz
from app.models.guest import Guest
from app.models.integration import Integration
from app.models.property import BlockedDate, Property, Stay
from app.models.stay_finance import StayPayment
from app.models.tenant import Tenant
from app.services import calendar_holds, guest_names
from app.services import marketing_channel_connections as conns
from app.services import personal_google_calendar as google_login
from app.services.marketing_content_service import MarketingError

log = structlog.get_logger()

KIND = "google_booking_calendar"
STATE = "bgcal"
PAST_DAYS = 30
AHEAD_DAYS = 550
MAX_WRITES = 300  # per run; the rest goes next run
_BLOCK_WORDS = {
    "maintenance": "Maintenance",
    "owner_use": "Owner use",
    "held": "Held for someone",
    "personal": "Owner use",
}


def callback_url() -> str:
    return f"{(settings.API_BASE_URL or '').rstrip('/')}/api/v1/calendar/google/oauth-callback"


def connection(db: Session, tenant_id: str) -> Integration | None:
    return conns.connection(db, tenant_id, KIND)


def status(db: Session, tenant_id: str) -> dict:
    integ = connection(db, tenant_id)
    cfg = (integ.config or {}) if integ else {}
    return {
        "available": conns.status_available_google(),
        "connected": integ is not None,
        "calendar_name": cfg.get("calendar_name"),
        "events": len(cfg.get("events") or {}),
        "synced_at": cfg.get("synced_at"),
        "error": cfg.get("error"),
    }


def start(tenant_id: str, user_id: str) -> str:
    if not conns.status_available_google():
        raise MarketingError(503, "google_not_configured", "Google sign-in is not set up on this HAIP server yet.")
    return gbp.authorize_url(
        settings.GOOGLE_BUSINESS_CLIENT_ID,
        callback_url(),
        conns._state(STATE, tenant_id, user_id),
        scope=gcal.APP_CALENDAR_SCOPE,
    )


def finish(db: Session, code: str, state: str, *, http: httpx.Client | None = None) -> str:
    ctx = conns._take(STATE, state)
    try:
        tok = gbp.exchange_code(
            settings.GOOGLE_BUSINESS_CLIENT_ID,
            settings.GOOGLE_BUSINESS_CLIENT_SECRET,
            code,
            callback_url(),
            client=http,
        )
    except PublishError as exc:
        log.warning("booking_calendar_oauth_failed", tenant_id=ctx["tenant_id"], status=exc.status)
        raise MarketingError(502, "google_login_failed", "Google did not accept the login.") from exc
    if not tok.get("refresh_token"):
        raise MarketingError(
            422,
            "no_refresh_token",
            "Google did not allow offline access. Remove HAIP from your Google "
            "account's connected apps and connect again.",
        )
    integ = db.query(Integration).filter_by(tenant_id=ctx["tenant_id"], kind=KIND).first() or Integration(
        tenant_id=ctx["tenant_id"], kind=KIND
    )
    integ.status = "active"
    integ.config = {}  # maybe a different Google account: start a new calendar
    conns._store_google(integ, tok, None)
    db.add(integ)
    db.flush()
    append_audit(
        db,
        tenant_id=ctx["tenant_id"],
        action="calendar.google_connected",
        actor_user_id=ctx["user_id"],
        target_type="integration",
        target_id=integ.id,
        payload={},
    )
    return ctx["tenant_id"]


def disconnect(db: Session, tenant_id: str, actor_id: str) -> dict:
    """Stop syncing. The calendar already in Google stays there (the person can delete it in Google)."""
    integ = connection(db, tenant_id)
    if integ is None:
        return {"disconnected": False}
    integ.status = "disconnected"
    integ.credentials_kms_blob = None
    integ.config = {}
    append_audit(
        db,
        tenant_id=tenant_id,
        action="calendar.google_disconnected",
        actor_user_id=actor_id,
        target_type="integration",
        target_id=integ.id,
        payload={},
    )
    return {"disconnected": True}


def _event_id(kind: str, key: str) -> str:
    # Google ids: base32hex (a-v, 0-9). Fixed per booking/block, so a repeat insert is a clash, never a second event.
    return kind + hashlib.sha256(key.encode()).hexdigest()[:40]


def _when(start: date, end: date, start_time: str | None, end_time: str | None, tz: str) -> dict:
    if start_time and end_time:
        a = f"{start.isoformat()}T{start_time}:00"
        b = f"{end.isoformat()}T{end_time}:00"
        if b > a:
            return {"start": {"dateTime": a, "timeZone": tz}, "end": {"dateTime": b, "timeZone": tz}}
    return {"start": {"date": start.isoformat()}, "end": {"date": max(end, start + timedelta(days=1)).isoformat()}}


def wanted(db: Session, tenant: Tenant, today: date) -> dict[str, dict]:
    """{event id: Google event body} for everything the Google calendar should show now."""
    tz = str(get_tz(tenant))
    first, last = today - timedelta(days=PAST_DAYS), today + timedelta(days=AHEAD_DAYS)
    units = dict(db.query(Property.id, Property.name).filter(Property.tenant_id == tenant.id).all())
    stays = (
        db.query(
            Stay.id,
            Stay.property_id,
            Stay.check_in,
            Stay.check_out,
            Stay.check_in_time,
            Stay.check_out_time,
            Stay.adults,
            Stay.children,
            Stay.status,
            Stay.hold_until,
            Guest.name,
        )
        .outerjoin(Guest, Guest.id == Stay.guest_id)
        .filter(Stay.tenant_id == tenant.id, Stay.status != "cancelled", Stay.check_out >= first, Stay.check_in <= last)
        .all()
    )
    held = [s.id for s in stays if s.hold_until is not None and s.status == "confirmed"]
    paid = (
        {
            i
            for (i,) in db.query(StayPayment.stay_id).filter(
                StayPayment.tenant_id == tenant.id, StayPayment.stay_id.in_(held)
            )
        }
        if held
        else set()
    )

    out: dict[str, dict] = {}
    for s in stays:
        unit = units.get(s.property_id, "Booking")
        guests = (s.adults or 0) + (s.children or 0)
        hold = "Hold: " if s.id in held and s.id not in paid else ""
        body = {
            "summary": f"{hold}{unit} · {guest_names.real_name(s.name) or 'Guest'}",
            "description": "\n".join(
                x
                for x in (
                    f"{guests} guest{'s' if guests != 1 else ''}" if guests else "",
                    "Not paid yet" if hold else "",
                    "From HAIP",
                )
                if x
            ),
            **_when(s.check_in, s.check_out, s.check_in_time, s.check_out_time, tz),
        }
        out[_event_id("a", s.id)] = body

    taken = [(s.property_id, s.check_in.isoformat(), s.check_out.isoformat()) for s in stays]
    blocks = (
        db.query(BlockedDate)
        .filter(
            BlockedDate.tenant_id == tenant.id,
            BlockedDate.is_active == True,  # noqa: E712
            BlockedDate.blocked_to > first.isoformat(),
            BlockedDate.blocked_from <= last.isoformat(),
        )
        .all()
    )
    imported = calendar_holds.event_info(db, tenant.id, blocks, False)
    for b in blocks:
        if any(p == b.property_id and a <= b.blocked_from and z >= b.blocked_to for p, a, z in taken):
            continue  # the booking itself already says it
        info = imported.get(b.id)
        unit = units.get(b.property_id, "Blocked")
        if info and info.get("needs_vehicle"):
            key, unit = info["event_key"], "Unit not chosen"
        else:
            key = b.id
        # An imported event's own title can carry a phone number or an amount, so only its calendar's name is copied.
        what = (
            f"Booked ({info['feed_name']})" if info and info.get("feed_name") else _BLOCK_WORDS.get(b.reason, "Blocked")
        )
        body = {
            "summary": f"{unit} · {what}",
            "description": "From HAIP",
            **_when(date.fromisoformat(b.blocked_from), date.fromisoformat(b.blocked_to), None, None, tz),
        }
        out[_event_id("b", key)] = body
    return out


def _digest(body: dict) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16]


def _problem(exc: Exception) -> str:
    if isinstance(exc, PublishError) and exc.status in (400, 401, 403):
        return "Google refused. Disconnect and connect again."
    return "Google could not be reached. HAIP will try again."


def sync(db: Session, tenant: Tenant, *, http: httpx.Client | None = None) -> dict:
    """Make the Google calendar match HAIP. Commits. Safe to run again at any time."""
    if connection(db, tenant.id) is None:
        return {"connected": False}
    written = removed = 0
    error = None
    try:
        api = google_login.client(db, tenant.id, http=http, kind=KIND)
        db.commit()  # keep the refreshed token and let go of the row lock before talking to Google
    except PublishError as exc:
        db.rollback()
        api, error = None, _problem(exc)
    integ = connection(db, tenant.id)
    cfg = dict(integ.config or {})
    events = dict(cfg.get("events") or {})
    if api is not None:
        try:
            if not cfg.get("calendar_id"):
                brand = ((tenant.brand_config or {}).get("brand_name") or tenant.name or "HAIP").strip()
                cfg["calendar_name"] = f"{brand} bookings"
                cfg["calendar_id"] = api.create_calendar(cfg["calendar_name"], str(get_tz(tenant)))
                events = {}
            cal = cfg["calendar_id"]
            today = datetime.now(get_tz(tenant)).date()
            now_wanted = wanted(db, tenant, today)
            for event_id, body in now_wanted.items():
                digest = _digest(body)
                if events.get(event_id) == digest or written >= MAX_WRITES:
                    continue
                api.put_event(cal, event_id, body)
                events[event_id] = digest
                written += 1
            # Older than PAST_DAYS goes too: a guest's name must not outlive HAIP's copy (DPDP erasure, cancellation).
            for event_id in [e for e in events if e not in now_wanted][: max(0, MAX_WRITES - written)]:
                api.delete_event(cal, event_id)
                del events[event_id]
                removed += 1
        except PublishError as exc:
            log.warning("booking_calendar_sync_failed", tenant_id=tenant.id, status=exc.status)
            error = _problem(exc)
            if exc.status == 404:  # the calendar was deleted in Google: make a new one next run
                cfg.pop("calendar_id", None)
                events = {}
    cfg.update(events=events, error=error, synced_at=datetime.now(UTC).isoformat())
    integ.config = cfg
    db.commit()
    return {"connected": True, "written": written, "removed": removed, "error": error}
