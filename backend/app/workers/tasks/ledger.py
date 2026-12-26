"""Accounts ledger posting (services/ledger_service.sync). Queue: default.

ledger.sync_all     beat, every 15 minutes (:04 :19 :34 :49): fan out to every workspace that keeps its books in HAIP
ledger.sync_tenant  post what is new, reverse and repost what changed, cancel manual accruals whose day came; also queued
                    by "Post now" on Accounts › Books and right after the books are started

Posting never runs inside a booking or payment: the money is saved first, the books follow within 15 minutes.
"""

import structlog
from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context

log = structlog.get_logger()


@shared_task(name="ledger.sync_all")
def sync_all():
    from app.models.ledger import LedgerBook

    with SessionLocal() as db:
        ids = [t for (t,) in db.query(LedgerBook.tenant_id).filter(LedgerBook.status == "active")]
    for tenant_id in ids:
        sync_tenant.delay(tenant_id)
    log.info("ledger_sync_fanout", tenants=len(ids))
    return len(ids)


@shared_task(name="ledger.sync_tenant")
def sync_tenant(tenant_id: str):
    from app.core.tenant_tz import get_tenant_now
    from app.models.tenant import Tenant
    from app.services import ledger_service

    with SessionLocal() as db:
        set_tenant_context(db, tenant_id)
        try:
            tenant = db.query(Tenant).filter(Tenant.id == tenant_id).one()
            out = ledger_service.sync(db, tenant, get_tenant_now(tenant).date())
            db.commit()
        except Exception as exc:
            db.rollback()
            log.error("ledger_sync_failed", tenant_id=tenant_id, error=type(exc).__name__)
            raise
    log.info("ledger_sync_done", tenant_id=tenant_id, posted=out.get("posted"), reversed=out.get("reversed"),
             errors=len(out.get("errors") or []), skipped=out.get("skipped"))
    return {k: v for k, v in out.items() if k != "errors"}
