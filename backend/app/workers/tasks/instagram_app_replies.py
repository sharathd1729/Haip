"""Read waiting Instagram chats back from Meta every 10 minutes, so a reply typed in the Instagram app shows in HAIP.

Instagram does not send HAIP those replies by webhook (13 Dec 2026: Ratha's Meta app offers no echo field and none ever
arrived), so chats the owner answered in the app stayed in "Needs you". Rules: app/services/instagram_app_replies.py.
"""

from __future__ import annotations

import structlog
from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context
from app.models.integration import INSTAGRAM_INBOUND_STATUSES, Integration
from app.models.tenant import Tenant

log = structlog.get_logger()


@shared_task(name="instagram_app_replies.sync_all_tenants")
def sync_all_tenants() -> dict:
    """Fan out: one round per active workspace with Instagram connected."""
    db = SessionLocal()
    try:
        tenant_ids = sorted(
            {
                tid
                for (tid,) in db.query(Integration.tenant_id)
                .join(Tenant, Tenant.id == Integration.tenant_id)
                .filter(
                    Integration.kind == "instagram",
                    Integration.status.in_(INSTAGRAM_INBOUND_STATUSES),
                    Tenant.is_active.is_(True),
                )
                .all()
            }
        )
    finally:
        db.close()
    for tid in tenant_ids:
        sync_tenant.apply_async(kwargs={"tenant_id": tid}, queue="whatsapp")
    return {"tenants_queued": len(tenant_ids)}


@shared_task(name="instagram_app_replies.sync_tenant")
def sync_tenant(tenant_id: str) -> dict:
    from app.services import instagram_app_replies

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        out = instagram_app_replies.sync_waiting(db, tenant_id)
        if out["filed"] or out["status"] != "ok":
            log.info("instagram_app_replies_round", tenant_id=tenant_id, **out)
        return out
    finally:
        db.close()
