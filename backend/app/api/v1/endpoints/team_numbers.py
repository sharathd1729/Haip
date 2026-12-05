"""Calls app: team & office numbers (colleagues, office line, drivers, suppliers). Owner / manager only.

  GET    /calls-app/team-numbers                  staff phones (from their accounts) + added numbers
  POST   /calls-app/team-numbers                  {number, label}: future calls with it are dropped (never stored)
  DELETE /calls-app/team-numbers?number=          remove an added number (staff phones go with the staff account)
  POST   /calls-app/calls/{call_id}/not-a-lead    {label}: add this Calls-app call's number to the list AND delete every
                                                  Calls-app call with it; a person known only from those calls is erased
                                                  whole, anyone else is marked "Business / not a lead". Audited.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.services.authz_service import require_capability
from app.core.audit import append_audit
from app.core.database import get_db
from app.models.call import Call
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.mobile_device import NotALeadIn, TeamNumberIn
from app.services import mobile_call_forget, team_numbers
from app.services.lead_types import VENDOR
from app.services.mobile_device_service import PROVIDER

router = APIRouter(prefix="/calls-app", tags=["calls-app"])
_MANAGERS = require_capability("settings.workspace")


def _tenant(db: Session, user: User) -> Tenant:
    return db.query(Tenant).filter_by(id=user.tenant_id).one()


@router.get("/team-numbers")
def list_team_numbers(user: User = Depends(_MANAGERS), db: Session = Depends(get_db)):
    return {"numbers": team_numbers.listing(db, _tenant(db, user)), "labels": list(team_numbers.LABELS)}


@router.post("/team-numbers", status_code=201)
def add_team_number(body: TeamNumberIn, user: User = Depends(_MANAGERS), db: Session = Depends(get_db)):
    try:
        number = team_numbers.add(db, _tenant(db, user), body.number, body.label, user.id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from None
    db.commit()
    return {"number": number, "label": body.label}


@router.delete("/team-numbers", status_code=204)
def remove_team_number(number: str = Query(min_length=4, max_length=40), user: User = Depends(_MANAGERS),
                       db: Session = Depends(get_db)):
    if not team_numbers.remove(db, _tenant(db, user), number, user.id):
        raise HTTPException(status_code=404, detail="That number is not on the list (staff phones come from their accounts).")
    db.commit()


@router.post("/calls/{call_id}/not-a-lead")
def call_not_a_lead(call_id: str, body: NotALeadIn, user: User = Depends(require_capability("leads.manage")), db: Session = Depends(get_db)):
    from app.services.media_storage import delete_tenant_objects

    call = db.query(Call).filter_by(id=call_id, tenant_id=user.tenant_id).first()
    if call is None:
        raise HTTPException(status_code=404, detail="Call not found")
    if call.ivr_provider != PROVIDER:
        raise HTTPException(status_code=422, detail="Only calls from the Calls app can be marked here.")
    number = call.from_number or call.to_number
    if not number:
        raise HTTPException(status_code=422, detail="This call has no number.")
    guest_id = call.guest_id
    tenant = _tenant(db, user)
    team_numbers.add(db, tenant, number, body.label, user.id)
    out = mobile_call_forget.delete_calls(db, user.tenant_id, mobile_call_forget.calls_with_number(db, user.tenant_id, number))
    # Someone who also chats with us keeps their record: their enquiries stop counting as guest leads.
    kept = db.query(Guest).filter_by(id=guest_id, tenant_id=user.tenant_id).first() if guest_id else None
    if kept is not None and not kept.is_deleted:
        db.query(Inquiry).filter(Inquiry.tenant_id == user.tenant_id, Inquiry.guest_id == guest_id).update(
            {Inquiry.lead_type: VENDOR}, synchronize_session=False)
    append_audit(db, tenant_id=user.tenant_id, actor_user_id=user.id, action="team_numbers.calls_deleted",
                 target_type="team_number", target_id=number[-4:],
                 payload={"label": body.label, "calls": out["calls"], "people_erased": out["people"]})
    db.commit()
    delete_tenant_objects(user.tenant_id, out["files"])   # after commit: a rolled-back delete never loses files
    return {"deleted_calls": out["calls"], "erased_people": out["people"]}
