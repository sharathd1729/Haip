"""Website Builder v2 endpoints:
  POST /api/v1/website/generate             1-click full-site generator (always saves as draft)
  POST /api/v1/website/domain/verify        DNS verification for custom domains
  GET  /api/v1/website/public/tls-allow     Caddy On-Demand TLS allow check (200 verified, 403 otherwise)
"""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user, require_module
from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.models.website import SiteDomain
from app.services import website_domain_service as dom_svc
from app.services import website_full_generator as gen_svc
from app.services import website_service as site_svc
from app.services.authz_service import require_capability

router = APIRouter(prefix="/website", tags=["website-v2"])
_module = Depends(require_module("website"))
_approve = Depends(require_capability("website.approve"))


class GenerateSiteIn(BaseModel):
    preserveDesign: bool = True


class DomainVerifyIn(BaseModel):
    hostname: Optional[str] = Field(None, max_length=253)
    domain_id: Optional[str] = Field(None, max_length=64)


@router.post("/generate")
def generate_website(
    body: GenerateSiteIn = GenerateSiteIn(),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _m=_module,
    _c=_approve,
):
    tenant = db.get(Tenant, user.tenant_id)
    if not tenant:
        raise HTTPException(status_code=404, detail={"code": "no_tenant", "message": "Workspace not found."})
    result = gen_svc.generate_full_site_draft(
        db,
        tenant,
        actor_id=user.id,
        preserve_design=body.preserveDesign,
    )
    db.commit()
    return result


@router.post("/domain/verify")
def verify_domain(
    body: DomainVerifyIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _m=_module,
    _c=_approve,
):
    site = site_svc.get_site(db, user.tenant_id)
    if not site:
        raise HTTPException(status_code=404, detail={"code": "no_site", "message": "No website yet."})
    domain = None
    if body.domain_id:
        domain = db.query(SiteDomain).filter_by(id=body.domain_id, site_id=site.id, tenant_id=user.tenant_id).first()
    elif body.hostname:
        clean = body.hostname.strip().lower().rstrip(".")
        domain = db.query(SiteDomain).filter_by(hostname=clean, site_id=site.id, tenant_id=user.tenant_id).first()
    if not domain:
        raise HTTPException(status_code=404, detail={"code": "domain_not_found", "message": "Domain not found."})
    verified = dom_svc.verify(db, domain, actor_id=user.id)
    db.commit()
    return {
        "id": verified.id,
        "hostname": verified.hostname,
        "domain_status": verified.status,
        "verified": verified.status in ("verified", "active"),
        "error": verified.error,
        "cname_target": dom_svc.cname_target(),
    }


@router.get("/public/tls-allow")
def tls_allow(domain: str = Query(..., min_length=3, max_length=253), db: Session = Depends(get_db)):
    """Caddy On-Demand TLS `ask` endpoint. Returns 200 strictly for verified/active domains, 403 otherwise."""
    h = domain.strip().lower().split(":")[0].rstrip(".")
    if not h or not dom_svc.HOST_RE.match(h):
        return Response(status_code=403)
    if db.bind.dialect.name == "postgresql":
        row = db.execute(text("SELECT site_id FROM website_host_lookup(:h)"), {"h": h}).first()
        allowed = bool(row)
    else:
        row = (
            db.query(SiteDomain.id)
            .filter(SiteDomain.hostname == h, SiteDomain.status.in_(("verified", "active")))
            .first()
        )
        allowed = bool(row)
    return Response(status_code=200 if allowed else 403)
