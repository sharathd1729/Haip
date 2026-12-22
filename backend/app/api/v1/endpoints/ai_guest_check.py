"""The AI guest check (services/contact_kind.py): the workspace's switch and who it took off the leads. Owner / manager.

GET /ai-guest-check/settings   {enabled, places, recent}: recent = people HAIP's AI took off the leads in the last 30 days and who are
                               still off (name, kind, reason, a link to their lead page), newest first
PUT /ai-guest-check/settings   {enabled, places}; places = what counts as a lead per line (lead_check.PLACES); audited ai_guest_check.settings_changed with before/after. PATCH /tenants/me refuses
                               brand_config.ai_guest_check, so this is the only way to change it.
Putting someone back is the lead page's own contact type control (PUT /leads/{id}/contact-type), which a person owns.
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import contact_kind, lead_check
from app.services.authz_service import require_capability

router = APIRouter(prefix="/ai-guest-check", tags=["leads360"])
_OWNERS = require_capability("leads.manage")


class AiGuestCheckIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool
    places: dict[str, str] | None = None

    @field_validator("places")
    @classmethod
    def _known(cls, v):
        for place, rule in (v or {}).items():
            if place not in lead_check.PLACES or rule not in lead_check.PLACES[place][1]:
                raise ValueError(f"Unknown rule: {place} = {rule}")
        return v


def _out(db: Session, tenant: Tenant) -> dict:
    return {**contact_kind.settings_of(tenant), "recent": contact_kind.recent(db, tenant.id)}


@router.get("/settings")
def get_settings(current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    return _out(db, db.query(Tenant).filter_by(id=current_user.tenant_id).first())


@router.put("/settings")
def put_settings(body: AiGuestCheckIn, current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    tenant = db.query(Tenant).filter_by(id=current_user.tenant_id).first()
    contact_kind.put_settings(db, tenant, current_user, body.enabled, body.places)
    db.commit()
    return _out(db, tenant)
