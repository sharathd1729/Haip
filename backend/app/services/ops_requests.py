"""One guest request, end to end (guest app journeys B and E): asked -> someone accepts -> on the way -> fixed -> the guest
says yes or no. A request is an ``ops_items`` row with source ``guest_app``: the roster picks who is alerted, the escalation
engine moves it on (ops_escalation_service), "Is it fixed?" closes or reopens it (guest_ops_tickets). This module adds what
the guest and the team see and do: the chat, the ETA, who has it, and giving it to someone else.

Views: guest_view (guest app: first names and promises only), team_view (staff phone + Ops portal). Writers flush and return
alert ids; callers commit, then ops_escalation.queue_delivery. A message to the guest goes out after the commit (tell_guest).
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, date, datetime, timedelta

import structlog
from fastapi import HTTPException
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session, joinedload

from app.core.audit import append_audit
from app.models.guest import Guest
from app.models.ops import OpsEscalationEvent, OpsItem, OpsItemMessage, StaffProfile
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.guest_app import EMERGENCY, RequestIn
from app.services import escalation_policy, guest_app_config, guest_ops_tickets, media_storage, safety_watch
from app.services import ops_escalation_service as esc

log = structlog.get_logger()

SOURCE = "guest_app"
LIVE = guest_ops_tickets.LIVE
UPDATE_TEMPLATE = "haip_request_update_v1"
MAX_OPEN = 15  # per stay: a stuck finger or a bored child must not ring the team all night
RINGS = ("alerted", "escalated", "repeated")
STAGES = ("received", "accepted", "on_way", "check", "done")


def _iso(v: datetime | None) -> str | None:
    v = esc._aware(v)
    return v.isoformat() if v else None


def first(name: str | None) -> str | None:
    return (name or "").strip().split(" ")[0] or None


def photo_url(key: str | None) -> str | None:
    return media_storage.get_presigned_media_url(key) if key else None


# ── Who has it ──────────────────────────────────────────────────────────────


def person(db: Session, tenant_id: str, staff_id: str | None, user_id: str | None) -> dict | None:
    if staff_id:
        s = db.get(StaffProfile, staff_id)
        if s and s.tenant_id == tenant_id:
            return {"name": s.name, "first": first(s.name), "staff_id": s.id, "phone": s.phone_e164}
    if user_id:
        u = db.get(User, user_id)
        if u and u.tenant_id == tenant_id:
            return {"name": u.name or "The team", "first": first(u.name) or "The team", "staff_id": None, "phone": None}
    return None


def holder(db: Session, item: OpsItem) -> dict | None:
    return person(db, item.tenant_id, item.acknowledged_by_staff_id, item.acknowledged_by_user_id)


def ringing(db: Session, item: OpsItem) -> list[str]:
    """First names of the people being alerted right now (open requests only)."""
    if item.status != "open" or item.dispatched_step is None:
        return []
    row = (
        db.query(OpsEscalationEvent.detail)
        .filter(
            OpsEscalationEvent.item_id == item.id,
            OpsEscalationEvent.tenant_id == item.tenant_id,
            OpsEscalationEvent.event.in_(RINGS),
        )
        .order_by(OpsEscalationEvent.created_at.desc())
        .first()
    )
    return [first(n) for n in ((row[0] or {}).get("recipients") or [])] if row else []


def next_names(db: Session, item: OpsItem) -> list[str]:
    """First names of the people alerted next if nobody accepts this open request (empty = nobody is left to ask)."""
    from app.services import roster_service

    if item.status != "open" or item.dispatched_step is None:
        return []
    args = (db, item.tenant_id, item.duty, item.property_id)
    if (item.current_step or 0) + 1 >= roster_service.chain_length(*args, item.request_type):
        return []
    r = roster_service.recipients_for_step(
        *args, (item.current_step or 0) + 1, item.severity, None, request_type=item.request_type
    )
    return [first(p.name) for p in r.recipients]


def stage(item: OpsItem) -> str:
    if item.status in ("resolved", "cancelled"):
        return "done"
    if item.status == "confirming":
        return "check"
    if item.status == "acknowledged":
        return "on_way" if item.on_way_at else "accepted"
    return "received"


# ── The guest asks ──────────────────────────────────────────────────────────


def unit_name(db: Session, tenant_id: str, property_id: str | None) -> str:
    p = db.get(Property, property_id) if property_id else None
    return p.name if p and p.tenant_id == tenant_id and p.name else "Booking"


def open_request(
    db: Session, stay: Stay, body: RequestIn, photo_key: str | None = None, now: datetime | None = None
) -> tuple[OpsItem, list[str]]:
    """The same ``client_id`` twice is one request. Raises 409 for a cancelled booking or too many open requests."""
    ref = "gapp:" + hashlib.sha256(f"{stay.id}:{body.client_id}".encode()).hexdigest()[:40]
    same = db.query(OpsItem).filter_by(tenant_id=stay.tenant_id, source_ref=ref).first()
    if same is not None:
        return same, []
    tenant = db.get(Tenant, stay.tenant_id)
    cfg = guest_app_config.get(tenant)
    emergency = body.type == EMERGENCY
    kind = guest_app_config.request_type(cfg, body.type)
    if stay.status == "cancelled":
        raise HTTPException(status_code=409, detail="This booking was cancelled. Please call us.")
    # A safety word in an ordinary request is an emergency: it skips the switches and the open-requests limit.
    hit = None if emergency or safety_watch.good_news(body.text) else escalation_policy.find_safety(body.text)
    if hit:
        kind = kind or guest_app_config.request_type(cfg, EMERGENCY)
    elif kind is None or not kind.on or not (cfg.features.requests or emergency):
        raise HTTPException(status_code=409, detail="This is no longer offered here. Please go back and choose again.")
    if not body.text.strip() and not photo_key and not emergency:
        raise HTTPException(status_code=422, detail="Tell us what you need, or add a photo.")
    if hit:
        joined = safety_watch.open_item(db, stay.tenant_id, stay.guest_id, stay)
        if joined is not None:  # one safety item per stay: the new words join it
            n = _now(now)
            msg = add_message(db, joined, "guest", first(stay.guest.name if stay.guest else None) or "Guest", body.text, photo_key)
            return joined, safety_watch.join(db, joined, msg.id, body.text.strip(), True, n)
    if not emergency and not hit:
        live = db.query(OpsItem.id).filter(
            OpsItem.tenant_id == stay.tenant_id,
            OpsItem.stay_id == stay.id,
            OpsItem.source == SOURCE,
            OpsItem.status.in_(LIVE),
        )
        if live.count() >= MAX_OPEN:
            raise HTTPException(status_code=409, detail="You have many open requests. Please add to one of them.")
    where = {"lat": body.lat, "lng": body.lng, "at": datetime.now(UTC).isoformat()} if body.lat is not None else None
    text = body.text.strip() or ("The guest pressed Emergency" if emergency else "See the photo")
    item, sends = esc.create_item(
        db,
        stay.tenant_id,
        title=f"{unit_name(db, stay.tenant_id, stay.property_id)}: {kind.label}"[:200],
        summary=text[:500],
        kind="incident",
        category="safety"
        if hit
        else {"broken": "maintenance", "cleaning": "housekeeping", EMERGENCY: "safety"}.get(kind.key, "other"),
        severity="critical" if hit else kind.severity,
        duty="ops_manager" if hit else kind.duty,
        property_id=stay.property_id,
        stay_id=stay.id,
        guest_id=stay.guest_id,
        source=SOURCE,
        source_ref=ref,
        request_type=EMERGENCY if hit else kind.key,
        location=where,
        now=now,
    )
    if emergency:
        sends += esc.notify_owners_now(db, item, now)
    elif hit:
        sends += safety_watch._owners(db, item, _now(now), sends)
    add_message(db, item, "guest", first(stay.guest.name if stay.guest else None) or "Guest", text, photo_key)
    append_audit(
        db,
        tenant_id=stay.tenant_id,
        actor_user_id=None,
        action="ops.item.guest_ticket_opened",
        target_type="ops_item",
        target_id=item.id,
        payload={"actor": "guest", "source": SOURCE, "request_type": kind.key, "severity": item.severity},
    )
    return item, sends


def _now(now: datetime | None = None) -> datetime:
    return esc._aware(now) or datetime.now(UTC)


def add_manual_request(
    db: Session,
    tenant_id: str,
    *,
    actor_user_id: str | None,
    actor_name: str | None,
    stay_id: str | None = None,
    property_id: str | None = None,
    request_type: str,
    severity: str | None = None,
    text: str = "",
    photo_key: str | None = None,
    now: datetime | None = None,
) -> tuple[OpsItem, list[str]]:
    """Staff add a request for a caller: for a booking (the guest app shows it when it is on, else it stays with the
    team) or for a unit with no booking. A safety word makes it critical and rings the owners at once."""
    now = _now(now)
    if not stay_id and not property_id:
        raise HTTPException(status_code=422, detail="Choose a booking or a unit.")
    if not (text or "").strip() and not photo_key:
        raise HTTPException(status_code=422, detail="Tell us what the caller needs, or add a photo.")
    cfg = guest_app_config.for_tenant(db, tenant_id)
    kind = guest_app_config.request_type(cfg, request_type)
    if kind is None:
        raise HTTPException(status_code=422, detail="Choose one of the request types.")
    stay = None
    if stay_id:
        stay = db.query(Stay).filter_by(id=stay_id, tenant_id=tenant_id).first()
        if stay is None:
            raise HTTPException(status_code=404, detail="We could not find this booking.")
        property_id = stay.property_id
    elif db.query(Property.id).filter_by(id=property_id, tenant_id=tenant_id).first() is None:
        raise HTTPException(status_code=404, detail="We could not find this unit.")
    hit = None if safety_watch.good_news(text) else escalation_policy.find_safety(text)
    text = (text or "").strip()
    guest_name = first(stay.guest.name if stay and stay.guest else None) or "Guest"
    if hit and stay is not None and stay.guest_id:
        joined = safety_watch.open_item(db, tenant_id, stay.guest_id, stay)
        if joined is not None:
            msg = add_message(db, joined, "guest", guest_name, text, photo_key)
            return joined, safety_watch.join(db, joined, msg.id, text, True, now)
    item, sends = esc.create_item(
        db,
        tenant_id,
        title=f"{unit_name(db, tenant_id, property_id)}: {kind.label}"[:200],
        summary=text[:500] or "See the photo",
        kind="incident",
        category="safety"
        if hit
        else {"broken": "maintenance", "cleaning": "housekeeping", EMERGENCY: "safety"}.get(kind.key, "other"),
        severity="critical" if hit else (severity or kind.severity),
        duty="ops_manager" if hit else kind.duty,
        property_id=property_id,
        stay_id=stay.id if stay else None,
        guest_id=stay.guest_id if stay else None,
        source=SOURCE if stay is not None and cfg.enabled else "staff",
        created_by=actor_user_id,
        request_type=kind.key,
        ring_now=bool(hit),
        now=now,
    )
    if hit and stay is not None:
        sends += safety_watch._owners(db, item, now, sends)
    if stay is not None:
        add_message(db, item, "guest", guest_name, text, photo_key)
        add_message(db, item, "note", actor_name, f"Typed in by {actor_name or 'staff'}")
    else:
        add_message(db, item, "note", actor_name, text, photo_key)
    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        action="ops.item.manual_request",
        target_type="ops_item",
        target_id=item.id,
        payload={"source": item.source, "request_type": kind.key, "severity": item.severity, "booked": stay is not None},
    )
    return item, sends


def join_requests(
    db: Session, older: OpsItem, newer: OpsItem, *, actor_user_id: str | None, now: datetime | None = None
) -> OpsItem:
    """Two requests about the same thing become one: the newer one's chat moves to the older and the newer is hidden."""
    now = _now(now)
    if older.tenant_id != newer.tenant_id:
        raise HTTPException(status_code=404, detail="We could not find this request.")
    if older.id == newer.id:
        raise HTTPException(status_code=409, detail="A request cannot be joined to itself.")
    if newer.joined_into_id or older.joined_into_id:
        raise HTTPException(status_code=409, detail="This request is already joined to another one.")
    if older.status in ("resolved", "cancelled") or newer.status in ("resolved", "cancelled"):
        raise HTTPException(status_code=409, detail="Only open requests can be joined.")
    db.query(OpsItemMessage).filter_by(tenant_id=older.tenant_id, item_id=newer.id).update(
        {OpsItemMessage.item_id: older.id}, synchronize_session=False
    )
    newer.joined_into_id = older.id
    newer.status = "cancelled"
    newer.ack_due_at = None
    newer.resolution_note = f"Joined into {older.id}"
    esc._event(db, newer, "joined", now, user_id=actor_user_id, detail={"into": older.id})
    esc._event(db, older, "joined", now, user_id=actor_user_id, detail={"from": newer.id})
    append_audit(
        db,
        tenant_id=older.tenant_id,
        actor_user_id=actor_user_id,
        action="ops.item.joined",
        target_type="ops_item",
        target_id=older.id,
        payload={"from": newer.id},
    )
    db.flush()
    return older


