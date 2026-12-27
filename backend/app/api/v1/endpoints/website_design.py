"""Website Builder v2 — AI Style Generator endpoint (POST /api/v1/website/design/generate)."""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user, require_module
from app.core.database import get_db
from app.core.url_safety import UnsafeURLError
from app.models.tenant import Tenant
from app.models.user import User
from app.services import marketing_brand_kit
from app.services import website_design_ai as design_ai
from app.services.authz_service import require_capability

router = APIRouter(prefix="/website/design", tags=["website-design"])
_module = Depends(require_module("website"))
_edit = Depends(require_capability("website.edit"))


class DesignGenerateIn(BaseModel):
    mode: Literal["prompt", "url", "brand_kit"]
    prompt: Optional[str] = Field(None, max_length=600)
    url: Optional[str] = Field(None, max_length=500)


@router.post("/generate")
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
    try:
        return design_ai.generate_styles(
            mode=body.mode,
            prompt=body.prompt,
            url=body.url,
            brand_kit=kit,
        )
    except UnsafeURLError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "unsafe_url", "message": str(exc)},
        )
