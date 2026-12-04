"""Celery tasks for the email Inbox channel (services/email_channel.py): poll connected mailboxes, send staff replies."""

from __future__ import annotations

import smtplib

import structlog

from app.core.database import SessionLocal, set_tenant_context
from app.models.conversation import Message, MessageDeliveryState
from app.models.integration import Integration
from app.services import email_channel
from app.workers.celery_app import celery_app

log = structlog.get_logger()


@celery_app.task(name="email.poll_all")
def poll_all() -> int:
    """Beat, every 2 minutes: one poll task per connected mailbox (a slow or broken one never delays the others)."""
    db = SessionLocal()
    try:
        tenants = [
            t
            for (t,) in db.query(Integration.tenant_id)
            .filter(
                Integration.kind == email_channel.KIND,
                Integration.status.in_(("active", "error")),
                Integration.credentials_kms_blob.isnot(None),
            )
            .all()
        ]
    finally:
        db.close()
    for tenant_id in tenants:
        poll_tenant.delay(tenant_id)
    return len(tenants)


@celery_app.task(name="email.poll_tenant", soft_time_limit=110, time_limit=120)
def poll_tenant(tenant_id: str) -> int:
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        row = email_channel.get(db, tenant_id)
        if row is None or row.status == "disconnected" or not row.credentials_kms_blob:
            return 0
        return email_channel.poll(db, row)
    except Exception as exc:
        log.error("email_poll_tenant_failed", tenant_id=tenant_id, error=str(exc)[:300])
        raise
    finally:
        db.close()


def _fail(db, message: Message, reason: str) -> None:
    message.delivery_state = MessageDeliveryState.FAILED
    message.delivery_error = reason[:500]
    message.channel_status = "failed"
    db.commit()
    log.warning("email_send_failed", message_id=message.id, reason=reason[:200])


@celery_app.task(bind=True, name="email.send", max_retries=2, default_retry_delay=60)
def send_email(self, message_id: str, tenant_id: str) -> dict:
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        message = db.query(Message).filter_by(id=message_id, tenant_id=tenant_id).first()
        if message is None:
            return {"status": "error", "reason": "message not found"}
        if message.delivery_state in (
            MessageDeliveryState.SENT,
            MessageDeliveryState.DELIVERED,
            MessageDeliveryState.READ,
        ):
            return {"status": "already_sent"}
        try:
            email_id = email_channel.send(db, message)
        except (email_channel.EmailServerUnreachable, OSError, smtplib.SMTPException) as exc:
            if self.request.retries < self.max_retries:
                raise self.retry(exc=exc) from exc
            _fail(db, message, f"Couldn't send the email: {exc}")
            return {"status": "failed", "reason": str(exc)}
        except email_channel.EmailChannelError as exc:
            _fail(db, message, str(exc))  # wrong password, no address: retrying will not help
            return {"status": "failed", "reason": str(exc)}
        return {"status": "sent", "email_message_id": email_id}
    finally:
        db.close()