def share_location(db: Session, item: OpsItem, lat: float, lng: float) -> None:
    item.location = {"lat": lat, "lng": lng, "at": datetime.now(UTC).isoformat()}
    esc._event(db, item, "location_shared", datetime.now(UTC))


# ── The chat ────────────────────────────────────────────────────────────────


def add_message(
    db: Session, item: OpsItem, side: str, author: str | None, body: str | None, photo_key: str | None = None
) -> OpsItemMessage:
    m = OpsItemMessage(
        tenant_id=item.tenant_id,
        item_id=item.id,
        side=side,
        author=(author or "")[:120] or None,
        body=(body or "").strip()[:1000] or None,
        photo_key=photo_key,
        created_at=datetime.now(UTC),
    )
    db.add(m)
    db.flush()
    return m


def messages(db: Session, item: OpsItem, for_guest: bool) -> list[dict]:
    q = db.query(OpsItemMessage).filter_by(tenant_id=item.tenant_id, item_id=item.id)
    if for_guest:
        q = q.filter(OpsItemMessage.side != "note")
    return [
        {
            "id": m.id,
            "side": m.side,
            "author": first(m.author) if for_guest else m.author,
            "body": m.body,
            "photo": photo_url(m.photo_key),
            "at": _iso(m.created_at),
        }
        for m in q.order_by(OpsItemMessage.created_at, OpsItemMessage.id).limit(300)
    ]


