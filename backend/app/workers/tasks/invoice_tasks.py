"""Invoices and booking payment follow-ups (queue ``whatsapp``, exact-name routes in celery_app.py).

  invoices.after_payment     a booking payment landed: invoice/receipt + PDF + WhatsApp + staff push
  invoices.render_pdf        (re)render one issued document's PDF, e.g. after "Reissue invoice"
  invoices.send_booking_confirmation  the new-booking flow's confirmation: render the invoice PDF, then send it
  payments.notify_staff      push a payment alert (used by the quote-link path, which has no booking yet)
  payments.balance_reminders beat, daily 09:35 IST: balance due in 3 days -> link + ratha_balance_due_v1 (opt-in)
  payments.reconcile_razorpay beat, every 10 min: open Razorpay links whose webhook never arrived (payment_reconcile_service)
  payments.release_holds beat, every 5 min: cancel bookings unpaid past their pay-by deadline (booking_hold_service)
  payments.checked_out_owing beat, daily 10:05 IST: one task per checked-out booking that still owes (checkout_balance_sweep)
"""
from datetime import datetime, timezone

import structlog
from celery.exceptions import MaxRetriesExceededError

from app.core.database import SessionLocal
from app.workers.celery_app import celery_app

log = structlog.get_logger()


@celery_app.task(bind=True, max_retries=4, default_retry_delay=60, name="invoices.after_payment")
def after_payment(self, tenant_id: str, payment_id: str):
    from app.core.database import set_tenant_context
    from app.services import payment_followup_service
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        return payment_followup_service.after_payment(db, tenant_id, payment_id)
    except Exception as exc:  # noqa: BLE001 -- storage/DB blip: every step is safe to repeat
        log.error("invoice_after_payment_failed", tenant_id=tenant_id, payment_id=payment_id, error=str(exc))
        try:
            raise self.retry(exc=exc)
        except MaxRetriesExceededError:
            log.error("invoice_after_payment_gave_up", tenant_id=tenant_id, payment_id=payment_id)
    finally:
        db.close()


@celery_app.task(bind=True, max_retries=4, default_retry_delay=60, name="invoices.render_pdf")
def render_pdf(self, tenant_id: str, invoice_id: str):
    from app.core.database import set_tenant_context
    from app.services import payment_followup_service
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        return payment_followup_service.render_invoice(db, tenant_id, invoice_id)
    except Exception as exc:  # noqa: BLE001
        log.error("invoice_render_failed", tenant_id=tenant_id, invoice_id=invoice_id, error=str(exc))
        try:
            raise self.retry(exc=exc)
        except MaxRetriesExceededError:
            log.error("invoice_render_gave_up", tenant_id=tenant_id, invoice_id=invoice_id)
    finally:
        db.close()


@celery_app.task(bind=True, max_retries=4, default_retry_delay=60, name="invoices.send_booking_confirmation")
def send_booking_confirmation(self, tenant_id: str, stay_id: str, invoice_id=None, text: str = "", channel: str = "template"):
    from app.core.database import set_tenant_context
    from app.services import booking_compose_send
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        return booking_compose_send.deliver_confirmation(db, tenant_id, stay_id, invoice_id, text, channel)
    except Exception as exc:  # noqa: BLE001 -- storage/DB blip: the render and the send are safe to repeat
        log.error("booking_confirmation_failed", tenant_id=tenant_id, stay_id=stay_id, error=str(exc))
        try:
            raise self.retry(exc=exc)
        except MaxRetriesExceededError:
            log.error("booking_confirmation_gave_up", tenant_id=tenant_id, stay_id=stay_id)
    finally:
        db.close()


@celery_app.task(name="payments.notify_staff")
def notify_staff(tenant_id: str, title: str, body: str, url: str = "/dashboard/my-day"):
    from app.core.database import set_tenant_context
    from app.services.payment_followup_service import notify
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        notify(db, tenant_id, title, body, url)
    finally:
        db.close()


