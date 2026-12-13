"""Which phone lines make leads (call_lead_lines): the client's choice, per workspace. Owner / manager; audited.

GET /call-leads/settings   {office_line, team_phones, chosen}: calls on the office line (IVR) / on team members' own phones
                           (Calls app) count as leads; chosen = the client saved their own choice (else both on, the default)
PUT /call-leads/settings   change it (any subset of office_line, team_phones); audited call_leads.settings_changed with
                           before/after. PATCH /tenants/me refuses brand_config.call_leads, so this is the only way to change it.
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import call_lead_lines
from app.services.authz_service import require_capability

router = APIRouter(prefix="/call-leads", tags=["leads360"])
_OWNERS = require_capability("leads.manage")


class CallLeadsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    office_line: bool | None = None
    team_phones: bool | None = None


@router.get("/settings")
def get_settings(current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    return call_lead_lines.settings_of(db.query(Tenant).filter_by(id=current_user.tenant_id).first())


@router.put("/settings")
def put_settings(body: CallLeadsIn, current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    tenant = db.query(Tenant).filter_by(id=current_user.tenant_id).first()
    out = call_lead_lines.put_settings(db, tenant, current_user, body.model_dump(exclude_none=True))
    db.commit()
    return out
