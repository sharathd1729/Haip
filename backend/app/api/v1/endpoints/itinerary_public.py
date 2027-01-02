"""Public tenant-slug scoped endpoints for the Self-Service Itinerary & Quotation Builder.

Designed to be embedded via iframe on the client's website or accessed directly at `/plan/{tenantSlug}`:
  GET  /api/v1/public/itinerary/{tenant_slug}/config
  POST /api/v1/public/itinerary/{tenant_slug}/route-km
  POST /api/v1/public/itinerary/{tenant_slug}/generate
  POST /api/v1/public/itinerary/{tenant_slug}/prompt-edit        (202 + job_id)
  GET  /api/v1/public/itinerary/{tenant_slug}/prompt-edit/{job_id}
  POST /api/v1/public/itinerary/{tenant_slug}/submit             (lead capture + share_token + PDF URL)
  GET  /api/v1/public/itinerary/share/{share_token}              (public 2-page PDF view)
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.cache import incr as redis_incr
from app.core.config import settings
from app.core.database import get_db, set_tenant_context
from app.models.itinerary_builder import ItineraryQuote
from app.models.tenant import Tenant
from app.schemas.itinerary_builder import (
    GenerateItineraryRequest,
    PublicPromptEditRequest,
    PublicSubmitRequest,
    RouteKmRequest,
)
from app.services import itinerary_builder_service as svc
from app.services import route_distance_service as route_svc
from app.workers.tasks import itinerary_ai as ai_tasks

router = APIRouter(prefix="/public/itinerary", tags=["itinerary-public"])


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("X-Forwarded-For")
    if fwd:
        return fwd.split(",")[0].strip() or "unknown"
    return request.client.host if request.client else "unknown"


def _rate_limit(request: Request, bucket: str, limit: int, window_s: int = 3600) -> None:
    if settings.ENVIRONMENT == "development":
        return
    ip = _client_ip(request)
    count = redis_incr(f"haip:itin_rl:{bucket}:{ip}", ttl=window_s)
    if count is not None and count > limit:
        raise HTTPException(
            status_code=429,
            detail="Too many requests. Please wait a few minutes and try again.",
            headers={"Retry-After": str(window_s)},
        )


def _tenant_by_slug(db: Session, slug: str) -> Tenant:
    tenant = db.query(Tenant).filter_by(slug=slug.strip().lower()).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Workspace not found.")
    set_tenant_context(db, tenant.id)
    return tenant


@router.get("/share/{share_token}")
def get_shared_quote(share_token: str, db: Session = Depends(get_db)):
    quote = db.query(ItineraryQuote).filter_by(share_token=share_token.strip()).first()
    if quote is None:
        raise HTTPException(status_code=404, detail="Quotation not found.")
    return svc.serialize_quote(quote)


@router.get("/{tenant_slug}/config")
def get_public_config(tenant_slug: str, db: Session = Depends(get_db)):
    tenant = _tenant_by_slug(db, tenant_slug)
    return svc.get_full_config(db, tenant, active_templates_only=True)


@router.post("/{tenant_slug}/route-km")
def public_route_km(
    tenant_slug: str,
    body: RouteKmRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    _rate_limit(request, f"route:{tenant_slug}", limit=60, window_s=600)
    tenant = _tenant_by_slug(db, tenant_slug)
    cfg = svc.serialize_config(svc.get_config_row(db, tenant.id), tenant)
    return route_svc.compute_route_distance(
        origin_name=body.origin_name or cfg["origin_name"],
        origin_lat=body.origin_lat if body.origin_lat is not None else float(cfg["origin_lat"]),
        origin_lng=body.origin_lng if body.origin_lng is not None else float(cfg["origin_lng"]),
        stops=[s.model_dump() for s in body.stops],
        round_trip=body.round_trip,
    )


@router.post("/{tenant_slug}/generate")
def public_generate_itinerary(
    tenant_slug: str,
    body: GenerateItineraryRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    _rate_limit(request, f"gen:{tenant_slug}", limit=40, window_s=600)
    tenant = _tenant_by_slug(db, tenant_slug)
    return svc.build_initial_draft(
        db,
        tenant,
        template_slug=body.template_slug,
        title=body.title,
        stops=[s.model_dump() for s in body.stops],
        departure_date=body.departure_date,
        duration_days=body.duration_days,
        guest_count=body.guest_count,
        caravan_key=body.caravan_key,
        selected_kits=body.selected_kits,
        km_mode=body.km_mode,
        include_second_driver=body.include_second_driver,
        include_parking_estimate=body.include_parking_estimate,
        custom_total_km=body.custom_total_km,
    )


@router.post("/{tenant_slug}/prompt-edit", status_code=202)
def public_prompt_edit(
    tenant_slug: str,
    body: PublicPromptEditRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    _rate_limit(request, f"ai:{tenant_slug}", limit=20, window_s=3600)
    tenant = _tenant_by_slug(db, tenant_slug)
    cfg = svc.serialize_config(svc.get_config_row(db, tenant.id), tenant)
    job_id = ai_tasks.new_job(tenant.id, body.prompt)
    ai_tasks.prompt_edit_task.delay(
        job_id,
        tenant.id,
        body.prompt,
        body.itinerary,
        cfg,
        None,
        "public_traveler",
    )
    return {"job_id": job_id, "status": "pending"}


@router.get("/{tenant_slug}/prompt-edit/{job_id}")
def public_prompt_edit_status(
    tenant_slug: str,
    job_id: str,
    db: Session = Depends(get_db),
):
    tenant = _tenant_by_slug(db, tenant_slug)
    job = ai_tasks.get_job(tenant.id, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Edit job not found or expired.")
    return job


@router.post("/{tenant_slug}/submit", status_code=201)
def public_submit_itinerary(
    tenant_slug: str,
    body: PublicSubmitRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    _rate_limit(request, f"submit:{tenant_slug}", limit=15, window_s=3600)
    tenant = _tenant_by_slug(db, tenant_slug)
    # Honeypot bot trap
    if body.website:
        return {"status": "received", "share_token": None, "pdf_url": None}

    quote, inquiry_id = svc.submit_public_itinerary(
        db,
        tenant,
        guest_name=body.guest_name,
        guest_phone=body.guest_phone,
        guest_email=body.guest_email,
        notes=body.notes,
        itinerary=body.itinerary,
    )
    db.commit()
    pdf_url = f"/quote/{quote.share_token}"
    return {
        "status": "requested",
        "quote_id": quote.id,
        "quote_ref": quote.quote_ref,
        "share_token": quote.share_token,
        "inquiry_id": inquiry_id,
        "pdf_url": pdf_url,
        "quote": svc.serialize_quote(quote),
    }
