"""The staff phone page (/r/team/<token>): drivers, cooks, cleaners and technicians with no HAIP login see their jobs, take a
request, say they are on the way, chat with the guest and mark it fixed. The link is private to one person (HMAC of id +
nonce, only its SHA-256 stored); a manager signs a lost phone out by making a new link (reset). It shows the guest's first
name, their unit and their messages; never a phone number, an ID or money.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import UTC, date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import or_, text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import set_tenant_context
from app.models.guest_addons import GuestAddonOrder
from app.models.ops import OpsAlertSend, OpsItem, StaffDuty, StaffProfile
from app.models.ops_files import OpsFile, OpsJob, OpsJobItem
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.services import guest_app_config, ops_requests, ops_work
from app.services import ops_escalation_service as esc
from app.services import ops_money as money
from app.services.booking_agenda_service import tenant_today
from app.services.guest_ops_tickets import LIVE


def token_for(staff: StaffProfile) -> str:
    mac = hmac.new(settings.SECRET_KEY.encode(), f"staff-app:{staff.id}:{staff.app_nonce}".encode(), hashlib.sha256)
    return base64.urlsafe_b64encode(mac.digest()[:24]).decode().rstrip("=")


def url_for(db: Session, staff: StaffProfile, reset: bool = False) -> str:
    """Their link; ``reset`` cancels the old one (lost phone). Flushes."""
    if reset or not staff.app_nonce:
        staff.app_nonce = secrets.token_hex(12)
        staff.app_token_hash = hashlib.sha256(token_for(staff).encode()).hexdigest()
        db.flush()
    return f"{settings.FRONTEND_URL.rstrip('/')}/r/team/{token_for(staff)}"


def by_token(db: Session, token: str) -> tuple[StaffProfile, Tenant]:
    missing = HTTPException(status_code=401, detail="Please sign in again.")
    if not token or len(token) > 64:
        raise missing
    h = hashlib.sha256(token.encode()).hexdigest()
    if db.bind.dialect.name == "postgresql":
        row = db.execute(text("SELECT staff_id, tenant_id FROM staff_app_lookup(:h)"), {"h": h}).first()
        if row is None:
            raise missing
        set_tenant_context(db, row[1])
    staff = db.query(StaffProfile).filter_by(app_token_hash=h, active=True).first()
    if staff is None:
        raise missing
    tenant = db.get(Tenant, staff.tenant_id)
    if tenant is None or not tenant.is_active:
        raise missing
    return staff, tenant


# ── What is theirs ──────────────────────────────────────────────────────────


def _alerted(db: Session, staff: StaffProfile):
    return db.query(OpsAlertSend.item_id).filter(
        OpsAlertSend.tenant_id == staff.tenant_id, OpsAlertSend.staff_id == staff.id, OpsAlertSend.status != "skipped"
    )


def item_for(db: Session, staff: StaffProfile, item_id: str) -> OpsItem:
    """Theirs = they were alerted about it or they have it. Anything else is a 404."""
    item = db.query(OpsItem).filter_by(id=item_id, tenant_id=staff.tenant_id).first()
    if item is None or (
        item.acknowledged_by_staff_id != staff.id and _alerted(db, staff).filter_by(item_id=item.id).first() is None
    ):
        raise HTTPException(status_code=404, detail="This job is not on your list.")
    return item


def job_view(db: Session, staff: StaffProfile, item: OpsItem, detail: bool = False, batch=None) -> dict:
    v = ops_requests.team_view(db, item, detail=detail, batch=batch)
    v["guest_name"] = ops_requests.first(v["guest_name"])
    v["mine"] = item.acknowledged_by_staff_id == staff.id
    v["taken_by_other"] = item.status != "open" and not v["mine"]
    if detail:
        v.pop("events", None)
        for m in v["messages"]:
            if m["side"] == "guest":
                m["author"] = ops_requests.first(m["author"])
        if v.get("stay"):
            v["stay"]["guest_name"] = ops_requests.first(v["stay"]["guest_name"])
        order = order_of(db, item)
        if order is not None:
            v["order"] = order_card(db, order, staff)
    return v


def order_of(db: Session, item: OpsItem) -> GuestAddonOrder | None:
    ref = item.source_ref or ""
    if not ref.startswith("gao-paid:"):
        return None
    return db.query(GuestAddonOrder).filter_by(id=ref.split(":", 1)[1], tenant_id=item.tenant_id).first()


def order_job(db: Session, order: GuestAddonOrder) -> list[OpsJobItem]:
    """The packing list of one paid extra (made with the payment, guest_addon_payments._deliver)."""
    key = order.id.replace("-", "")
    return (
        db.query(OpsJobItem)
        .filter(OpsJobItem.tenant_id == order.tenant_id, OpsJobItem.key.like(f"{key}:%"))
        .order_by(OpsJobItem.key)
        .all()
    )


def order_card(db: Session, order: GuestAddonOrder, staff: StaffProfile | None = None) -> dict:
    stay = db.get(Stay, order.stay_id)
    first = order.items[0] if order.items else {}
    return {
        "id": order.id,
        "progress": order.progress,
        "refund_status": order.refund_status,
        "wanted_on": order.wanted_on.isoformat() if order.wanted_on else None,
        "ready_time": first.get("ready_time"),
        "unit": ops_requests.unit_name(db, order.tenant_id, stay.property_id if stay else None),
        "items": [{"name": x["name"], "quantity": x["quantity"]} for x in order.items],
        "ticks": [{"id": r.id, "label": r.label, "done": r.status == "green"} for r in order_job(db, order)],
    }


def jobs(db: Session, staff: StaffProfile, tenant: Tenant) -> dict:
    """Ringing now, mine, the day's plan (cleaning, checks, this person's bookings) and what they finished today."""
    from app.services import roster_service

    ids = [i for (i,) in _alerted(db, staff).distinct()]
    rows = (
        db.query(OpsItem)
        .filter(
            OpsItem.tenant_id == staff.tenant_id,
            OpsItem.status.in_(LIVE),
            or_(OpsItem.acknowledged_by_staff_id == staff.id, OpsItem.id.in_(ids or ["-"])),
        )
        .order_by(OpsItem.created_at.desc())
        .limit(60)
        .all()
    )
    today = tenant_today(db, staff.tenant_id)
    start = datetime(today.year, today.month, today.day, tzinfo=roster_service.tenant_tz(db, staff.tenant_id))
    done = (
        db.query(OpsItem)
        .filter(
            OpsItem.tenant_id == staff.tenant_id,
            OpsItem.status == "resolved",
            OpsItem.resolved_by_staff_id == staff.id,
            OpsItem.resolved_at >= start.astimezone(UTC),
        )
        .order_by(OpsItem.resolved_at.desc())
        .limit(20)
        .all()
    )
    batch = ops_requests.Batch(db, staff.tenant_id, [*rows, *done])
    cards = [job_view(db, staff, i, batch=batch) for i in rows]
    return {
        "business": {"name": tenant.brand_name or tenant.name, "slug": tenant.slug},
        "me": {"name": staff.name, "first": ops_requests.first(staff.name), "duties": _duties(db, staff)},
        "ringing": [c for c in cards if c["stage"] == "received"],
        "mine": [c for c in cards if c["mine"]],
        "plan": plan(db, staff, today),
        "lists": ops_work.mine(db, staff, today),
        "done": [job_view(db, staff, i, batch=batch) for i in done],
        "push": esc._staff_has_push(db, staff.id),
        "today": today.isoformat(),
    }


def _duties(db: Session, staff: StaffProfile) -> list[str]:
    rows = db.query(StaffDuty.duty).filter_by(tenant_id=staff.tenant_id, staff_id=staff.id).distinct()
    return sorted(d for (d,) in rows)


def plan(db: Session, staff: StaffProfile, today: date, days: int = 7) -> list[dict]:
    """Bookings this person is on: arrivals and returns in the next days, with the checklist still open, plus cleans due."""
    out = []
    rows = (
        db.query(OpsFile, Stay, Property.name)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .outerjoin(Property, Property.id == Stay.property_id)
        .filter(
            OpsFile.tenant_id == staff.tenant_id,
            OpsFile.state.notin_(("closed", "cancelled")),
            Stay.check_in <= today + timedelta(days=days),
            Stay.check_out >= today,
        )
        .order_by(Stay.check_in)
        .limit(100)
    )
    for f, stay, unit in rows:
        if staff.id not in money.crew_ids(f):
            continue
        for day, what, at in (
            (stay.check_in, "arrives", stay.check_in_time),
            (stay.check_out, "leaves", stay.check_out_time),
        ):
            if today <= day <= today + timedelta(days=days):
                guest = ops_requests.first(stay.guest.name if stay.guest else None)
                party = (stay.adults or 0) + (stay.children or 0)
                base = {"date": day.isoformat(), "time": at, "unit": unit, "guest": guest, "guests": party}
                out.append({**base, "kind": what, "notes": stay.concierge_notes})
        for job in db.query(OpsJob).filter_by(tenant_id=staff.tenant_id, file_id=f.id, kind="cleaning", status="open"):
            if job.staff_id:
                continue  # given to one person: it is in that person's lists
            due = esc._aware(job.due_at)
            if due and due.date() <= today + timedelta(days=days):
                out.append(
                    {
                        "date": due.date().isoformat(),
                        "time": None,
                        "unit": unit,
                        "guest": None,
                        "guests": None,
                        "kind": "clean",
                        "notes": None,
                    }
                )
    return sorted(out, key=lambda x: (x["date"], x["time"] or "99"))


# ── What they do ────────────────────────────────────────────────────────────


def cant(db: Session, staff: StaffProfile, item: OpsItem) -> list[str]:
    """ "Can't take it": the next person is alerted (at once when nobody else on this step is left)."""
    now = datetime.now(UTC)
    if item.status == "acknowledged" and item.acknowledged_by_staff_id == staff.id:
        esc._event(db, item, "declined", now, staff_id=staff.id)
        return esc.give_back(db, item, now)
    send = (
        db.query(OpsAlertSend)
        .filter_by(tenant_id=staff.tenant_id, item_id=item.id, staff_id=staff.id, step=item.current_step)
        .filter(OpsAlertSend.status != "skipped")
        .first()
    )
    if send is None or item.status != "open":
        raise HTTPException(status_code=409, detail="Someone else already has this one.")
    sends = esc.decline(db, item, send, now)
    for other in db.query(OpsAlertSend).filter_by(
        tenant_id=staff.tenant_id, item_id=item.id, staff_id=staff.id, step=send.step
    ):
        other.response = "decline"
    return sends


def set_progress(db: Session, order: GuestAddonOrder, progress: str, *, staff_id=None, user_id=None) -> OpsItem | None:
    """A paid extra: preparing -> on_way -> delivered. Delivered closes its alert (the guest sees it in the app)."""
    if order.status != "paid" or order.refund_status:
        raise HTTPException(status_code=409, detail="This extra is not going out any more.")
    order.progress = progress
    item = db.query(OpsItem).filter_by(tenant_id=order.tenant_id, source_ref=f"gao-paid:{order.id}").first()
    if item is not None and item.status == "open":
        esc.acknowledge(db, item, staff_id=staff_id, user_id=user_id)
    if progress == "delivered":
        for r in order_job(db, order):
            r.status = "green"
        if item is not None and item.status not in ("resolved", "cancelled"):
            esc.resolve(db, item, staff_id=staff_id, user_id=user_id, note="Delivered")
    db.flush()
    return item


def tick(db: Session, order: GuestAddonOrder, tick_id: str, done: bool) -> None:
    row = next((r for r in order_job(db, order) if r.id == tick_id), None)
    if row is None:
        raise HTTPException(status_code=404, detail="We could not find this line.")
    row.status = "green" if done else "pending"
    db.flush()


def subscribe(db: Session, staff: StaffProfile, endpoint: str, p256dh: str, auth: str) -> None:
    from app.models.push_subscription import PushSubscription

    uid = ops_requests.staff_push_id(staff.id)
    row = db.query(PushSubscription).filter_by(user_id=uid, endpoint=endpoint).first()
    if row is None:
        row = PushSubscription(tenant_id=staff.tenant_id, user_id=uid, endpoint=endpoint)
        db.add(row)
    row.p256dh, row.auth = p256dh, auth
    db.flush()


def quick_replies(tenant: Tenant) -> list[str]:
    return guest_app_config.get(tenant).quick_replies
