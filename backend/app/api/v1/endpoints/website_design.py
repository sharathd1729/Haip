"""Website Builder v2 — Async AI Style Generator endpoints:
POST /api/v1/website/design/generate          Queues Celery task (202 + job_id)
GET  /api/v1/website/design/generate/{job_id} Tenant-scoped polling endpoint
"""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user, require_module
from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import marketing_brand_kit
from app.services.authz_service import require_capability
from app.workers.tasks import website_design as design_tasks

router = APIRouter(prefix="/website/design", tags=["website-design"])
_module = Depends(require_module("website"))
_edit = Depends(require_capability("website.edit"))


class DesignGenerateIn(BaseModel):
    mode: Literal["prompt", "url", "brand_kit"]
    prompt: str | None = Field(None, max_length=600)
    url: str | None = Field(None, max_length=500)


@router.post("/generate", status_code=202)
def generate_design(
    body: DesignGenerateIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _m=_module,
    _c=_edit,
):
    if body.mode == "prompt" and not (body.prompt or "").strip():
        raise HTTPException(
            status_code=422,
            detail={"code": "missing_prompt", "message": "Describe the style you want."},
        )
    if body.mode == "url" and not (body.url or "").strip():
        raise HTTPException(
            status_code=422,
            detail={"code": "missing_url", "message": "Enter a reference website URL."},
        )
    tenant = db.get(Tenant, user.tenant_id)
    kit = marketing_brand_kit.get_kit(tenant) if tenant else None
    job_id = design_tasks.new_job(user.tenant_id, body.mode)
    design_tasks.generate_styles_task.delay(
        job_id,
        user.tenant_id,
        body.mode,
        body.prompt,
        body.url,
        kit,
    )
    return {"job_id": job_id, "status": "pending", "mode": body.mode}


@router.get("/generate/{job_id}")
def get_generate_design_job(
    job_id: str,
    user: User = Depends(get_current_user),
    _m=_module,
    _c=_edit,
):
    job = design_tasks.get_job(user.tenant_id, job_id)
    if not job:
        raise HTTPException(
            status_code=404,
            detail={"code": "job_not_found", "message": "Style generation job not found or expired."},
        )
    return job
