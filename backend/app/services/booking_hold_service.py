"""Unpaid holds (owner, 22 Dec 2026). A booking made with nothing paid can carry a deadline (stays.hold_until). Unpaid by then =
the booking is cancelled and the dates are free; the team is told, the guest is not messaged. ANY money received keeps the
booking: it is confirmed and the rest follows its payment schedule. How long a hold lasts is each workspace's own setting
(brand_config.payments.hold_hours, unset = bookings never expire), changeable per booking.

Beat ``payments.release_holds`` (every 5 minutes) runs ``release_due`` for every workspace with a deadline passed.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import structlog
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.tenant_tz import get_tz
from app.models.inquiry import Inquiry
from app.models.property import Stay
from app.models.stay_finance import StayPaymentLink
from app.models.task import Task
from app.models.tenant import Tenant
from app.services import booking_service as bsvc
from app.services.invoice_profile_service import payment_automation
from app.services.invoice_service import booking_ref

log = structlog.get_logger()


def _now() -> datetime:
    return datetime.now(UTC)


def _utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt  # SQLite drops the zone


def default_hours(tenant: Tenant) -> int | None:
    return payment_automation(tenant).hold_hours


def when(tenant: Tenant, dt: datetime) -> str:
    """ "Wed 23 Dec, 6:00 pm" in the workspace's timezone."""
    d = _utc(dt).astimezone(get_tz(tenant))
    return f"{d:%a} {d.day} {d:%b}, {d.hour % 12 or 12}:{d:%M} {'pm' if d.hour >= 12 else 'am'}"


def shown(stay: Stay, paid) -> str | None:
    """The deadline screens show: only while it still counts (confirmed, nothing paid)."""
    if stay.hold_until is None or stay.status != "confirmed" or float(paid or 0) > 0:
        return None
    return _utc(stay.hold_until).isoformat()


def set_hold(db: Session, stay: Stay, hours: int, actor_id: str | None) -> None:
    """hours > 0 = a new deadline from now; 0 = no deadline. The caller checks nothing is paid and commits."""
    stay.hold_until = _now() + timedelta(hours=hours) if hours > 0 else None
    append_audit(
        db,
        tenant_id=stay.tenant_id,
        actor_user_id=actor_id,
        action="booking.hold_set",
        target_type="booking",
        target_id=stay.id,
        payload={"hold_until": stay.hold_until.isoformat() if stay.hold_until else None},
    )


def _tell_team(db: Session, tenant_id: str, stay_id: str, title: str, body: str) -> None:
    from app.services.payment_followup_service import notify

    try:
        notify(db, tenant_id, title, body, f"/dashboard/bookings/{stay_id}")
    except Exception as exc:  # noqa: BLE001 -- the release stands; the task and the audit row remain
        log.warning("hold_push_failed", tenant_id=tenant_id, stay_id=stay_id, error=str(exc)[:200])


def release_due(db: Session, tenant: Tenant, *, fetch=None) -> dict:
    from app.services.payment_reconcile_service import _keys

    ids = [
        sid
        for (sid,) in db.query(Stay.id).filter(
            Stay.tenant_id == tenant.id,
            Stay.status == "confirmed",
            Stay.hold_until.isnot(None),
            Stay.hold_until <= _now(),
        )
    ]
    keys = _keys(db, tenant.id) if ids else None
    counts: dict[str, int] = {}
    for sid in ids:
        try:
            result = _release(db, tenant, sid, keys, fetch)
        except Exception:  # noqa: BLE001 -- one booking never stops the others; retried on the next run
            db.rollback()
            log.exception("hold_release_failed", tenant_id=tenant.id, stay_id=sid)
            result = "error"
        counts[result] = counts.get(result, 0) + 1
    return counts


def _open_links(db: Session, tenant_id: str, stay_id: str) -> list[StayPaymentLink]:
    return db.query(StayPaymentLink).filter_by(tenant_id=tenant_id, stay_id=stay_id, status="created").all()