def guest_wrote(
    db: Session,
    item: OpsItem,
    body: str | None,
    photo_key: str | None,
    now: datetime | None = None,
    safety: bool = True,
) -> tuple[OpsItem, list[str]]:
    """The guest writes on a request. Returns (the request the message went to, alert ids to queue after the commit).
    A safety word makes a live request an emergency in place; on a closed request (which stays closed) it opens, or
    joins, the stay's safety item. Anything else on a closed request is 409."""
    now = _now(now)
    hit = None if not safety or not (body or "").strip() or safety_watch.good_news(body) else escalation_policy.find_safety(body)
    closed = item.status in ("resolved", "cancelled")
    if closed and not hit:
        raise HTTPException(status_code=409, detail="This request is closed. Please open a new one.")
    guest = db.get(Guest, item.guest_id) if item.guest_id else None
    author = guest.name if guest else "Guest"
    if closed:
        return _safety_from_closed(db, item, body, photo_key, author, now)
    m = add_message(db, item, "guest", author, body, photo_key)
    if hit and item.category == "safety":  # join() notes the message and alerts again (once in a few minutes)
        return item, safety_watch.join(db, item, m.id, body.strip(), True, now)
    esc._event(db, item, "guest_message", now, detail={"text": (body or "Sent a photo")[:500]})
    sends = _upgrade_to_safety(db, item, now) if hit else []
    return item, sends


