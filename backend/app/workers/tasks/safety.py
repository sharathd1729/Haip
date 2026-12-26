"""safety.check_message: try again when the alert for a safety word could not be saved with its message (safety_watch)."""

import structlog
from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context

log = structlog.get_logger()


def queue_check(tenant_id: str, message_id: str) -> None:
    try:
        check_message.apply_async(args=[tenant_id, message_id], countdown=5)
    except Exception as exc:  # noqa: BLE001
        log.error("safety_check_not_queued", tenant_id=tenant_id, message_id=message_id, error=str(exc)[:200])


@shared_task(name="safety.check_message", bind=True, max_retries=5, default_retry_delay=30)
def check_message(self, tenant_id: str, message_id: str) -> dict:
    from app.models.conversation import Conversation, Message
    from app.services import safety_watch
    from app.workers.tasks.ops_escalation import queue_delivery

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        message = db.query(Message).filter_by(id=message_id, tenant_id=tenant_id).first()
        chat = (
            db.query(Conversation).filter_by(id=message.conversation_id, tenant_id=tenant_id).first()
            if message
            else None
        )
        if chat is None:
            return {"status": "gone"}
        sends = safety_watch.check(
            db,
            tenant_id,
            guest_id=chat.guest_id,
            conversation_id=chat.id,
            message_id=message.id,
            text=message.body,
            personal=(message.channel_metadata or {}).get("source") == "personal_bridge",
        )
        db.commit()
        queue_delivery(tenant_id, sends)
        return {"status": "checked", "alerts": len(sends)}
    except Exception as exc:
        db.rollback()
        log.error("safety_check_retry", tenant_id=tenant_id, message_id=message_id, error=type(exc).__name__)
        raise self.retry(exc=exc) from exc
    finally:
        db.close()
