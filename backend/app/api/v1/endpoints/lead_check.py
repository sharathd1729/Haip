"""Reports > Lead check (services/lead_check.py). Owner / manager (leads.manage).

GET  /lead-check?month=YYYY-MM&show=&page=   everybody who got in touch that month, each once: contacts, people, joined, leads,
                                             not guests, missed, not clear, 50 decisions a page, one joined person as an example
POST /lead-check/recheck {month, apply}      run the check over leads already counted since the 1st of that month; without
                                             apply only the counts; applied = audited ``lead_check.rechecked``
The switch and the rule per place are PUT /ai-guest-check/settings; one person's answer is PUT /leads/{id}/contact-type.
"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.database import get_db
from app.models.user import User
from app.services import lead_check
from app.services.authz_service import require_capability
from app.services.date_presets import ist_range_to_utc, today_ist

router = APIRouter(prefix="/lead-check", tags=["leads360"])
_OWNERS = require_capability("leads.manage")
_MONTH = r"^\d{4}-(0[1-9]|1[0-2])$"


def _bounds(month: str | None) -> tuple[date, tuple]:
    first = date.fromisoformat(f"{month}-01") if month else today_ist().replace(day=1)
    following = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
    return first, ist_range_to_utc(first.isoformat(), (following - timedelta(days=1)).isoformat())[2:]


@router.get("")
def get_overview(
    month: str | None = Query(None, pattern=_MONTH),
    show: str | None = Query(None, pattern="^(lead|not_guest|missed|unclear)$"),
    page: int = Query(0, ge=0, le=1000),
    current_user: User = Depends(_OWNERS),
    db: Session = Depends(get_db),
) -> dict:
    first, (start, end) = _bounds(month)
    out = lead_check.overview(db, current_user.tenant_id, start, end, show=show, page=page)
    return {"month": first.strftime("%Y-%m"), "label": first.strftime("%B %Y"), **out}


class RecheckIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    month: str = Field(pattern=_MONTH)
    apply: bool = False


@router.post("/recheck")
def recheck(body: RecheckIn, current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    if not lead_check.is_on(db, current_user.tenant_id):
        raise HTTPException(status_code=409, detail="Turn on the lead check first.")
    _, (start, _end) = _bounds(body.month)
    out = lead_check.recheck(db, current_user.tenant_id, start, apply=body.apply)
    if body.apply:
        append_audit(
            db,
            tenant_id=current_user.tenant_id,
            actor_user_id=current_user.id,
            action="lead_check.rechecked",
            target_type="tenant",
            target_id=current_user.tenant_id,
            payload={"month": body.month, **out},
        )
        db.commit()
    return {**out, "applied": body.apply}
