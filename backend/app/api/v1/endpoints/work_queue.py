"""GET /work-queue -- the one list of what to do next.

Backs the My day screen, the dashboard's "Needs you now" cards and the
Calls call-back badge, so all three show the same numbers. See
app/services/work_queue_service.py for what goes in it.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import lead_assignment_service, work_queue_service
from app.services.authz_service import own_scope, require_capability

router = APIRouter(prefix="/work-queue", tags=["work-queue"])


def _scope(db: Session, current_user: User, mine_only: Optional[bool]) -> Optional[str]:
    """Agents always see their own work. A role with leads.scope.all (owners and managers by default) sees the team
    unless they ask for just theirs -- same rule as the leads list."""
    if own_scope(db, current_user, "leads.scope.all") is None:
        return current_user.id if mine_only else None
    return current_user.id


def _tenant(db: Session, current_user: User) -> Tenant:
    tenant = db.query(Tenant).filter_by(id=current_user.tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return tenant


@router.get("")
def get_work_queue(
    kinds: Optional[str] = Query(
        default=None,
        description="Comma-separated: consult, callback, came_back, campaign_reply, new_lead, reply, handover, no_reply, "
                    "followup, clash",
    ),
    mine_only: Optional[bool] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    wanted = [k.strip() for k in kinds.split(",")] if kinds else None
    if wanted:
        unknown = [k for k in wanted if k not in work_queue_service.KINDS]
        if unknown:
            raise HTTPException(status_code=422, detail=f"Unknown kind: {', '.join(unknown)}")
    return work_queue_service.build(
        db, _tenant(db, current_user), _scope(db, current_user, mine_only), kinds=wanted,
    )


@router.get("/number-checks")
def get_number_checks(
    mine_only: Optional[bool] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """New numbers whose calls all went unanswered: "is this a lead?" for a person (call_lead_check). Answered on the lead
    with PUT /leads/{inquiry_id}/contact-type. Until then they count as leads."""
    from app.services import call_lead_check

    items = call_lead_check.pending(db, current_user.tenant_id, scope_user_id=_scope(db, current_user, mine_only))
    return {"count": len(items), "items": items}


@router.get("/counts")
def get_work_queue_counts(
    mine_only: Optional[bool] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return work_queue_service.counts(db, _tenant(db, current_user), _scope(db, current_user, mine_only))


@router.post("/take/{inquiry_id}")
def take_lead(
    inquiry_id: str,
    current_user: User = Depends(require_capability("leads.write")),
    db: Session = Depends(get_db),
):
    """"Take it" on My day: claim a lead nobody owns (lead_assignment_service.take_unowned, audited ``lead.claimed``).
    409 when someone else took it first."""
    try:
        inquiry = lead_assignment_service.take_unowned(db, current_user.tenant_id, inquiry_id, current_user)
    except LookupError:
        raise HTTPException(status_code=404, detail="Lead not found")
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except lead_assignment_service.AlreadyOwned:                     # nothing was written
        raise HTTPException(status_code=409, detail="Someone else has already taken this lead.")
    db.commit()
    return {"inquiry_id": inquiry.id, "owner_id": inquiry.assigned_to}