def _upgrade_to_safety(db: Session, item: OpsItem, now: datetime) -> list[str]:
    """A live request turns into an emergency in place. What it was is kept in the event, so "Not an emergency" can
    restore it."""
    esc._event(
        db,
        item,
        "safety_upgraded",
        now,
        detail={
            "category": item.category,
            "severity": item.severity,
            "duty": item.duty,
            "request_type": item.request_type,
            "resolve_due_at": _iso(item.resolve_due_at),
            "status": item.status,
        },
    )
    was = item.status
    item.category, item.severity, item.duty, item.request_type = "safety", "critical", "ops_manager", EMERGENCY
    item.resolve_due_at = now + timedelta(minutes=esc.effective_settings(db, item.tenant_id)["sla"]["critical"][1])
    if was == "confirming":
        item.status = "open"
        item.resolved_at = item.resolve_breached_at = None
        item.escalation_exhausted = False
        item.repeat_count = 0
    db.flush()
    if item.status == "open":
        sends = esc.start_step(db, item, 0, now)
    else:  # somebody has it: they and the manager on duty hear it (an accepted request takes no ack-order alerts)
        sends = safety_watch._alert_holder(db, item, now)
    return sends + esc.notify_owners_now(db, item, now, skip=_reached(db, item, sends))


def _reached(db: Session, item: OpsItem, sends: list[str]) -> set:
    from app.models.ops import OpsAlertSend

    rows = db.query(OpsAlertSend.user_id).filter(OpsAlertSend.tenant_id == item.tenant_id, OpsAlertSend.id.in_(sends or ["-"]))
    return {u for (u,) in rows if u}


def _safety_from_closed(
    db: Session, closed: OpsItem, body: str | None, photo_key: str | None, author: str, now: datetime
) -> tuple[OpsItem, list[str]]:
    """Danger written on a request that is over: it stays closed; the stay's live safety item gets the message, or a new one."""
    stay = db.get(Stay, closed.stay_id) if closed.stay_id else None
    live = safety_watch.open_item(db, closed.tenant_id, closed.guest_id, stay) if closed.guest_id else None
    if live is not None:
        m = add_message(db, live, "guest", author, body, photo_key)
        return live, safety_watch.join(db, live, m.id, (body or "").strip(), True, now)
    item, sends = esc.create_item(
        db,
        closed.tenant_id,
        title=f"{unit_name(db, closed.tenant_id, closed.property_id)}: Emergency"[:200],
        summary=(body or "").strip()[:500] or None,
        kind="incident",
        category="safety",
        severity="critical",
        duty="ops_manager",
        property_id=closed.property_id,
        stay_id=closed.stay_id,
        guest_id=closed.guest_id,
        source=SOURCE,
        request_type=EMERGENCY,
        ring_now=True,
        now=now,
    )
    sends += safety_watch._owners(db, item, now, sends) if item.stay_id else esc.notify_owners_now(db, item, now)
    add_message(db, item, "guest", author, body, photo_key)
    append_audit(
        db,
        tenant_id=item.tenant_id,
        actor_user_id=None,
        action="ops.item.guest_ticket_opened",
        target_type="ops_item",
        target_id=item.id,
        payload={"actor": "guest", "source": SOURCE, "request_type": EMERGENCY, "severity": "critical"},
    )
    return item, sends


def team_wrote(db: Session, item: OpsItem, author: str | None, body: str, photo_key: str | None, note: bool = False):
    """To the guest (app, and WhatsApp when switched on), or a private note only the team sees."""
    if not note:
        _open(item)
    if not body.strip() and not photo_key:
        raise HTTPException(status_code=422, detail="Write a message or add a photo.")
    return add_message(db, item, "note" if note else "staff", author, body, photo_key)


def ping_holder(db: Session, item: OpsItem) -> None:
    """The guest wrote: tell whoever has the request on their phone. Best effort, after the commit."""
    from app.services.push_service import send_to_tenant

    last = (
        db.query(OpsItemMessage)
        .filter_by(tenant_id=item.tenant_id, item_id=item.id, side="guest")
        .order_by(OpsItemMessage.created_at.desc())
        .first()
    )
    text = (last.body if last else None) or "Sent a photo"

    for uid in (item.acknowledged_by_user_id, staff_push_id(item.acknowledged_by_staff_id)):
        if uid:
            url = f"/dashboard/ops/live/{item.id}" if not uid.startswith("staff:") else "/r/team"
            send_to_tenant(db, item.tenant_id, title=item.title, body=text[:120], url=url, tag=item.id, user_id=uid)


