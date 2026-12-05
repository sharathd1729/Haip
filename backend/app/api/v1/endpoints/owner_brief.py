"""The owner brief's delivery settings for the signed-in person (Settings > Notifications), spec 3.6, Dec 2026.

GET  /notifications/owner-brief            on/off, morning / evening, channel, and the WhatsApp state in plain words
PUT  /notifications/owner-brief            change any of them (self only; audited ``notifications.owner_brief_changed``)
POST /notifications/owner-brief/template   add the WhatsApp template as a draft (settings.manage); the owner submits it to
                                           Meta from the template editor
"""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.services import owner_brief_delivery as delivery
from app.services import wa_lead_pack
from app.services.authz_service import require_capability

router = APIRouter(prefix="/notifications/owner-brief", tags=["notifications"])


class OwnerBriefPrefs(BaseModel):
    enabled: bool | None = None
    morning: bool | None = None
    evening: bool | None = None
    channel: Literal["email", "whatsapp", "both"] | None = None


@router.get("")
def get_prefs(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return delivery.view(db, current_user)


@router.put("")
def put_prefs(body: OwnerBriefPrefs, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not delivery.eligible(db, current_user):
        raise HTTPException(status_code=403, detail="The daily brief goes to owners and managers")
    try:
        return delivery.update(db, current_user, body.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/template")
def add_template(current_user: User = Depends(get_current_user), db: Session = Depends(get_db),
                 _cap=Depends(require_capability("settings.manage"))):
    return wa_lead_pack.create_owner_brief_drafts(db, current_user.tenant_id, current_user.id)
