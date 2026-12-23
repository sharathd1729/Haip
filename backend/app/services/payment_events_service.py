"""What happens when a guest pays a payment link. One entry point: ``on_payment_link_paid``.

Called by the Razorpay webhook inside the request, so it only touches the database and queues work:

Booking link (link.stay_id set)
  1. record the StayPayment. Idempotent on the Razorpay payment id through the partial unique index
     uq_stay_payments_external: a retried delivery hits IntegrityError inside a savepoint and is a "duplicate";
  2. audit ``booking.payment_received_razorpay``;
  3. queue ``invoices.after_payment`` (Celery), which issues the tax invoice on the first payment or a receipt for a
     later one, renders the PDF, sends ratha_booking_confirmed_v1 / ratha_payment_received_v1 with it attached, and
     pushes a "payment received" notification to staff. Nothing slow happens in the webhook request.

Quote link (link.inquiry_quote_id set, no stay yet)
  Handed to quote_payment_service.on_quote_link_paid: if the quote's caravan is still free on its dates, the booking is
  made from the issued quote (same path as POST /bookings), the payment recorded on it, the quote accepted and the
  other option withdrawn (its link cancelled by a queued task), the lead moved to Sold, then ``invoices.after_payment``
  is queued exactly as for a booking link. Not free, already booked, or not bookable -> no booking, a high-priority
  staff task and an audit row; staff decide (nothing is refunded automatically).
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Optional

import structlog
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.tenant_tz import get_tz
from app.models.property import Stay
from app.models.stay_finance import StayPayment, StayPaymentLink
from app.models.task import Task
from app.models.tenant import Tenant

log = structlog.get_logger()


def _enqueue(task_name: str, **kwargs) -> None:
    """Queue a follow-up task; a broker outage is logged loudly but never fails the webhook (the payment is saved)."""
    from app.workers.tasks import invoice_tasks
    task = getattr(invoice_tasks, task_name)
    try:
        task.delay(**kwargs)
    except Exception as exc:  # noqa: BLE001
        log.error("payment_followup_enqueue_failed", task=task.name, error=str(exc), **{k: v for k, v in kwargs.items() if k.endswith("_id")})


def razorpay_paid_on(payment_payload: dict, tenant: Tenant) -> date:
    """The business day the guest paid, in the tenant's timezone (IST by default).

    The server runs in UTC, so date.today() put payments made 00:00-05:30 IST on the previous day. Razorpay's
    created_at (unix seconds) is the payment time, so a late webhook retry still lands on the day the money moved.
    """
    created = (payment_payload or {}).get("created_at")
    when = datetime.fromtimestamp(created, timezone.utc) if isinstance(created, (int, float)) and created > 0 else datetime.now(timezone.utc)
    return when.astimezone(get_tz(tenant)).date()


def on_payment_link_paid(db: Session, tenant: Tenant, link: StayPaymentLink, payment_payload: dict,
                         link_payload: Optional[dict] = None) -> str:
    """Returns "recorded", "duplicate", "ignored", "addons_paid" (guest add-ons link), or for a quote link "booked", "paid_no_vehicle", "double_payment",
    "quote_recorded". Commits."""
    pay_id = (payment_payload or {}).get("id")
    if not pay_id:
        return "ignored"
    paise = payment_payload.get("amount") or (link_payload or {}).get("amount_paid") or 0
    amount = round(float(paise) / 100, 2)
    method = payment_payload.get("method") or "online"

    if link.stay_id is None:
        return _quote_link_paid(db, tenant, link, pay_id, amount, method)

    from app.services import guest_addon_payments
    order = guest_addon_payments.order_for_link(db, link)
    if order is not None:   # a guest add-ons link: payment + add-on lines + ops job, one savepoint
        return guest_addon_payments.on_link_paid(db, tenant, link, order, pay_id, amount, method,
                                         razorpay_paid_on(payment_payload, tenant))

    link.status = "paid"
    payment = StayPayment(tenant_id=tenant.id, stay_id=link.stay_id, kind="payment", amount=amount, method="razorpay",
                          reference=pay_id, external_id=pay_id, paid_on=razorpay_paid_on(payment_payload, tenant),
                          notes=f"Paid via Razorpay link ({method})")
    try:
        with db.begin_nested():
            db.add(payment)
            db.flush()
    except IntegrityError:
        db.commit()                                   # keeps link.status = "paid"
        log.info("razorpay_payment_duplicate", tenant_id=tenant.id, link_id=link.external_id)
        return "duplicate"
    append_audit(db, tenant_id=tenant.id, actor_user_id=None, action="booking.payment_received_razorpay",
                 target_type="booking", target_id=link.stay_id, payload={"amount": amount, "payment_id": pay_id})
    db.commit()
    if db.query(Stay.status).filter_by(id=link.stay_id, tenant_id=tenant.id).scalar() == "cancelled":
        _paid_after_cancel(db, tenant, link.stay_id, amount)     # no invoice, no "confirmed" message: a person decides
        return "recorded_on_cancelled"
    _enqueue("after_payment", tenant_id=tenant.id, payment_id=payment.id)
    return "recorded"


def _paid_after_cancel(db: Session, tenant: Tenant, stay_id: str, amount: float) -> None:
    """Money for a booking that is already cancelled (e.g. a released hold): recorded, the team decides. Nothing is re-booked."""
    from app.services.payment_followup_service import notify
    stay = db.query(Stay).filter_by(id=stay_id, tenant_id=tenant.id).first()
    who = stay.guest.name if stay.guest and stay.guest.name else "A guest"
    title = f"{who} paid ₹{amount:,.0f} on a cancelled booking: book again or refund"
    db.add(Task(tenant_id=tenant.id, title=title[:255], due_date=datetime.now(timezone.utc), priority="high",
                guest_id=stay.guest_id, inquiry_id=stay.inquiry_id))
    db.commit()
    try:
        notify(db, tenant.id, "Payment on a cancelled booking", title, f"/dashboard/bookings/{stay_id}")
    except Exception as exc:  # noqa: BLE001
        log.warning("cancelled_payment_push_failed", tenant_id=tenant.id, stay_id=stay_id, error=str(exc)[:200])


def _quote_link_paid(db: Session, tenant: Tenant, link: StayPaymentLink, pay_id: str, amount: float, method: str) -> str:
    from app.services.quote_payment_service import on_quote_link_paid
    return on_quote_link_paid(db, tenant, link, pay_id, amount, method)