def staff_push_id(staff_id: str | None) -> str | None:
    """push_subscriptions.user_id of a staff member with no HAIP login (their phone page turned alerts on)."""
    return f"staff:{staff_id}" if staff_id else None


# ── The team acts ───────────────────────────────────────────────────────────


def _open(item: OpsItem) -> None:
    if item.status in ("resolved", "cancelled"):
        raise HTTPException(status_code=409, detail="This request is already closed.")


def accept(db: Session, item: OpsItem, *, staff_id: str | None = None, user_id: str | None = None, via="app") -> None:
    if not esc.acknowledge(db, item, staff_id=staff_id, user_id=user_id, via=via):
        db.refresh(item)
        who = holder(db, item)
        raise HTTPException(
            status_code=409, detail=f"{who['first']} already has this one." if who else "This is already taken."
        )


def on_way(db: Session, item: OpsItem, minutes: int, *, staff_id=None, user_id=None) -> None:
    _open(item)
    if item.status == "open":
        accept(db, item, staff_id=staff_id, user_id=user_id)
    now = datetime.now(UTC)
    item.on_way_at, item.eta_minutes = now, minutes
    esc._event(db, item, "on_way", now, staff_id=staff_id, user_id=user_id, detail={"minutes": minutes})
    db.flush()


def fixed(
    db: Session,
    item: OpsItem,
    *,
    cause: str = "",
    note: str = "",
    photo_key: str | None = None,
    author: str | None = None,
    staff_id=None,
    user_id=None,
    private: bool = False,
) -> None:
    """``private``: the note is for the office (the staff phone says so); the photo still goes to the guest."""
    if not esc.resolve(db, item, staff_id=staff_id, user_id=user_id, note=note or None):
        raise HTTPException(status_code=409, detail="This is already marked as fixed.")
    item.cause = cause.strip()[:80] or item.cause
    if private and note.strip():
        add_message(db, item, "note", author, note)
        note = ""
    if photo_key or note.strip():
        add_message(db, item, "staff", author, note or None, photo_key)
    db.flush()


def give_to(db: Session, item: OpsItem, staff: StaffProfile, by_user_id: str | None) -> list[str]:
    """The office gives the request to one person: it is theirs at once and their phone is alerted; "Can't take it" sends
    it back to the normal order."""
    _open(item)
    now = datetime.now(UTC)
    if item.status == "confirming":
        raise HTTPException(status_code=409, detail="The guest is being asked if it is fixed.")
    item.status = "open"
    db.flush()  # ensure atomic acknowledge() UPDATE sees status='open' when reassigning
    esc.acknowledge(db, item, staff_id=staff.id, via="assigned", now=now)
    item.on_way_at = item.eta_minutes = None
    esc._event(db, item, "assigned", now, staff_id=staff.id, user_id=by_user_id, detail={"to": staff.name})
    cfg = esc.effective_settings(db, item.tenant_id)
    from app.services import roster_service

    return esc._queue_sends(
        db,
        item,
        esc.ASSIGNED_STEP,
        [roster_service._staff_recipient(staff)],
        cfg["templates"]["alert"],
        cfg["alerts_enabled"],
    )


def guest_answer(db: Session, item: OpsItem, is_fixed: bool, text: str = "") -> list[str]:
    if item.status != "confirming":
        raise HTTPException(status_code=409, detail="Thank you, we already have your answer.")
    if text.strip():
        guest_wrote(db, item, text, None, safety=False)
    if is_fixed:
        guest_ops_tickets._close(db, item, "guest_yes", "guest")
        return []
    return guest_ops_tickets._reopen(db, item, "guest_no")


# ── Telling the guest outside the app ───────────────────────────────────────


