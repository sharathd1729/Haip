"""Operations > Jobs and Checklists (services/ops_work.py).

  GET    /ops/work                          tickets the team raised, checklists and cleans, places, what can be started
  POST   /ops/jobs                          start a daily round, a clean between guests or a cleaning
  GET    /ops/jobs/{id}
  POST   /ops/jobs/{id}/give {staff_id}     null = nobody
  PUT    /ops/jobs/{id}/items/{key}         {status: green | red | pending, note}
  POST   /ops/jobs/{id}/done                409 while a must-do line is open
  DELETE /ops/jobs/{id}                     only one that belongs to no booking
  POST   /ops/items/{id}/give {staff_id}    a ticket: that person is alerted

Reads need ops.read, the rest ops.write.
"""

from datetime import date, time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.database import get_db
from app.models.ops import OpsItem
from app.models.ops_files import OpsJob
from app.models.property import Property
from app.models.user import User
from app.schemas.guest_app import AssignIn, LineIn
from app.services import ops_requests, ops_work, staff_service
from app.services import ops_escalation_service as esc
from app.services.authz_service import require_capability
from app.services.booking_agenda_service import tenant_today
from app.workers.tasks.ops_escalation import queue_delivery, queue_list_given

router = APIRouter(prefix="/ops", tags=["operations"])
_read = require_capability("ops.read", "ops.manage")
_write = require_capability("ops.write", "ops.manage")


class JobIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["daily", "turnover", "cleaning"]
    property_id: str
    staff_id: str | None = None
    day: date
    time: time


class FoundIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    property_id: str
    title: str = Field(min_length=1, max_length=160)
    file_id: str | None = None
    stay_id: str | None = None
    note: str | None = Field(default=None, max_length=500)
    staff_id: str | None = None


class GiveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    staff_id: str | None = None


def _done(db: Session, user: User, job: OpsJob, action: str, payload: dict | None = None) -> dict:
    append_audit(
        db,
        tenant_id=user.tenant_id,
        actor_user_id=user.id,
        action=f"ops.job.{action}",
        target_type="ops_job",
        target_id=job.id,
        payload={"kind": job.kind, **(payload or {})},
    )
    db.commit()
    return ops_work.view(db, job)


def _told(db: Session, staff_id: str | None) -> bool:
    """Their phone page has alerts on. Otherwise the list waits on their page and somebody has to tell them."""
    return bool(staff_id) and esc._staff_has_push(db, staff_id)


@router.get("/work")
def work(user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_work.work(db, user.tenant_id)


@router.post("/found", status_code=201)
def log_found(body: FoundIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    if db.query(Property.id).filter_by(id=body.property_id, tenant_id=user.tenant_id).first() is None:
        raise HTTPException(status_code=404, detail="We could not find this place.")
    if body.staff_id:
        staff_service.get_staff(db, user.tenant_id, body.staff_id)
    job = ops_work.record_found_item(
        db, user.tenant_id, property_id=body.property_id, title=body.title.strip(), file_id=body.file_id,
        stay_id=body.stay_id, note=body.note, staff_id=body.staff_id, actor_user_id=user.id,
    )
    return _done(db, user, job, "found_logged")


@router.get("/found")
def found_items(user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_work.listing(db, user.tenant_id, "found", ("open", "done"))


@router.get("/calls")
def call_list(status: Literal["open", "done"] = "open", user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_work.listing(db, user.tenant_id, "call", (status,))


@router.post("/jobs", status_code=201)
def start(body: JobIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    if db.query(Property.id).filter_by(id=body.property_id, tenant_id=user.tenant_id).first() is None:
        raise HTTPException(status_code=422, detail="Choose one of your places.")
    if body.day < tenant_today(db, user.tenant_id):
        raise HTTPException(status_code=422, detail="Choose today or a later day.")
    if body.staff_id:
        staff_service.get_staff(db, user.tenant_id, body.staff_id)
    job = ops_work.start(db, user.tenant_id, body.kind, body.property_id, body.staff_id, body.day, body.time)
    out = _done(db, user, job, "started")
    queue_list_given(user.tenant_id, job.id, body.staff_id)
    return {**out, "told": _told(db, body.staff_id)}


@router.get("/jobs/{job_id}")
def one(job_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_work.view(db, ops_work.get(db, user.tenant_id, job_id))


@router.post("/jobs/{job_id}/give")
def give(job_id: str, body: GiveIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    job = ops_work.get(db, user.tenant_id, job_id)
    ops_work.give(db, job, staff_service.get_staff(db, user.tenant_id, body.staff_id) if body.staff_id else None)
    out = _done(db, user, job, "given", {"staff_id": body.staff_id})
    queue_list_given(user.tenant_id, job.id, body.staff_id)
    return {**out, "told": _told(db, body.staff_id)}


@router.put("/jobs/{job_id}/items/{key}")
def tick(job_id: str, key: str, body: LineIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    job = ops_work.get(db, user.tenant_id, job_id)
    ops_work.tick(db, job, key, body.status, body.note, user_id=user.id)
    return _done(db, user, job, "ticked", {"line": key, "status": body.status})


@router.post("/jobs/{job_id}/done")
def finish(job_id: str, user: User = Depends(_write), db: Session = Depends(get_db)):
    job = ops_work.get(db, user.tenant_id, job_id)
    ops_work.finish(db, job, user_id=user.id)
    return _done(db, user, job, "done")


@router.delete("/jobs/{job_id}")
def cancel(job_id: str, user: User = Depends(_write), db: Session = Depends(get_db)):
    job = ops_work.get(db, user.tenant_id, job_id)
    ops_work.cancel(db, job)
    return _done(db, user, job, "cancelled")


@router.post("/items/{item_id}/give")
def give_ticket(item_id: str, body: AssignIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    item = db.query(OpsItem).filter_by(id=item_id, tenant_id=user.tenant_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="We could not find this ticket.")
    staff = staff_service.get_staff(db, user.tenant_id, body.staff_id)
    sends = ops_requests.give_to(db, item, staff, user.id)
    append_audit(db, tenant_id=user.tenant_id, actor_user_id=user.id, action="ops.item.given", target_type="ops_item", target_id=item.id, payload={"staff_id": staff.id})
    db.commit()
    queue_delivery(user.tenant_id, sends)
    return {"ok": True}
