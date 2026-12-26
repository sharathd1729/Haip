"""Real Razorpay fees and payouts for the books (services/razorpay_fees.py). Queue: default.

accounts.razorpay_fees_all     beat 05:20 IST: every workspace with Razorpay connected and its books in HAIP
accounts.razorpay_fees_tenant  read the last days of Razorpay's settlement report (also "Fetch from Razorpay" on Bank)
"""

import structlog
from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context

log = structlog.get_logger()


@shared_task(name="accounts.razorpay_fees_all")
def razorpay_fees_all():
    from app.models.integration import Integration
    from app.models.ledger import LedgerBook

    with SessionLocal() as db:
        books = {t for (t,) in db.query(LedgerBook.tenant_id).filter(LedgerBook.status == "active")}
        ids = [
            t for (t,) in db.query(Integration.tenant_id).filter(Integration.kind == "razorpay", Integration.status == "active")
            if t in books
        ]
    for tenant_id in ids:
        razorpay_fees_tenant.delay(tenant_id)
    log.info("razorpay_fees_fanout", tenants=len(ids))
    return len(ids)


@shared_task(name="accounts.razorpay_fees_tenant")
def razorpay_fees_tenant(tenant_id: str):
    from app.core.tenant_tz import get_tenant_now
    from app.models.tenant import Tenant
    from app.services import razorpay_fees

    with SessionLocal() as db:
        set_tenant_context(db, tenant_id)
        try:
            tenant = db.query(Tenant).filter(Tenant.id == tenant_id).one()
            out = razorpay_fees.sync(db, tenant, get_tenant_now(tenant).date())
            db.commit()
        except Exception:
            db.rollback()
            log.exception("razorpay_fees_failed", tenant_id=tenant_id)
            raise
    return out