def tell_guest(db: Session, item: OpsItem, event: str) -> None:
    """ "Ravi is looking after this" on WhatsApp too: plain text while their 24-hour window is open, else the approved
    template, else nothing (the app shows it anyway). Commits. ``event``: accepted | on_way | team_wrote | running_late |
    new_time. "Is it
    fixed?" is asked by guest_ops_tickets.ask_confirmation."""
    if item.source != SOURCE or not item.guest_id or not item.stay_id:
        return
    if not guest_app_config.for_tenant(db, item.tenant_id).tell_on_whatsapp:
        return
    from app.services import guest_login
    from app.services import wa_booking_messages as wa
    from app.services.booking_agenda_service import whatsapp_state
    from app.services.guest_names import best_first_name

    who, stay = holder(db, item), db.get(Stay, item.stay_id)
    guest = db.query(Guest).filter_by(id=item.guest_id, tenant_id=item.tenant_id).first()
    if stay is None or guest is None or (who is None and event not in ("team_wrote", "running_late", "new_time")):
        return
    what = item.title.split(": ", 1)[-1]
    link = f"{guest_login.link_for(db, stay)}/help/{item.id}"
    said = f"{who['first']} is looking after it" if who else ""
    if event == "team_wrote":
        last = (
            db.query(OpsItemMessage)
            .filter_by(tenant_id=item.tenant_id, item_id=item.id, side="staff")
            .order_by(OpsItemMessage.created_at.desc())
            .first()
        )
        if last is None:
            return
        said = f"{first(last.author) or 'The team'} wrote: {last.body or 'sent a photo'}"
    if event == "on_way":
        said = f"{who['first']} is on the way, about {item.eta_minutes} minutes"
    if event == "running_late":
        said = "sorry, this is taking a little longer than planned. Our team is on it"
    if event == "new_time":
        due = esc._aware(item.resolve_due_at)
        if due is None:
            return
        from app.services import roster_service

        mins = max(1, round((due - datetime.now(UTC)).total_seconds() / 60))
        said = f"updated time: about {mins} minutes (by {due.astimezone(roster_service.tenant_tz(db, item.tenant_id)):%H:%M})"
    target = wa.Target("ops_item", item.id, "gapp:", {"source": SOURCE, "ops_item_id": item.id}, "ops_item")
    at = esc._aware(
        last.created_at
        if event == "team_wrote"
        else item.late_told_at
        if event == "running_late"
        else item.resolve_due_at
        if event == "new_time"
        else item.on_way_at or item.acknowledged_at
    )
    key = f"{event}:{int((at or datetime.now(UTC)).timestamp())}"
    common = {"target": target, "event": key, "sender_kind": "system", "autonomous": True}
    if whatsapp_state(db, item.tenant_id, guest.id)["window_open"]:
        wa.send_guest_text(db, item.tenant_id, guest, f"{what}: {said}.\nFollow it here: {link}", **common)
    else:
        values = [best_first_name(db, item.tenant_id, guest), what, " ".join(said.split())[:300]]
        wa.send_guest_template(
            db, item.tenant_id, guest, UPDATE_TEMPLATE, values, url_suffix=link.split("/r/app/", 1)[-1], **common
        )


# ── Views ───────────────────────────────────────────────────────────────────


def _times(db: Session, item: OpsItem) -> dict:
    return {
        "asked_at": _iso(item.created_at),
        "accepted_at": _iso(item.acknowledged_at),
        "on_way_at": _iso(item.on_way_at),
        "fixed_at": _iso(item.resolved_at),
        "accept_by": _iso(item.ack_due_at),
        "fix_by": _iso(item.resolve_due_at) if item.status in ("open", "acknowledged") else None,
    }


def guest_view(db: Session, item: OpsItem, cfg=None, detail: bool = False) -> dict:
    cfg = cfg or guest_app_config.for_tenant(db, item.tenant_id)
    kind = guest_app_config.request_type(cfg, item.request_type)
    who = holder(db, item)
    out = {
        "id": item.id,
        "type": item.request_type,
        "label": item.title.split(": ", 1)[-1],
        "icon": kind.icon if kind else "message",
        "text": item.summary,
        "stage": stage(item),
        "cancelled": item.status == "cancelled",
        "helper": {"name": who["first"]} if who else None,
        "ringing": ringing(db, item)[:2],
        "held": item.status == "open" and item.dispatched_step is None and item.dispatch_after is not None,
        "eta_minutes": item.eta_minutes,
        "delayed": bool(item.late_told_at),
        **_times(db, item),
    }
    if detail:
        out["messages"] = messages(db, item, True)
    return out


def _late(item: OpsItem, now: datetime) -> str | None:
    if item.status == "open" and (item.current_step or 0) > 0:
        return "not_accepted"
    due = esc._aware(item.resolve_due_at)
    if item.status in ("open", "acknowledged") and due and due < now:
        return "not_fixed"
    return None


class Batch:
    """What many cards need, read once (the Live board and the staff phone refresh every few seconds)."""

    def __init__(self, db: Session, tenant_id: str, items: list[OpsItem]):
        def load(model, ids, *options):
            ids = {i for i in ids if i}
            q = db.query(model).filter(model.tenant_id == tenant_id, model.id.in_(ids))
            return q.options(*options).all() if ids else []

        # Kept here so the session keeps them: db.get() in person(), unit_name() and team_view() then asks nothing.
        self.keep = [
            load(Stay, {i.stay_id for i in items}, joinedload(Stay.guest)),
            load(Property, {i.property_id for i in items}),
            load(StaffProfile, {i.acknowledged_by_staff_id for i in items}),
            load(User, {i.acknowledged_by_user_id for i in items}),
        ]
        self.ring: dict[str, list[str]] = {}
        self.reopened: set[str] = set()
        self.unsendable: set[str] = set()
        self.next: dict[tuple, list[str]] = {}
        E = OpsEscalationEvent
        rows = (
            db.query(E.item_id, E.event, E.detail)
            .filter(E.tenant_id == tenant_id, E.item_id.in_([i.id for i in items]), E.event.in_((*RINGS, "reopened", "confirm_unsendable")))
            .order_by(E.created_at)
        )
        for item_id, event, detail in rows if items else ():
            if event == "reopened":
                self.reopened.add(item_id)
            elif event == "confirm_unsendable":
                self.unsendable.add(item_id)
            else:
                self.ring[item_id] = [first(n) for n in ((detail or {}).get("recipients") or [])]

    def next_names(self, db: Session, item: OpsItem) -> list[str]:
        if item.status != "open" or item.dispatched_step is None:
            return []
        key = (item.duty, item.property_id, item.current_step, item.severity, item.request_type)
        if key not in self.next:
            self.next[key] = next_names(db, item)
        return self.next[key]