@celery_app.task(name="payments.balance_reminders")
def balance_reminders():
    """One pass over every active tenant. A tenant's failure is logged and does not stop the others."""
    from zoneinfo import ZoneInfo

    from app.core.database import set_tenant_context
    from app.models.tenant import Tenant
    from app.services import balance_reminder_service

    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    db = SessionLocal()
    results = {}
    try:
        # Every tenant that did not switch it OFF: a never-chosen switch is on once Razorpay + the template are ready
        # (run_for_tenant decides). Default tenants not ready are counted here, not logged one by one.
        tenant_ids = [t.id for t in db.query(Tenant).filter(Tenant.is_active.is_(True)).all()
                      if balance_reminder_service.chosen(t) is not False]
        not_ready = 0
        for tenant_id in tenant_ids:
            try:
                set_tenant_context(db, tenant_id)
                tenant = db.query(Tenant).filter_by(id=tenant_id).first()
                res = balance_reminder_service.run_for_tenant(db, tenant, today)
                if res.get("reason"):
                    not_ready += 1
                else:
                    results[tenant_id] = res
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                log.error("balance_reminders_tenant_failed", tenant_id=tenant_id, error=str(exc))
        log.info("balance_reminders_beat_done", tenants_run=len(results), default_not_ready=not_ready)
        return results
    finally:
        db.close()


@celery_app.task(name="payments.reconcile_razorpay")
def reconcile_razorpay():
    """Every tenant with an active Razorpay connection. A tenant's failure is logged and does not stop the others."""
    from app.core.database import set_tenant_context
    from app.models.integration import Integration
    from app.models.tenant import Tenant
    from app.services import payment_reconcile_service

    db = SessionLocal()
    results = {}
    try:
        tenant_ids = [tid for (tid,) in db.query(Integration.tenant_id).filter_by(kind="razorpay", status="active").all()]
        for tenant_id in tenant_ids:
            try:
                set_tenant_context(db, tenant_id)
                tenant = db.query(Tenant).filter_by(id=tenant_id, is_active=True).first()
                if tenant is not None:
                    results[tenant_id] = payment_reconcile_service.reconcile_tenant(db, tenant)
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                log.error("razorpay_reconcile_tenant_failed", tenant_id=tenant_id, error=str(exc))
        return results
    finally:
        db.close()


@celery_app.task(name="payments.checked_out_owing")
def checked_out_owing():
    """Daily: one task per recently checked-out booking that still owes money (checkout_balance_sweep). One transaction per
    tenant; a tenant's failure is logged and does not stop the others."""
    from app.core.database import set_tenant_context
    from app.models.tenant import Tenant
    from app.services import checkout_balance_sweep
    from app.services.booking_agenda_service import tenant_today

    db = SessionLocal()
    results = {}
    try:
        for (tenant_id,) in db.query(Tenant.id).filter(Tenant.is_active.is_(True)).all():
            try:
                set_tenant_context(db, tenant_id)
                res = checkout_balance_sweep.sweep_tenant(db, tenant_id, tenant_today(db, tenant_id))
                db.commit()
                if res["created"]:
                    results[tenant_id] = res
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                log.error("checked_out_owing_tenant_failed", tenant_id=tenant_id, error=str(exc))
        return results
    finally:
        db.close()


@celery_app.task(name="payments.release_holds")
def release_holds():
    """Cancel bookings whose pay-by deadline passed with nothing paid (booking_hold_service). One tenant never stops another."""
    from app.core.database import set_tenant_context
    from app.models.property import Stay
    from app.models.tenant import Tenant
    from app.services import booking_hold_service

    db = SessionLocal()
    results = {}
    try:
        now = datetime.now(timezone.utc)
        tenant_ids = [tid for (tid,) in db.query(Stay.tenant_id).filter(
            Stay.status == "confirmed", Stay.hold_until.isnot(None), Stay.hold_until <= now).distinct()]
        for tenant_id in tenant_ids:
            try:
                set_tenant_context(db, tenant_id)
                tenant = db.query(Tenant).filter_by(id=tenant_id, is_active=True).first()
                if tenant is not None:
                    results[tenant_id] = booking_hold_service.release_due(db, tenant)
            except Exception:  # noqa: BLE001
                db.rollback()
                log.exception("release_holds_tenant_failed", tenant_id=tenant_id)
        return results
    finally:
        db.close()