def _release(db: Session, tenant: Tenant, stay_id: str, keys, fetch) -> str:
    # 1 ask Razorpay first: a paid link whose webhook never arrived must not lose its booking. No answer = try again later.
    if keys:
        from app.services.payment_reconcile_service import reconcile_link

        for link in _open_links(db, tenant.id, stay_id):
            if reconcile_link(db, tenant, link, keys, fetch=fetch) == "error":
                return "waiting_for_razorpay"

    # 2 decide under a row lock (a payment insert needs the booking row too, so it cannot slip in between)
    stay = db.query(Stay).filter_by(id=stay_id, tenant_id=tenant.id).with_for_update().populate_existing().first()
    if stay is None or stay.status != "confirmed" or stay.hold_until is None or _utc(stay.hold_until) > _now():
        db.rollback()
        return "changed"
    fin = bsvc.financials_for(db, tenant.id, [stay])[stay.id]
    ref = booking_ref(stay)
    who = stay.guest.name if stay.guest and stay.guest.name else "the guest"
    unit = stay.property.name if stay.property else ""
    dates = f"{stay.check_in.day} {stay.check_in:%b}–{stay.check_out.day} {stay.check_out:%b}"
    today = _now().astimezone(get_tz(tenant)).date()

    if float(fin["paid"]) > 0 or stay.check_in < today:
        part = float(fin["paid"]) > 0
        stay.hold_until = None
        append_audit(
            db,
            tenant_id=tenant.id,
            actor_user_id=None,
            action="booking.hold_kept",
            target_type="booking",
            target_id=stay.id,
            payload={"actor": "system", "why": "money received" if part else "trip already started"},
        )
        db.commit()
        if not part:
            _tell_team(
                db,
                tenant.id,
                stay_id,
                "Unpaid booking needs a look",
                f"{who} · {unit}, {dates} ({ref}) has started with nothing paid. It was not cancelled.",
            )
            return "kept_started"
        first = next(iter(bsvc.schedules_for(db, tenant.id, {stay.id: fin}).get(stay.id, [])), None)
        if first is not None and first["paid"] < first["amount"]:
            _tell_team(
                db,
                tenant.id,
                stay_id,
                "Advance only part paid",
                f"{who} paid ₹{float(fin['paid']):,.0f} of the ₹{first['amount']:,.0f} advance ({ref}). The booking stays.",
            )
        return "kept_paid"

    # 3 release: cancel, say why on the booking, put the lead back, one task for the person who was collecting
    until = when(tenant, stay.hold_until)
    note = f"Cancelled automatically: nothing was paid by {until}."
    stay.status, stay.hold_until = "cancelled", None
    stay.internal_notes = f"{note} {stay.internal_notes or ''}".strip()[:4000]
    _lead_back(db, tenant.id, stay)
    owner = None
    for t in db.query(Task).filter(
        Task.tenant_id == tenant.id,
        Task.guest_id == stay.guest_id,
        Task.is_done.is_(False),
        Task.title.like(f"%({ref})"),
    ):
        owner = owner or t.assigned_to
        t.is_done, t.completed_at = True, _now()
    db.add(
        Task(
            tenant_id=tenant.id,
            title=f"Dates freed, nothing paid: {who}, {unit} {dates} ({ref})"[:255],
            due_date=_now(),
            priority="high",
            guest_id=stay.guest_id,
            inquiry_id=stay.inquiry_id,
            assigned_to=owner,
        )
    )
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=None,
        action="booking.hold_released",
        target_type="booking",
        target_id=stay.id,
        payload={"actor": "system", "was_due": until},
    )
    links = _open_links(db, tenant.id, stay_id)
    db.commit()

    # 4 after the commit: close the payment links, tell the team
    failed = False
    from app.services import payment_link_service as pls

    for link in links:
        try:
            pls.cancel_link(db, tenant.id, link)
            db.commit()
        except pls.PaymentLinkError as exc:
            db.rollback()
            failed = True
            log.warning("hold_link_cancel_failed", tenant_id=tenant.id, stay_id=stay_id, error=str(exc)[:200])
    _tell_team(
        db,
        tenant.id,
        stay_id,
        "Unpaid hold released",
        f"{who} · {unit}, {dates} ({ref}) is cancelled and the dates are free."
        + (" Its payment link could not be closed: cancel it in Razorpay." if failed else ""),
    )
    return "released"


def _lead_back(db: Session, tenant_id: str, stay: Stay) -> None:
    """The booking had marked its lead Sold; with the booking gone the lead returns to the stage it was in."""
    if not stay.inquiry_id or not stay.hold_prev_stage_id:
        return
    other = (
        db.query(Stay.id)
        .filter(
            Stay.tenant_id == tenant_id,
            Stay.inquiry_id == stay.inquiry_id,
            Stay.id != stay.id,
            Stay.status != "cancelled",
        )
        .first()
    )
    lead = db.query(Inquiry).filter_by(id=stay.inquiry_id, tenant_id=tenant_id).first()
    if other or lead is None:
        return
    from app.services import inquiry_service

    inquiry_service.return_released_lead(
        db, lead, stay.hold_prev_stage_id, "Unpaid hold released: the booking was cancelled"
    )