def team_view(
    db: Session, item: OpsItem, detail: bool = False, now: datetime | None = None, batch: Batch | None = None
) -> dict:
    batch = batch or Batch(db, item.tenant_id, [item])
    now = now or datetime.now(UTC)
    cfg = guest_app_config.for_tenant(db, item.tenant_id)
    kind = guest_app_config.request_type(cfg, item.request_type)
    stay = db.get(Stay, item.stay_id) if item.stay_id else None
    who = holder(db, item)
    out = {
        "id": item.id,
        "type": item.request_type,
        "label": item.title.split(": ", 1)[-1],
        "icon": kind.icon if kind else "message",
        "emergency": item.request_type == EMERGENCY,
        "severity": item.severity,
        "text": item.summary,
        "unit": unit_name(db, item.tenant_id, item.property_id),
        "guest_name": stay.guest.name if stay and stay.guest else None,
        "stage": stage(item),
        "step": item.current_step,
        "held_until": _iso(item.dispatch_after) if item.dispatched_step is None else None,
        "ringing": batch.ring.get(item.id, []) if item.status == "open" and item.dispatched_step is not None else [],
        "next": batch.next_names(db, item),
        "duty": item.duty,
        "property_id": item.property_id,
        "helper": {"name": who["name"], "staff_id": who["staff_id"]} if who else None,
        "eta_minutes": item.eta_minutes,
        "late": _late(item, now),
        "reopened": item.id in batch.reopened,
        "ask_manually": item.status == "confirming" and item.id in batch.unsendable,
        "first_promise_at": _iso(item.first_promise_at),
        "new_time_asked_at": _iso(item.new_time_asked_at),
        "late_told_at": _iso(item.late_told_at),
        "joined_into_id": item.joined_into_id,
        "location": item.location,
        "cause": item.cause,
        "source": item.source,
        "photo": None,
        **_times(db, item),
    }
    if detail:
        out["messages"] = messages(db, item, False)
        out["photo"] = next((m["photo"] for m in out["messages"] if m["side"] == "guest" and m["photo"]), None)
        out["stay"] = stay_line(db, stay) if stay else None
        out["events"] = events(db, item)
        out["same_before"] = same_before(db, item)
        out["causes"] = causes(db, item)
        out["quick_replies"] = cfg.quick_replies
        out.update(_money_of(db, item))
    return out


def _money_of(db: Session, item: OpsItem) -> dict:
    """Bills linked to this request and the compensation asked for on it (Phase 1 Step 3)."""
    from app.models.ops_files import OpsExpense
    from app.services import guest_compensation_service

    rows = (
        db.query(OpsExpense)
        .filter(OpsExpense.tenant_id == item.tenant_id, OpsExpense.ops_item_id == item.id)
        .order_by(OpsExpense.created_at)
        .all()
    )
    return {
        "expenses": [
            {
                "id": e.id,
                "category": e.category,
                "amount": float(e.amount),
                "vendor": e.vendor,
                "bill_date": e.bill_date.isoformat() if e.bill_date else None,
                "file_id": e.file_id,
            }
            for e in rows
        ],
        "expense_total": float(sum((e.amount for e in rows), 0)),
        "compensations": guest_compensation_service.list_for_item(db, item.tenant_id, item.id),
    }


def stay_line(db: Session, stay: Stay) -> dict:
    from app.models.guest_addons import GuestAddonOrder

    extras = db.query(GuestAddonOrder).filter_by(tenant_id=stay.tenant_id, stay_id=stay.id, status="paid").all()
    return {
        "id": stay.id,
        "check_in": stay.check_in.isoformat(),
        "check_out": stay.check_out.isoformat(),
        "guests": (stay.adults or 0) + (stay.children or 0),
        "children": stay.children or 0,
        "guest_name": stay.guest.name if stay.guest else None,
        "notes": stay.concierge_notes,
        "extras": [x["name"] for o in extras if not o.refund_status for x in o.items],
    }


_EVENT_WORDS = {
    "created": "Asked in the guest app",
    "alerted": "Alerted {who}",
    "escalated": "No answer, so {who} was alerted",
    "repeated": "Alerted {who} again",
    "acknowledged": "{actor} accepted",
    "assigned": "Given to {to}",
    "declined": "{actor} can't take it",
    "on_way": "{actor} is on the way, {minutes} minutes",
    "resolved": "{actor} marked it fixed",
    "confirm_asked": "Asked the guest if it is fixed",
    "guest_confirmed": "The guest said yes",
    "reopened": "The guest said it is not fixed",
    "closed": "Closed",
    "resolve_breached": "Taking longer than promised",
    "location_shared": "The guest shared their location",
    "roster_gap": "Nobody on this step",
    "exhausted": "Everyone was alerted and nobody answered",
    "delivery_failed": "An alert could not be delivered",
    "new_time_asked": "Asked for a new time",
    "time_extended": "New time: {minutes} more minutes",
    "late_told": "The guest was told it is taking longer",
    "joined": "Joined with another request",
    "safety_upgraded": "A safety word: now an emergency",
    "confirm_unsendable": "Could not ask the guest on WhatsApp: ask them by phone",
}


