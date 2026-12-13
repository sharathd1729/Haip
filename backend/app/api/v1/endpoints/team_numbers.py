"""Calls app: team & office numbers (colleagues, office line, drivers, suppliers). Owner / manager only.

  GET    /calls-app/team-numbers                  staff phones (from their accounts) + added numbers
  POST   /calls-app/team-numbers                  {number, label}: future calls with it are dropped (never stored)
  DELETE /calls-app/team-numbers?number=          remove an added number (staff phones go with the staff account)
  POST   /calls-app/calls/{call_id}/not-a-lead    {label}: a Calls-app OR IVR (office line) call. Adds its customer
                                                  number to the list AND deletes every call with it, from the Calls app
                                                  and the IVR; a person known only from those calls is erased whole,
                                                  anyone else keeps their record but leaves the leads: their enquiries are
                                                  typed vendor and the person "Vendor" (supplier) / "Other" (colleague,
                                                  office) unless a person already typed them as not a sale. Audited.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.services.authz_service import require_capability
from app.core.audit import append_audit
from app.core.database import get_db
from app.models.call import Call
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.mobile_device import NotALeadIn, TeamNumberIn
from app.services import team_numbers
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
    from app.models.call import CallDirection
    from app.services import phone_identity, team_number_cleanup
    from app.services.media_storage import delete_tenant_objects

    call = db.query(Call).filter_by(id=call_id, tenant_id=user.tenant_id).first()
    if call is None:
        raise HTTPException(status_code=404, detail="Call not found")
    if call.ivr_provider in ("manual", "upload"):
        raise HTTPException(status_code=422, detail="Calls logged or uploaded by hand can't be marked here.")
    # The customer's side: the caller of an inbound call, the number dialled on an outbound one (an IVR's outbound
    # from_number is the office line itself).
    raw = call.to_number if call.direction == CallDirection.OUTBOUND else call.from_number
    number = phone_identity.normalize(raw, phone_identity.region_for_tenant(db, user.tenant_id))
    if not number:
        raise HTTPException(status_code=422, detail="This call has no number.")
    ivr = call.ivr_provider != PROVIDER
    # Old IVR rows stored the office line as the caller (Jade's Mcube calls before 7 Nov): deleting the IVR calls "with" the
    # office line would delete every guest call filed under it. A Calls-app call with the office line (a forwarded call)
    # still goes on the list and loses its Calls-app calls; the IVR's own calls are left alone.
    office = team_number_cleanup.is_office_line(db, user.tenant_id, number)
    if ivr and office:
        raise HTTPException(status_code=422, detail="This call shows your office line instead of the caller, so it can't be marked here.")
    team_numbers.add(db, _tenant(db, user), number, body.label, user.id)
    out = team_number_cleanup.forget_number(db, user.tenant_id, number, body.label, actor=user, ivr=not office)
    append_audit(db, tenant_id=user.tenant_id, actor_user_id=user.id, action="team_numbers.calls_deleted",
                 target_type="team_number", target_id=number[-4:],
                 payload={"label": body.label, "calls": out["calls"], "people_erased": out["people"],
                          "people_kept": out["kept"], "from": "ivr" if ivr else PROVIDER})
    db.commit()
    delete_tenant_objects(user.tenant_id, out["files"])   # after commit: a rolled-back delete never loses files
    return {"deleted_calls": out["calls"], "erased_people": out["people"]}
