"""Ops alert delivery and the escalation tick (docs/ops/OPS_MODULE_PLAN.md §4). Queue: whatsapp (same as other WA sends).

ops.deliver_sends          deliver queued ops_alert_sends for one tenant; follow-ups from failures are delivered in the same run
ops.escalation_tick        beat, every minute: fan out to tenants with live ops items
ops.escalation_tick_tenant dispatch held items, escalate overdue acks, flag resolve breaches, re-offer stale queued sends
"""

import structlog
from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context

log = structlog.get_logger()

MAX_FOLLOW_UPS = 50


def deliver_now(db, tenant_id: str, send_ids: list[str]) -> int:
    """Deliver sends (and the follow-ups failures produce), committing after each so one bad send can't undo the rest."""
    from app.services import ops_alert_sender

    pending, done = list(send_ids), 0
    while pending and done < MAX_FOLLOW_UPS:
        send_id = pending.pop(0)
        try:
            pending += ops_alert_sender.deliver(db, send_id, tenant_id)
            db.commit()
        except Exception as exc:
            db.rollback()
            log.error(
                "ops_deliver_failed",
                tenant_id=tenant_id,
                send_id=send_id,
                error=str(exc),
            )
        done += 1
    if pending:
        log.error("ops_deliver_follow_up_cap", tenant_id=tenant_id, remaining=len(pending))
    return done


def queue_delivery(tenant_id: str, send_ids: list[str]) -> None:
    """Queue delivery after the caller's commit. A lost queue message is picked up by the tick (stale queued sends)."""
    if not send_ids:
        return
    try:
        deliver_sends.apply_async(args=[tenant_id, list(send_ids)], countdown=1)
    except Exception as exc:
        log.error("ops_queue_delivery_failed", tenant_id=tenant_id, error=str(exc))


def queue_list_given(tenant_id: str, job_id: str, staff_id: str | None) -> None:
    """A checklist or a clean was given to someone: their phone says so (it is on their page either way)."""
    if not staff_id:
        return
    try:
        list_given.apply_async(args=[tenant_id, job_id, staff_id], countdown=1)
    except Exception as exc:
        log.error("ops_queue_list_given_failed", tenant_id=tenant_id, error=str(exc))


@shared_task(name="ops.list_given")
def list_given(tenant_id: str, job_id: str, staff_id: str) -> dict:
    from app.models.ops import StaffProfile
    from app.models.ops_files import OpsJob
    from app.services import ops_work, push_service, staff_app

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        job = db.query(OpsJob).filter_by(id=job_id, tenant_id=tenant_id, staff_id=staff_id, status="open").first()
        staff = db.query(StaffProfile).filter_by(id=staff_id, tenant_id=tenant_id, active=True).first()
        if job is None or staff is None:
            return {"told": False}  # given to someone else, finished or removed meanwhile
        v = ops_work.view(db, job)
        url = staff_app.url_for(db, staff)
        push_service.send_to_tenant(
            db, tenant_id, v["name"], v["unit"] or "New job for you", url=url, tag=f"list-{job_id}", user_id=f"staff:{staff_id}"
        )
        db.commit()
        return {"told": True}
    finally:
        db.close()


@shared_task(name="ops.deliver_sends")
def deliver_sends(tenant_id: str, send_ids: list) -> dict:
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        return {"delivered": deliver_now(db, tenant_id, list(send_ids))}
    finally:
        db.close()


@shared_task(name="ops.escalation_tick_tenant")
def escalation_tick_tenant(tenant_id: str) -> dict:
    from app.services import ops_escalation_service

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        send_ids, late_ids = ops_escalation_service.tick_with_late(db, tenant_id)
        db.commit()
        if late_ids:
            from app.workers.tasks.guest_app import queue

            for item_id in late_ids:  # the guest hears it once ("running late"); late_told_at is already saved
                queue("tell", tenant_id, item_id, "running_late")
        from app.services import guest_ops_tickets  # guest tickets nobody confirmed in time are closed

        try:
            guest_ops_tickets.expire_confirmations(db, tenant_id)
            db.commit()
        except Exception as exc:  # noqa: BLE001 -- the alerts below must still go out
            db.rollback()
            log.error("guest_ticket_expire_failed", tenant_id=tenant_id, error=str(exc)[:200])
        delivered = deliver_now(db, tenant_id, send_ids)
        return {"sends": len(send_ids), "delivered": delivered}
    finally:
        db.close()


@shared_task(name="ops.escalation_tick")
def escalation_tick() -> dict:
    """Beat, every minute. Only tenants that have an open, acknowledged or confirming ops item get a tick."""
    from app.models.ops import OpsItem
    from app.models.tenant import Tenant

    db = SessionLocal()
    try:
        tenant_ids = [t for (t,) in db.query(Tenant.id).filter(Tenant.is_active.is_(True)).all()]
        live = []
        for tid in tenant_ids:
            set_tenant_context(db, tid)
            if (
                db.query(OpsItem.id)
                .filter(
                    OpsItem.tenant_id == tid,
                    OpsItem.status.in_(("open", "acknowledged", "confirming")),
                )
                .first()
                is not None
            ):
                live.append(tid)
    finally:
        db.close()
    for tid in live:
        escalation_tick_tenant.delay(tid)
    return {"tenants": len(live)}