def events(db: Session, item: OpsItem) -> list[dict]:
    rows = (
        db.query(OpsEscalationEvent)
        .filter_by(tenant_id=item.tenant_id, item_id=item.id)
        .order_by(OpsEscalationEvent.created_at)
        .limit(200)
    )
    out = []
    for e in rows:
        words = _EVENT_WORDS.get(e.event)
        if words is None:
            continue
        d = e.detail or {}
        actor = person(db, item.tenant_id, e.actor_staff_id, e.actor_user_id)
        out.append(
            {
                "at": _iso(e.created_at),
                "event": e.event,
                "text": words.format(
                    who=", ".join(d.get("recipients") or []) or "nobody",
                    actor=actor["first"] if actor else "Someone",
                    to=d.get("to", ""),
                    minutes=d.get("minutes", ""),
                ),
            }
        )
    return out


def same_before(db: Session, item: OpsItem, days: int = 90) -> dict:
    """The same kind of problem in the same unit before: a repeat means "repair it", not "reset it"."""
    if not item.property_id or not item.request_type:
        return {"count": 0, "days": days}
    since = (esc._aware(item.created_at) or datetime.now(UTC)) - timedelta(days=days)
    rows = (
        db.query(OpsItem)
        .filter(
            OpsItem.tenant_id == item.tenant_id,
            OpsItem.property_id == item.property_id,
            OpsItem.request_type == item.request_type,
            OpsItem.id != item.id,
            OpsItem.created_at >= since,
        )
        .order_by(OpsItem.created_at.desc())
        .limit(20)
        .all()
    )
    return {
        "count": len(rows),
        "days": days,
        "last_at": _iso(rows[0].created_at) if rows else None,
        "last_cause": next((r.cause for r in rows if r.cause), None),
    }


def causes(db: Session, item: OpsItem) -> list[str]:
    """What it was the last times (this kind of request), so staff tap instead of type."""
    rows = (
        db.query(OpsItem.cause)
        .filter(
            OpsItem.tenant_id == item.tenant_id, OpsItem.request_type == item.request_type, OpsItem.cause.isnot(None)
        )
        .order_by(OpsItem.resolved_at.desc())
        .limit(60)
        .all()
    )
    return list(dict.fromkeys(c for (c,) in rows if c))[:5]


def board(db: Session, tenant_id: str, today: date, now: datetime | None = None) -> dict:
    """The Live page: every open guest request by stage, emergencies first; today's finished ones; the day's numbers."""
    now = now or datetime.now(UTC)
    base = db.query(OpsItem).filter(
        OpsItem.tenant_id == tenant_id,
        OpsItem.joined_into_id.is_(None),
        or_(OpsItem.source.in_(esc.GUEST_SOURCES), and_(OpsItem.source == "staff", OpsItem.request_type.isnot(None))),
    )
    live = base.filter(OpsItem.status.in_(LIVE)).order_by(OpsItem.created_at).limit(200).all()
    from app.services import roster_service

    start = datetime(today.year, today.month, today.day, tzinfo=roster_service.tenant_tz(db, tenant_id)).astimezone(UTC)
    done = (
        base.filter(OpsItem.status == "resolved", OpsItem.resolved_at >= start)
        .order_by(OpsItem.resolved_at.desc())
        .limit(100)
        .all()
    )
    asked = base.filter(OpsItem.created_at >= start).all()
    waits = sorted(
        (esc._aware(i.acknowledged_at) - esc._aware(i.created_at)).total_seconds() / 60
        for i in asked
        if i.acknowledged_at
    )
    batch = Batch(db, tenant_id, [*live, *done[:20]])
    cards = [team_view(db, i, now=now, batch=batch) for i in live]
    cards.sort(key=lambda c: (not c["emergency"], c["late"] is None, c["asked_at"]))
    return {
        "now": now.isoformat(),
        "requests": cards,
        "done": [team_view(db, i, now=now, batch=batch) for i in done[:20]],
        "today": {
            "asked": len(asked),
            "done": len(done),
            "late": sum(1 for c in cards if c["late"]),
            "accept_minutes": round(waits[len(waits) // 2], 1) if waits else None,
        },
    }


def get(db: Session, tenant_id: str, item_id: str) -> OpsItem:
    item = db.query(OpsItem).filter_by(id=item_id, tenant_id=tenant_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="We could not find this request.")
    return item


def store_photo(tenant_id: str, folder: str, raw: bytes, content_type: str) -> str:
    """A guest's or staff member's photo, checked (real image, 5 MB). Returns its key."""
    from app.services.ops_fleet_service import check_file

    ext = check_file(raw, content_type)
    return media_storage.upload_ops_guest_doc(tenant_id, folder, secrets.token_hex(12), raw, content_type, ext)


def file_keys(db: Session, tenant_id: str, item_ids: list[str]) -> list[str]:
    """Every photo of these requests (DPDP erasure)."""
    rows = db.query(OpsItemMessage.photo_key).filter(
        OpsItemMessage.tenant_id == tenant_id,
        OpsItemMessage.item_id.in_(item_ids or ["-"]),
        OpsItemMessage.photo_key.isnot(None),
    )
    return [k for (k,) in rows]
