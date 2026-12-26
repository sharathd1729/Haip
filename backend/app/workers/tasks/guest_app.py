"""Guest app tasks.

guest_app.send_code   the WhatsApp sign-in code (services/guest_login.py). The number is an argument, never logged.
guest_app.after_paid  "Your Bonfire night is booked" after a paid extra (services/guest_app_messages.py)
guest_app.tell        "Ravi is looking after it" / "on the way" / "Is it fixed?" on WhatsApp (services/ops_requests.py)
guest_app.read_id     read the photo of an ID so the guest does not type it (services/guest_id_reader.py)
"""

import structlog
from celery import shared_task

from app.adapters.llm.scope import scoped_task
from app.core.database import SessionLocal, set_tenant_context

log = structlog.get_logger()


def queue(name: str, *args) -> None:
    """Queue one of these after a commit; a broker outage is logged, never raised (the work itself is saved)."""
    task = {"after_paid": after_paid, "tell": tell, "read_id": read_id}[name]
    try:
        task.delay(*args)
    except Exception as exc:  # noqa: BLE001
        log.error("guest_app_enqueue_failed", task=task.name, error=str(exc)[:200])


@shared_task(name="guest_app.send_code")
def send_code(tenant_id: str, kind: str, phone: str) -> dict:
    from app.services import guest_login, lead_alert_sender

    with SessionLocal() as db:
        set_tenant_context(db, tenant_id)
        try:
            out = guest_login.deliver_code(db, tenant_id, kind, phone)
        except Exception as exc:  # noqa: BLE001 -- the page already offers the "My trip" way in
            db.rollback()
            out = "failed"
            log.error(
                "sign_in_code_failed", tenant_id=tenant_id, kind=kind, reason=lead_alert_sender.meta_error(exc)[1]
            )
        if out not in ("sent", "failed"):
            log.warning("sign_in_code_not_sent", tenant_id=tenant_id, kind=kind, reason=out)
        return {"status": out}


@shared_task(name="guest_app.after_paid")
def after_paid(tenant_id: str, order_id: str) -> None:
    from app.models.guest_addons import GuestAddonOrder
    from app.services import guest_app_messages

    with SessionLocal() as db:
        set_tenant_context(db, tenant_id)
        order = db.query(GuestAddonOrder).filter_by(id=order_id, tenant_id=tenant_id).first()
        if order is not None:
            guest_app_messages.after_paid_extra(db, tenant_id, order)


@shared_task(name="guest_app.tell")
def tell(tenant_id: str, item_id: str, event: str) -> None:
    from app.models.ops import OpsItem
    from app.services import guest_ops_tickets, ops_requests

    with SessionLocal() as db:
        set_tenant_context(db, tenant_id)
        item = db.query(OpsItem).filter_by(id=item_id, tenant_id=tenant_id).first()
        if item is None:
            return
        if event == "fixed":
            guest_ops_tickets.ask_confirmation(db, item)
        elif event == "guest_wrote":
            ops_requests.ping_holder(db, item)
        else:
            ops_requests.tell_guest(db, item, event)


@shared_task(name="guest_app.read_id")
@scoped_task("guest_app")
def read_id(tenant_id: str, job_id: str) -> None:
    from app.services import guest_id_reader

    guest_id_reader.run(tenant_id, job_id)
