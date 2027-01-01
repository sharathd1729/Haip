"""Authenticated Staff Quotation Desk & One-Time Setup endpoints for the Itinerary Builder.

  GET    /api/v1/itineraries/config
  PUT    /api/v1/itineraries/config                          (settings.manage)
  POST   /api/v1/itineraries/templates                       (settings.manage)
  PUT    /api/v1/itineraries/templates/{template_id}         (settings.manage)
  DELETE /api/v1/itineraries/templates/{template_id}         (settings.manage)
  POST   /api/v1/itineraries/route-km
  GET    /api/v1/itineraries
  POST   /api/v1/itineraries
  GET    /api/v1/itineraries/{quote_id}
  PATCH  /api/v1/itineraries/{quote_id}
  DELETE /api/v1/itineraries/{quote_id}
  POST   /api/v1/itineraries/{quote_id}/prompt-edit          (202 + job_id)
  GET    /api/v1/itineraries/{quote_id}/prompt-edit/{job_id}
  POST   /api/v1/itineraries/{quote_id}/send-whatsapp
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.conversation import Message, MessageDeliveryState, MessageDirection
from app.models.itinerary_builder import ItineraryQuote, ItineraryTemplate
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.itinerary_builder import (
    ItineraryConfigPayload,
    PromptEditRequest,
    QuoteCreateRequest,
    QuoteUpdateRequest,
    RouteKmRequest,
    SendWhatsAppQuoteRequest,
    TemplatePayload,
)
from app.services import itinerary_builder_service as svc
from app.services import route_distance_service as route_svc
from app.services.authz_service import require_capability
from app.workers.tasks import itinerary_ai as ai_tasks

router = APIRouter(prefix="/itineraries", tags=["itineraries"])


def _tenant_or_404(db: Session, tenant_id: str) -> Tenant:
    tenant = db.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status_code=404, detail="Workspace not found.")
    return tenant


def _quote_or_404(db: Session, tenant_id: str, quote_id: str) -> ItineraryQuote:
    q = db.query(ItineraryQuote).filter_by(id=quote_id, tenant_id=tenant_id).first()
    if q is None:
        raise HTTPException(status_code=404, detail="Quotation not found.")
    return q


@router.get("/config")
def get_config(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    tenant = _tenant_or_404(db, user.tenant_id)
    return svc.get_full_config(db, tenant, active_templates_only=False)


@router.put("/config")
def update_config(
    body: ItineraryConfigPayload,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    tenant = _tenant_or_404(db, user.tenant_id)
    data = svc.upsert_config(db, tenant, body, actor_id=user.id)
    db.commit()
    return data


@router.post("/templates", status_code=201)
def create_template(
    body: TemplatePayload,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    tpl = svc.upsert_template(db, user.tenant_id, body, actor_id=user.id)
    db.commit()
    return svc.serialize_template(tpl)


@router.put("/templates/{template_id}")
def update_template(
    template_id: str,
    body: TemplatePayload,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    existing = db.query(ItineraryTemplate).filter_by(id=template_id, tenant_id=user.tenant_id).first()
    if existing is None:
        raise HTTPException(status_code=404, detail="Circuit template not found.")
    tpl = svc.upsert_template(db, user.tenant_id, body, template_id=template_id, actor_id=user.id)
    db.commit()
    return svc.serialize_template(tpl)


@router.delete("/templates/{template_id}")
def delete_template(
    template_id: str,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    existing = db.query(ItineraryTemplate).filter_by(id=template_id, tenant_id=user.tenant_id).first()
    if existing is None:
        raise HTTPException(status_code=404, detail="Circuit template not found.")
    db.delete(existing)
    db.commit()
    return {"deleted": True, "id": template_id}


@router.post("/route-km")
def compute_route_km(
    body: RouteKmRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    tenant = _tenant_or_404(db, user.tenant_id)
    cfg = svc.serialize_config(svc.get_config_row(db, tenant.id), tenant)
    return route_svc.compute_route_distance(
        origin_name=body.origin_name or cfg["origin_name"],
        origin_lat=body.origin_lat if body.origin_lat is not None else float(cfg["origin_lat"]),
        origin_lng=body.origin_lng if body.origin_lng is not None else float(cfg["origin_lng"]),
        stops=[s.model_dump() for s in body.stops],
        round_trip=body.round_trip,
    )


@router.get("")
def list_quotes(
    status: Optional[str] = Query(None, pattern="^(draft|shared|requested|booked)$"),
    inquiry_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(ItineraryQuote).filter_by(tenant_id=user.tenant_id)
    if status:
        q = q.filter(ItineraryQuote.status == status)
    if inquiry_id:
        q = q.filter(ItineraryQuote.inquiry_id == inquiry_id)
    rows = q.order_by(ItineraryQuote.updated_at.desc()).limit(limit).all()
    return {"items": [svc.serialize_quote(r) for r in rows], "count": len(rows)}


@router.post("", status_code=201)
def create_quote(
    body: QuoteCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    tenant = _tenant_or_404(db, user.tenant_id)
    data = body.model_dump()
    if body.template_slug and not body.days:
        draft = svc.build_initial_draft(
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
            km_mode=body.pricing_overrides.km_mode,
            include_second_driver=body.pricing_overrides.include_second_driver,
            include_parking_estimate=body.pricing_overrides.include_parking_estimate,
        )
        draft.update({k: v for k, v in data.items() if v not in (None, [], {})})
        data = draft
    quote = svc.create_quote(db, tenant, data, actor_id=user.id, origin="staff_desk")
    db.commit()
    return svc.serialize_quote(quote)


@router.get("/{quote_id}")
def get_quote(
    quote_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return svc.serialize_quote(_quote_or_404(db, user.tenant_id, quote_id))


@router.patch("/{quote_id}")
def patch_quote(
    quote_id: str,
    body: QuoteUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    quote = _quote_or_404(db, user.tenant_id, quote_id)
    changes = body.model_dump(exclude_unset=True)
    edit_note = changes.pop("edit_note", None)
    svc.update_quote(db, quote, changes, actor_id=user.id, edit_note=edit_note)
    db.commit()
    return svc.serialize_quote(quote)


@router.delete("/{quote_id}")
def delete_quote(
    quote_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    quote = _quote_or_404(db, user.tenant_id, quote_id)
    db.delete(quote)
    db.commit()
    return {"deleted": True, "id": quote_id}


@router.post("/{quote_id}/prompt-edit", status_code=202)
def prompt_edit_quote(
    quote_id: str,
    body: PromptEditRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    quote = _quote_or_404(db, user.tenant_id, quote_id)
    itinerary = svc.serialize_quote(quote)
    cfg = quote.config_snapshot_json or svc.serialize_config(svc.get_config_row(db, user.tenant_id))
    job_id = ai_tasks.new_job(user.tenant_id, body.prompt, quote_id=quote.id)
    ai_tasks.prompt_edit_task.delay(
        job_id,
        user.tenant_id,
        body.prompt,
        itinerary,
        cfg,
        quote.id,
        user.id,
    )
    return {"job_id": job_id, "status": "pending", "quote_id": quote.id}


@router.get("/{quote_id}/prompt-edit/{job_id}")
def prompt_edit_quote_status(
    quote_id: str,
    job_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _quote_or_404(db, user.tenant_id, quote_id)
    job = ai_tasks.get_job(user.tenant_id, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Edit job not found or expired.")
    return job


@router.post("/{quote_id}/send-whatsapp")
def send_quote_whatsapp(
    quote_id: str,
    body: SendWhatsAppQuoteRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Queue formatted quotation message + shareable 2-page PDF link via HAIP WhatsApp."""
    from app.services import identity_service, whatsapp_start_service
    from app.services.phone_identity import normalize, region_for_tenant

    quote = _quote_or_404(db, user.tenant_id, quote_id)
    tenant = _tenant_or_404(db, user.tenant_id)
    raw_phone = (body.phone or quote.guest_phone or "").strip()
    if not raw_phone:
        raise HTTPException(status_code=422, detail="Guest WhatsApp number is required.")

    e164 = normalize(raw_phone, region_for_tenant(db, tenant.id)) or raw_phone
    base = (body.share_base_url or settings.FRONTEND_URL or "").rstrip("/")
    pdf_url = f"{base}/quote/{quote.share_token}" if base else f"/quote/{quote.share_token}"
    text = (body.message or "").strip() or svc.format_whatsapp_quote_message(quote, pdf_url)

    guest_id, _ = identity_service.resolve_gid(
        db,
        tenant.id,
        signal_type="phone",
        value=e164,
        source="itinerary_quote",
        guest_fields={"name": (quote.guest_name or "Guest")[:120]},
    )
    conv, _created = whatsapp_start_service._open_official_conversation(db, tenant, guest_id)
    msg = Message(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        conversation_id=conv.id,
        direction=MessageDirection.OUTBOUND,
        body=text,
        sender_type="human",
        sender_user_id=user.id,
        delivery_state=MessageDeliveryState.QUEUED,
        idempotency_key=f"itin_quote:{quote.id}:{uuid.uuid4().hex[:8]}",
        created_at=datetime.now(timezone.utc),
    )
    db.add(msg)
    quote.status = "shared"
    db.commit()

    queued = False
    try:
        from app.workers.tasks.send_whatsapp import send_whatsapp
        send_whatsapp.delay(msg.id, tenant.id)
        queued = True
    except Exception:
        pass

    return {
        "sent": True,
        "queued": queued,
        "conversation_id": conv.id,
        "message_id": msg.id,
        "pdf_url": pdf_url,
        "text": text,
    }
