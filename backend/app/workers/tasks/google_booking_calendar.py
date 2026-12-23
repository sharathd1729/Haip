"""HAIP's calendar -> each connected workspace's Google Calendar (services/booking_google_calendar)."""

import structlog

from app.core.database import SessionLocal, set_tenant_context
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.services import booking_google_calendar as gcal
from app.workers.celery_app import celery_app

log = structlog.get_logger()


@celery_app.task(name="calendar.google_sync_all")
def sync_all():
    db = SessionLocal()
    try:
        ids = [
            t
            for (t,) in db.query(Integration.tenant_id)
            .filter(Integration.kind == gcal.KIND, Integration.status == "active")
            .all()
        ]
    finally:
        db.close()
    for tenant_id in ids:
        sync_tenant.delay(tenant_id)


@celery_app.task(name="calendar.google_sync")
def sync_tenant(tenant_id: str):
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        tenant = db.get(Tenant, tenant_id)
        if tenant is not None:
            log.info("booking_calendar_synced", tenant_id=tenant_id, **gcal.sync(db, tenant))
    finally:
        db.close()
