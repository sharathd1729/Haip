"""Guest add-ons, the paid step (split from services/guest_addons.py for size). payment_events_service.on_payment_link_paid
hands a Razorpay link that is a GuestAddonOrder's payment_link_id to on_link_paid: guarded link claim, ONE savepoint with
the StayPayment (idempotent on the Razorpay payment id) + a StayAddOn per item, then an ops job + ops item for whoever
delivers it, then the usual receipt. A security deposit is never touched."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import structlog
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.guest_addons import GuestAddonOrder
from app.models.ops import OpsItem
from app.models.ops_files import OpsJob, OpsJobItem
from app.models.property import Stay
from app.models.stay_finance import StayAddOn, StayPayment, StayPaymentLink
from app.models.tenant import Tenant
from app.services.guest_addons import DUTY_FOR, PAID_NOTE, _names, _queue
from app.services.booking_agenda_service import tenant_today

log = structlog.get_logger()


def order_for_link(db: Session, link: StayPaymentLink) -> GuestAddonOrder | None:
    return db.query(GuestAddonOrder).filter_by(tenant_id=link.tenant_id, payment_link_id=link.id).first()


def on_link_paid(
    db: Session,
    tenant: Tenant,
    link: StayPaymentLink,
    order: GuestAddonOrder,
    pay_id: str,
    amount: float,
    method: str,
    paid_on: date,
) -> str:
    """ "addons_paid" or "duplicate". Commits."""
    from app.services.payment_events_service import _enqueue

    claimed = db.execute(
        update(StayPaymentLink)
        .where(StayPaymentLink.id == link.id, StayPaymentLink.status != "paid")
        .values(status="paid")
        .execution_options(synchronize_session=False)
    ).rowcount
    if claimed != 1:
        db.commit()
        return "duplicate"
    payment = StayPayment(
        tenant_id=tenant.id,
        stay_id=order.stay_id,
        kind="payment",
        amount=amount,
        method="razorpay",
        reference=pay_id,
        external_id=pay_id,
        paid_on=paid_on,
        notes=f"Guest add-ons paid via Razorpay link ({method})",
    )
    try:
        with db.begin_nested():
            db.add(payment)
            for x in order.items:
                db.add(
                    StayAddOn(
                        tenant_id=tenant.id,
                        stay_id=order.stay_id,
                        addon_id=x["addon_id"],
                        name=x["name"],
                        quantity=x["quantity"],
                        unit_price=x["unit_price"],
                        notes=PAID_NOTE,
                    )
                )
            order.status, order.paid_at = "paid", datetime.now(UTC)
            db.flush()
    except IntegrityError:
        db.commit()
        log.info("guest_addons_payment_duplicate", tenant_id=tenant.id, order_id=order.id)
        return "duplicate"
    changed, conflict_ids = _apply_stay_change(db, tenant, order)
    send_ids = _deliver(db, tenant, order, changed) + conflict_ids
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=None,
        action="guest_addons.paid",
        target_type="booking",
        target_id=order.stay_id,
        payload={"actor": "system", "order_id": order.id, "amount": amount, "payment_id": pay_id},
    )
    db.commit()
    _queue(tenant.id, send_ids)
    if changed:
        _tell_crew(db, tenant, order, changed)
    _enqueue("after_payment", tenant_id=tenant.id, payment_id=payment.id)
    from app.workers.tasks.guest_app import queue

    queue("after_paid", tenant.id, order.id)
    return "addons_paid"


def _extra_night_conflict(db: Session, tenant: Tenant, order: GuestAddonOrder, stay: Stay) -> list[str]:
    """The night was booked between the yes and the payment: the money is owed back, and a manager hears at once."""
    from app.models.property import Property
    from app.services import ops_escalation_service as esc

    order.refund_status = "due"
    unit = db.query(Property.name).filter_by(id=stay.property_id).scalar() or "Booking"
    send_ids: list[str] = []
    item = db.query(OpsItem).filter_by(tenant_id=tenant.id, source_ref=f"gao-conflict:{order.id}").first()
    if item is None:
        item, send_ids = esc.create_item(
            db,
            tenant.id,
            title=f"{unit}: Paid extra night unavailable — refund due"[:200],
            severity="critical",
            duty="ops_manager",
            category="complaint",
            ring_now=True,
            source="system",
            source_ref=f"gao-conflict:{order.id}",
            property_id=stay.property_id,
            stay_id=stay.id,
            guest_id=stay.guest_id,
            summary=f"The guest paid Rs {float(order.amount):,.2f} (order {order.id}) for an extra night after leaving "
            f"{stay.check_out.isoformat()}, but that night was booked by someone else. Refund the guest or find another way.",
        )
        send_ids = send_ids + esc.notify_owners_now(db, item)
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=None,
        action="guest_addons.extra_night_conflict",
        target_type="booking",
        target_id=stay.id,
        payload={"actor": "system", "order_id": order.id, "stay_id": stay.id, "ops_item_id": item.id},
    )
    return send_ids


def _apply_stay_change(db: Session, tenant: Tenant, order: GuestAddonOrder) -> tuple[str | None, list[str]]:
    """A paid early check-in, late check-out or extra night changes the booking itself, so the calendar, the crew and the
    cleaner all see the new time. Returns the change in words; None = nothing to change (or no new time was set)."""
    from app.services import booking_service as bsvc

    stay, said, conflict_ids = db.get(Stay, order.stay_id), [], []
    for x in order.items:
        change, at = x.get("stay_change"), x.get("new_time")
        before = {"check_out": stay.check_out.isoformat(), "in": stay.check_in_time, "out": stay.check_out_time}
        if change == "late_check_out" and at:
            stay.check_out_time = at
            said.append(f"leaves at {at}")
        elif change == "early_check_in" and at:
            stay.check_in_time = at
            said.append(f"arrives at {at}")
        elif change == "extra_night":
            until = stay.check_out + timedelta(days=1)
            if bsvc.find_conflicts(
                db, tenant.id, stay.property_id, stay.check_out, until, exclude_stay_id=stay.id
            ):  # someone booked it between the yes and the payment: the money is kept, a person decides
                log.error("guest_addons_extra_night_taken", tenant_id=tenant.id, order_id=order.id)
                said.append("paid for an extra night that is no longer free: decide with the guest")
                conflict_ids += _extra_night_conflict(db, tenant, order, stay)
                continue
            stay.check_out = until
            said.append(f"now leaves on {until:%d %b}")
        else:
            continue
        append_audit(
            db,
            tenant_id=tenant.id,
            actor_user_id=None,
            action="booking.time_changed",
            target_type="booking",
            target_id=stay.id,
            payload={"actor": "guest", "order_id": order.id, "change": change, "before": before, "to": at},
        )
    db.flush()
    if said:
        try:
            from app.models.ops_files import OpsFile
            from app.services import ops_follow

            ops_file = db.query(OpsFile).filter_by(tenant_id=tenant.id, stay_id=stay.id).first()
            if ops_file is not None:
                ops_follow.follow_file(db, ops_file)
        except Exception as exc:  # noqa: BLE001 -- the 5-min beat retries follow_file
            log.warning("ops_follow_after_stay_change_failed", stay_id=stay.id, error=str(exc)[:200])
    return "; ".join(said) or None, conflict_ids


def _tell_crew(db: Session, tenant: Tenant, order: GuestAddonOrder, changed: str) -> None:
    """The people already on this booking (driver, helper, caretaker, cleaner) hear about the new time. Best effort."""
    from app.models.ops import StaffProfile
    from app.models.ops_files import OpsFile
    from app.models.property import Property
    from app.services import lead_alert_sender, ops_money

    f = db.query(OpsFile).filter_by(tenant_id=tenant.id, stay_id=order.stay_id).first()
    ids = [i for i in ops_money.crew_ids(f) if i] if f is not None else []
    stay = db.get(Stay, order.stay_id)
    unit = db.query(Property.name).filter_by(id=stay.property_id).scalar() or "Booking"
    for s in db.query(StaffProfile).filter(StaffProfile.tenant_id == tenant.id, StaffProfile.id.in_(ids or ["-"])):
        lead_alert_sender.send_text(db, tenant.id, s.phone_e164, f"{unit}: the guest {changed}. Please plan for it.")


def _deliver(db: Session, tenant: Tenant, order: GuestAddonOrder, changed: str | None = None) -> list[str]:
    """An ops job on the stay file (one line per add-on) + an ops item for whoever delivers it. Never blocks the payment."""
    from app.services import ops_escalation_service as esc
    from app.services.ops_trip_service import ensure_file

    stay = db.get(Stay, order.stay_id)
    try:
        with db.begin_nested():
            f = ensure_file(db, tenant.id, stay)
            if f is not None:
                job = OpsJob(
                    tenant_id=tenant.id, file_id=f.id, property_id=stay.property_id, kind="addons", status="open"
                )
                db.add(job)
                db.flush()
                # The packing list the team ticks: what each extra includes (else its name). The key names the order.
                lines = []
                for x in order.items:
                    n = f" x{x['quantity']}" if x["quantity"] > 1 else ""
                    lines += [f"{part}{n}" for part in x.get("includes") or [x["name"]]]
                for i, label in enumerate(lines[:40]):
                    key = f"{order.id.replace('-', '')}:{i:02d}"[:40]
                    db.add(OpsJobItem(tenant_id=tenant.id, job_id=job.id, key=key, source="system", label=label[:200]))
            first = order.items[0] if order.items else {}
            today = tenant_today(db, tenant.id)
            # Wanted today (or no day to pick while the guest is already here): the team hears now, also at night.
            tonight = order.wanted_on == today if order.wanted_on else stay.check_in <= today <= stay.check_out
            when = f" on {order.wanted_on:%a %d %b}" if order.wanted_on else ""
            when += f", ready by {first['ready_time']}" if first.get("ready_time") else ""
            _, send_ids = esc.create_item(
                db,
                tenant.id,
                title=f"Paid add-ons to deliver: {_names(order.items)}"[:200],
                severity="high" if tonight else "normal",
                ring_now=tonight,
                request_type="extra",  # no shifts set: whoever does this duty hears first
                duty=DUTY_FOR.get(first.get("category") or "", "front_desk"),
                kind="manual",
                category="service_request",
                property_id=stay.property_id,
                stay_id=stay.id,
                guest_id=stay.guest_id,
                source="system",
                source_ref=f"gao-paid:{order.id}",
                summary=f"The guest paid for these add-ons for {stay.check_in.isoformat()} to {stay.check_out.isoformat()}"
                + (f"{when}." if when else ".")
                + (f" The guest {changed}." if changed else ""),
            )
            db.flush()
        return send_ids
    except Exception as exc:
        log.error("guest_addons_delivery_setup_failed", tenant_id=tenant.id, order_id=order.id, error=str(exc))
        return []
