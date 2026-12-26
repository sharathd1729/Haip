"""Read a vendor bill's photo in the background (services/bill_receipts.py)."""

import structlog

from app.adapters.llm.scope import scoped_task
from app.workers.celery_app import celery_app

log = structlog.get_logger()


@celery_app.task(name="accounts.read_receipt", bind=True, max_retries=2, default_retry_delay=20)
@scoped_task("accounts", ref_type="bill_receipt", ref_arg="job_id")
def read_receipt(self, tenant_id: str, job_id: str) -> None:
    from app.adapters.vision import VisionError
    from app.services import bill_receipts, media_storage

    job = bill_receipts.get(tenant_id, job_id)
    if not job or job.get("status") != "pending":
        return
    if True:
        try:
            fields = bill_receipts.read_file(media_storage.download_media(job["receipt_key"]), job["receipt_key"])
        except VisionError as exc:
            if exc.transient and self.request.retries < self.max_retries:
                raise self.retry(exc=exc) from exc
            bill_receipts.finish(tenant_id, job_id, {**job, "status": "failed", "reason": "The photo could not be read."})
            log.info("bill_receipt_read_failed", tenant_id=tenant_id, transient=exc.transient)
            return
        except ValueError:
            bill_receipts.finish(tenant_id, job_id, {**job, "status": "failed", "reason": "That is not a readable photo or PDF."})
            return
    bill_receipts.finish(tenant_id, job_id, {**job, "status": "done", "fields": fields})
    log.info("bill_receipt_read", tenant_id=tenant_id, confident=fields.get("confident"))
