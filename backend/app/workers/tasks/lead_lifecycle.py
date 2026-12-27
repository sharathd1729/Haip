"""Non-blocking Celery task & safe dispatcher for event-driven lead lifecycle automation.

Runs BOTH:
  * `lead_lifecycle_automation.advance_stage_if_eligible()` (respects human overrides, never leaves Booked)
  * `lead_auto_tags.sync_auto_tags()` (deterministic dates, guest count, property interest, intent level)

`dispatch_lifecycle_event()` NEVER raises — broker outages or transient errors are logged cleanly so primary
guest replies, call processing, quote sends, and bookings never fail.
"""

from __future__ import annotations

import structlog
from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context

log = structlog.get_logger()


@shared_task(name="lead_lifecycle.on_event")
def on_event(tenant_id: str, inquiry_id: str, event: str, actor: str = "ai") -> dict:
    """Process a verified lifecycle event for one inquiry (stage progression + auto-tagging)."""
    from app.models.inquiry import Inquiry
    from app.services import lead_auto_tags
    from app.services import lead_lifecycle_automation as lifecycle

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        inq = db.query(Inquiry).filter_by(id=inquiry_id, tenant_id=tenant_id).first()
        if not inq:
            return {"ok": False, "reason": "inquiry_not_found"}

        new_stage = lifecycle.advance_stage_if_eligible(db, inq, event=event, actor=actor)
        tags = lead_auto_tags.sync_auto_tags(db, tenant_id, inquiry_id)
        db.commit()
        return {
            "ok": True,
            "event": event,
            "inquiry_id": inquiry_id,
            "moved_to": new_stage.key if new_stage else None,
            "intent_level": (tags or {}).get("intent_level"),
        }
    except Exception as exc:  # noqa: BLE001 -- never poison worker queue on best-effort automation
        db.rollback()
        log.warning(
            "lead_lifecycle_task_failed",
            tenant_id=tenant_id,
            inquiry_id=inquiry_id,
            lifecycle_event=event,
            error=type(exc).__name__,
        )
        return {"ok": False, "error": type(exc).__name__}
    finally:
        db.close()


def dispatch_lifecycle_event(
    tenant_id: str | None,
    inquiry_id: str | None,
    event: str,
    *,
    actor: str = "ai",
) -> bool:
    """Fire-and-forget enqueue of a lifecycle event. Returns True if queued, False otherwise."""
    if not tenant_id or not inquiry_id or not event:
        return False
    try:
        on_event.delay(tenant_id, inquiry_id, event, actor)
        return True
    except Exception as exc:  # noqa: BLE001 -- never break live reply/quote/booking paths
        log.warning(
            "lead_lifecycle_enqueue_failed",
            tenant_id=tenant_id,
            inquiry_id=inquiry_id,
            lifecycle_event=event,
            error=type(exc).__name__,
        )
        return False
