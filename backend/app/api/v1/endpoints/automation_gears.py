"""Settings > AI > Automation gears: one manual / suggest / autopilot dial per AI area (services/automation_gears.py).

GET /settings/automation-gears   ai.read
PUT /settings/automation-gears   settings.manage (owner): {"gears": {"lead_autopilot": "suggest", ...}}
"""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import ai_features, automation_gears
from app.services.authz_service import require_capability

router = APIRouter(prefix="/settings/automation-gears", tags=["settings"])


class AutomationGearsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    gears: dict[str, Literal["manual", "suggest", "autopilot"]]


def _tenant(db: Session, user: User) -> Tenant:
    tenant = db.query(Tenant).filter_by(id=user.tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return tenant


@router.get("")
def get_gears(current_user: User = Depends(require_capability("ai.read")), db: Session = Depends(get_db)) -> dict:
    return automation_gears.read_gears(db, _tenant(db, current_user))


@router.put("")
def put_gears(
    body: AutomationGearsIn, current_user: User = Depends(require_capability("settings.manage")), db: Session = Depends(get_db)
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        out = automation_gears.update_gears(db, tenant, current_user.id, body.gears)
    except ValueError as exc:  # raised before anything is written
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    if "concierge_replies" in out["changed"]:
        ai_features.forget(tenant.id)
    db.refresh(tenant)
    return {**automation_gears.read_gears(db, tenant), "changed": out["changed"]}
