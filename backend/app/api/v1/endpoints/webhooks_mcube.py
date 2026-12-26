"""Mcube IVR webhook."""
import json
import secrets
from fastapi import APIRouter, Request, HTTPException, Depends
from starlette.concurrency import run_in_threadpool
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.adapters.ivr import get_ivr_adapter
from app.adapters.ivr.mcube import GUEST_FIELD_KEY
from app.models.tenant import Tenant
from app.models.integration import Integration
from app.core.config import settings
from app.core.encryption import get_credential
from app.workers.tasks.call_ingest import ingest_call
import structlog

log = structlog.get_logger()
router = APIRouter(prefix="/webhooks", tags=["webhooks"])


@router.post("/mcube/{tenant_slug}/{url_secret}")
async def mcube_webhook(tenant_slug: str, url_secret: str, request: Request, db: Session = Depends(get_db)):
    body = await request.body()
    return await run_in_threadpool(_mcube_sync, tenant_slug, url_secret, body, dict(request.headers), db)


def _mcube_sync(tenant_slug: str, url_secret: str, body: bytes, headers: dict, db: Session):
    """
    Mcube documents no request-signing/shared-secret scheme (unlike
    CallerDesk/Acefone's HMAC signatures) -- authentication instead relies
    on an unguessable per-tenant secret embedded directly in the webhook
    URL path, which is what's registered in Mcube's dashboard. Verified
    with a constant-time comparison, same webhook_secret field the
    connect-key flow already collects for every IVR provider.
    """
    aliases = dict(pair.split(":", 1) for pair in settings.MCUBE_WEBHOOK_SLUG_ALIASES.replace(" ", "").split(",") if ":" in pair)
    if tenant_slug in aliases:
        log.info("mcube_webhook_slug_alias", from_slug=tenant_slug, to_slug=aliases[tenant_slug])
        tenant_slug = aliases[tenant_slug]

    tenant = db.query(Tenant).filter_by(slug=tenant_slug, is_active=True).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Tenant not found")

    integration = db.query(Integration).filter_by(
        tenant_id=tenant.id, kind="mcube"
    ).first()
    if not integration or not integration.credentials_kms_blob:
        log.warning("mcube_integration_not_configured", tenant=tenant_slug)
        raise HTTPException(status_code=401, detail="Mcube integration not configured for this tenant")
    if integration.status != "active":
        # Deliberately disconnected (e.g. Ratha moved to Vobiz-only) -- the
        # Integration row and any past Call rows stay in the DB, but new
        # webhook posts are rejected even if Mcube's own dashboard is still
        # pointed at this URL.
        log.warning("mcube_integration_disconnected", tenant=tenant_slug)
        raise HTTPException(status_code=401, detail="Mcube integration is disconnected for this tenant")

    tenant_secret = get_credential(integration.credentials_kms_blob, "webhook_secret")
    if not tenant_secret or not secrets.compare_digest(url_secret, tenant_secret):
        log.warning("mcube_url_secret_invalid", tenant=tenant_slug)
        raise HTTPException(status_code=401, detail="Invalid webhook secret")

    # verify_webhook_signature() is a documented no-op for this provider
    # (see McubeAdapter) -- the URL-path secret check above IS the auth.
    adapter = get_ivr_adapter("mcube")
    if not adapter.verify_webhook_signature(body, headers):
        raise HTTPException(status_code=401, detail="Invalid signature")

    payload = json.loads(body)
    # Which field carries which number (last 4 digits only, never full numbers) -- Mcube setups with several
    # tracking numbers put the DID in callfrom for some accounts, so this shows where the customer is.
    log.info("mcube_payload_shape", tenant=tenant_slug, keys=sorted(payload), calltype=str(payload.get("calltype", ""))[:20],
             numbers={k: str(v)[-4:] for k, v in payload.items() if sum(ch.isdigit() for ch in str(v)) >= 10 and len(str(v)) <= 16})
    log.info("mcube_webhook_received", tenant=tenant_slug, call_id=payload.get("callid"))
    # Which field holds the guest is an account setting, not something the payload says (Jade: callto, 5 Dec).
    if (integration.config or {}).get("guest_field") == "callto":
        payload[GUEST_FIELD_KEY] = "callto"
    ingest_call.delay(payload=payload, tenant_id=tenant.id, ivr_provider="mcube")
    return {"status": "queued"}
