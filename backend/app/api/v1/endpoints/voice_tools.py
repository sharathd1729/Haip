"""Dograh live mid-call tools (HMAC-signed with the tenant's own Dograh secret, same as webhooks_dograh)."""
import json
from datetime import date
from typing import Callable, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.adapters.voice.dograh import DograhAdapter
from app.core.database import get_db
from app.core.encryption import decrypt_credentials
from app.models.tenant import Tenant
from app.services import voice_tools_service as svc

router = APIRouter(prefix="/webhooks/dograh", tags=["webhooks-dograh"])
_adapter = DograhAdapter()


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class QuoteIn(_In):
    check_in: date
    check_out: date
    adults: int = Field(default=2, ge=1, le=30)
    children: int = Field(default=0, ge=0, le=30)
    property_id: Optional[str] = None
    call_id: Optional[str] = None


class NegotiateIn(_In):
    property_id: str
    check_in: date
    check_out: date
    base_total: float
    requested_total: float
    call_id: Optional[str] = None
    guest_phone: Optional[str] = None


class HoldIn(_In):
    idempotency_key: str = Field(min_length=8, max_length=100)
    property_id: str
    check_in: date
    check_out: date
    guest_phone: str
    guest_name: Optional[str] = None
    amount: float
    hold_hours: Optional[int] = Field(default=None, ge=1, le=72)
    call_id: Optional[str] = None


def _verify_sync(db: Session, slug: str, raw: bytes, headers: dict) -> Tenant:
    tenant = db.query(Tenant).filter_by(slug=slug, is_active=True).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Tenant not found")
    secret = ""
    if tenant.dograh_webhook_secret_enc:
        blob = tenant.dograh_webhook_secret_enc
        blob = bytes(blob) if isinstance(blob, memoryview) else blob
        secret = decrypt_credentials(blob).get("webhook_secret", "")
    if not secret:
        raise HTTPException(status_code=401, detail="Dograh webhook secret not configured for this tenant")
    if not _adapter.verify_webhook_signature(raw, headers, secret=secret):
        raise HTTPException(status_code=401, detail="Invalid signature")
    return tenant


def _run_sync(db: Session, slug: str, raw: bytes, headers: dict, model: type[BaseModel], fn: Callable):
    tenant = _verify_sync(db, slug, raw, headers)
    try:
        body = model.model_validate(json.loads(raw))
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=422, detail="Invalid request body") from exc
    try:
        return fn(db, tenant, **body.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except svc.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except svc.UpstreamError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


async def _handle(slug: str, request: Request, db: Session, model: type[BaseModel], fn: Callable):
    raw = await request.body()
    return await run_in_threadpool(_run_sync, db, slug, raw, dict(request.headers), model, fn)


@router.post("/{tenant_slug}/tools/availability-quote")
async def availability_quote(tenant_slug: str, request: Request, db: Session = Depends(get_db)):
    return await _handle(tenant_slug, request, db, QuoteIn, svc.availability_quote)


@router.post("/{tenant_slug}/tools/negotiate")
async def negotiate(tenant_slug: str, request: Request, db: Session = Depends(get_db)):
    return await _handle(tenant_slug, request, db, NegotiateIn, svc.negotiate)


@router.post("/{tenant_slug}/tools/send-hold-link")
async def send_hold_link(tenant_slug: str, request: Request, db: Session = Depends(get_db)):
    return await _handle(tenant_slug, request, db, HoldIn, svc.send_hold_link)
