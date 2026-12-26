"""Turnover cleans and readiness (Phase 1 Step 6): the clean after a check-out, timed against the next arrival, the "cleaned
or not" line on the next guest's readiness, and the one open readiness list a booking may have."""

from __future__ import annotations

from datetime import datetime, time, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.ops import OpsSettings, StaffProfile
from app.models.ops_files import OpsFile, OpsJob
from app.models.property import Stay
from app.services import ops_jobs
from app.services import ops_money as money
from app.services import ops_trip_service as trips

CLEAN_KINDS = ("clean_after", "turnover", "cleaning")
DEFAULT_ARRIVAL = time(14, 0)


def buffer_hours(db: Session, tenant_id: str, pack: str) -> int:
    s = db.query(OpsSettings).filter_by(tenant_id=tenant_id).first()
    v = (s.rules or {}).get("clean_buffer_hours") if s else None
    if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0:
        return int(v)
    return 3 if pack == "caravan_rv" else 1


def _arrival(db: Session, tenant_id: str, nxt: Stay) -> datetime:
    at = DEFAULT_ARRIVAL
    if nxt.check_in_time:
        try:
            h, m = nxt.check_in_time.split(":")[:2]
            at = time(int(h), int(m))
        except ValueError:
            pass
    return ops_jobs.local_at(db, tenant_id, nxt.check_in, at)


def schedule_clean_after(db: Session, f: OpsFile, *, actor_id: str | None = None) -> dict:
    """The clean after a check-out. A guest arriving the same day makes it due `buffer` hours before they come."""
    stay = money.stay_of(db, f)
    nxt = (
        db.query(Stay)
        .filter(
            Stay.tenant_id == f.tenant_id,
            Stay.property_id == stay.property_id,
            Stay.id != stay.id,
            Stay.status.in_(trips.LIVE_STAY),
            Stay.check_in >= stay.check_out,
        )
        .order_by(Stay.check_in)
        .first()
    )
    same_day = nxt is not None and nxt.check_in == stay.check_out
    if same_day:
        due = _arrival(db, f.tenant_id, nxt) - timedelta(hours=buffer_hours(db, f.tenant_id, f.pack))
        title = "Turnover clean (same-day arrival)"
    else:
        due = ops_jobs.local_at(db, f.tenant_id, stay.check_out + timedelta(days=1), time(11, 0))
        title = "Turnover clean"
    d = money.details(f)
    job, _ = ops_jobs._ensure_job(
        db,
        f.tenant_id,
        source_key=f"clean_after:{stay.id}:{stay.property_id}",
        kind="clean_after",
        property_id=stay.property_id,
        file_id=f.id,
        staff_id=getattr(d, "cleaner_staff_id", None) or getattr(d, "helper_staff_id", None),
        due_at=due,
        title=title,
        note="High priority: the next guest arrives today." if same_day else None,
    )
    return {"job_id": job.id, "due_at": ops_jobs._aware(job.due_at).isoformat(), "same_day": same_day, "priority": "high" if same_day else "normal", "same_day_turnover": same_day}


def latest_clean_status(db: Session, tenant_id: str, property_id: str) -> dict:
    """The last finished clean of this place, for the next guest's readiness list (information, never a block)."""
    j = (
        db.query(OpsJob)
        .filter(
            OpsJob.tenant_id == tenant_id,
            OpsJob.property_id == property_id,
            OpsJob.kind.in_(CLEAN_KINDS),
            OpsJob.status == "done",
        )
        .order_by(OpsJob.completed_at.desc())
        .first()
    )
    if j is None:
        return {"cleaned": False, "at": None, "by": None}
    name = None
    if j.finished_by_staff_id or j.staff_id:
        name = db.query(StaffProfile.name).filter_by(id=j.finished_by_staff_id or j.staff_id, tenant_id=tenant_id).scalar()
    at = ops_jobs._aware(j.completed_at)
    return {"cleaned": True, "at": at.isoformat() if at else None, "by": name}


def ensure_readiness_job(db: Session, f: OpsFile, property_id: str | None) -> OpsJob:
    """A booking has at most one open readiness list (uq_ops_jobs_open_checklist)."""

    def open_one() -> OpsJob | None:
        return db.query(OpsJob).filter_by(tenant_id=f.tenant_id, file_id=f.id, kind="readiness", status="open").first()

    job = open_one()
    if job is not None:
        return job
    try:
        with db.begin_nested():
            return trips._open_job(db, f, "readiness", property_id)
    except IntegrityError:
        job = open_one()
        if job is None:
            raise
        return job
