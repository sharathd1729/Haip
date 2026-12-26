"""Bills by email (services/bill_mailbox.py): poll each connected bills mailbox, then read each new draft's file."""

from __future__ import annotations

import structlog

from app.adapters.llm.scope import scoped_task
from app.core.database import SessionLocal, set_tenant_context
from app.models.integration import Integration
from app.workers.celery_app import celery_app

log = structlog.get_logger()


@celery_app.task(name="accounts.bill_mailboxes_all")
def poll_all() -> int:
    """Beat, every 10 minutes: one task per connected bills mailbox."""
    from app.services import bill_mailbox

    db = SessionLocal()
    try:
        tenants = [
            t for (t,) in db.query(Integration.tenant_id).filter(
                Integration.kind == bill_mailbox.KIND,
                Integration.status.in_(("active", "error")),
                Integration.credentials_kms_blob.isnot(None),
            )
        ]
    finally:
        db.close()
    for tid in tenants:
        poll_tenant.delay(tid)
    return len(tenants)


@celery_app.task(name="accounts.bill_mailbox_tenant")
def poll_tenant(tenant_id: str) -> int:
    from app.services import bill_mailbox

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        row = bill_mailbox.get(db, tenant_id)
        if row is None or row.status == "disconnected" or not row.credentials_kms_blob:
            return 0
        made = bill_mailbox.poll(db, row)
    except Exception as exc:
        log.error("bill_mailbox_tenant_failed", tenant_id=tenant_id, error=type(exc).__name__)
        raise
    finally:
        db.close()
    for eid in made:
        read_mail_bill.delay(tenant_id, eid)
    return len(made)


@celery_app.task(name="accounts.read_mail_bill", bind=True, max_retries=2, default_retry_delay=30)
@scoped_task("accounts", ref_type="bill_mail", ref_arg="expense_id")
def read_mail_bill(self, tenant_id: str, expense_id: str) -> None:
    from app.adapters.vision import VisionError
    from app.models.account_expense import AccountExpense
    from app.models.tenant import Tenant
    from app.services import bill_mailbox, bill_receipts, media_storage

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        e = db.query(AccountExpense).filter(AccountExpense.id == expense_id, AccountExpense.tenant_id == tenant_id).first()
        if e is None or e.bill_state != "draft" or not e.receipt_key:
            return
        try:
            fields = bill_receipts.read_file(media_storage.download_media(e.receipt_key), e.receipt_key)
        except VisionError as exc:
            if exc.transient and self.request.retries < self.max_retries:
                raise self.retry(exc=exc) from exc
            log.info("bill_mail_read_failed", tenant_id=tenant_id, transient=exc.transient)
            return
        except ValueError:
            return
        bill_mailbox.apply_read(db, db.get(Tenant, tenant_id), e, fields)
        db.commit()
    finally:
        db.close()
