"""Work the system opens by itself (Phase 1 Step 6): the daily check of a house with guests in it, and the services that
fall due (by date or by km). Every job carries a source_key, so a second run of the beat, or two beats at once, never
makes a second job (uq_ops_jobs_source_key). A repeating service books its next one when it is marked done.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.ops import OpsSettings
from app.models.ops_files import OpsFile, OpsJob, OpsJobItem
from app.models.ops_fleet import OpsService
from app.models.property import Stay
from app.services import ops_money as money
from app.services import roster_service
from app.services.ops_trip_service import LIVE_STAY

SERVICE_LEAD_DAYS = 7
SERVICE_LEAD_KM = 500


def local_at(db: Session, tenant_id: str, day: date, at: time) -> datetime:
    """A wall-clock time in the workspace's timezone, as UTC."""
    return datetime.combine(day, at, tzinfo=roster_service.tenant_tz(db, tenant_id)).astimezone(UTC)


def _aware(v: datetime | None) -> datetime | None:
    return v if v is None or v.tzinfo else v.replace(tzinfo=UTC)


def _add_items(db: Session, tenant_id: str, job: OpsJob, checklist: list[dict] | None) -> None:
    seen: set[str] = set()
    for n, it in enumerate(checklist or []):
        label = str(it.get("label") or it.get("name") or "").strip()
        if not label:
            continue
        key = str(it.get("key") or f"s{n + 1}")[:40]
        if key in seen:
            continue
        seen.add(key)
        db.add(
            OpsJobItem(
                tenant_id=tenant_id,
                job_id=job.id,
                key=key,
                label=label[:200],
                critical=bool(it.get("critical")),
                source=it.get("source", "staff"),
                photo_required=bool(it.get("photo") or it.get("photo_required")),
                status="pending",
            )
        )


def _find(db: Session, tenant_id: str, source_key: str) -> OpsJob | None:
    return db.query(OpsJob).filter_by(tenant_id=tenant_id, source_key=source_key).first()


def _ensure_job(
    db: Session,
    tenant_id: str,
    *,
    source_key: str,
    kind: str,
    property_id: str | None,
    file_id: str | None = None,
    staff_id: str | None = None,
    due_at: datetime | None = None,
    title: str | None = None,
    note: str | None = None,
    checklist: list[dict] | None = None,
) -> tuple[OpsJob, bool]:
    """The job for this source_key, and whether this call made (or reopened) it. Safe to repeat and to race."""
    job = _find(db, tenant_id, source_key)
    if job is not None:
        if job.status == "cancelled":
            job.status, job.completed_at = "open", None
            job.due_at, job.staff_id = due_at, staff_id
            db.flush()
            return job, True
        return job, False
    job = OpsJob(
        tenant_id=tenant_id,
        file_id=file_id,
        property_id=property_id,
        kind=kind,
        staff_id=staff_id,
        due_at=due_at,
        status="open",
        title=title[:160] if title else None,
        note=note,
        source_key=source_key,
    )
    try:
        with db.begin_nested():
            db.add(job)
            db.flush()
            _add_items(db, tenant_id, job, checklist)
            db.flush()
    except IntegrityError:
        existing = _find(db, tenant_id, source_key)  # a parallel run won: use its row
        if existing is None:
            raise
        return existing, False
    return job, True


def spawn_daily_jobs(db: Session, tenant_id: str, today: date, *, now: datetime | None = None) -> int:
    """One "Daily check" per house with guests in it today. Off until the business turns automatic work on."""
    s = db.query(OpsSettings).filter_by(tenant_id=tenant_id).first()
    if s is None or not s.auto_work_on:
        return 0
    n = 0
    rows = (
        db.query(OpsFile, Stay)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .filter(
            OpsFile.tenant_id == tenant_id,
            OpsFile.state.notin_(("closed", "cancelled")),
            Stay.status.in_(LIVE_STAY),
            Stay.check_in <= today,
            Stay.check_out > today,
        )
        .order_by(Stay.check_in)
    )
    for f, stay in rows:
        if s.auto_work_from is not None and stay.check_in < s.auto_work_from:
            continue
        d = money.details(f)
        _, made = _ensure_job(
            db,
            tenant_id,
            source_key=f"daily:{stay.property_id}:{today.isoformat()}",
            kind="daily",
            property_id=stay.property_id,
            file_id=f.id,
            staff_id=getattr(d, "caretaker_staff_id", None) or getattr(d, "driver_staff_id", None),
            due_at=local_at(db, tenant_id, today, time(11, 0)),
            title="Daily check",
        )
        n += made
    return n


def spawn_due_services(db: Session, tenant_id: str, today: date) -> int:
    """A job for each open service that is due within 7 days or 500 km."""
    from app.services import ops_fleet_service as fleet

    n = 0
    km_cache: dict[str, int | None] = {}
    for svc in db.query(OpsService).filter_by(tenant_id=tenant_id, status="open"):
        if svc.property_id not in km_cache:
            km_cache[svc.property_id] = fleet.vehicle_km(db, tenant_id, svc.property_id)
        km = km_cache[svc.property_id]
        by_date = svc.due_on is not None and svc.due_on <= today + timedelta(days=SERVICE_LEAD_DAYS)
        by_km = svc.due_km is not None and km is not None and km >= svc.due_km - SERVICE_LEAD_KM
        if not (by_date or by_km):
            continue
        day = svc.due_on or today
        _, made = _ensure_job(
            db,
            tenant_id,
            source_key=f"service:{svc.id}:{day.isoformat()}:{svc.due_km or 0}",
            kind="service",
            property_id=svc.property_id,
            staff_id=svc.staff_id,
            due_at=local_at(db, tenant_id, day, time(10, 0)),
            title=svc.name,
            checklist=svc.checklist or [],
        )
        n += made
    return n


def reschedule_repeating_service(
    db: Session, svc: OpsService, *, done_on: date, done_km: int | None, actor_id: str | None = None
) -> OpsService | None:
    """A service that repeats (every N days and/or km) opens its next one when this one is done."""
    if not (svc.repeat_days or svc.repeat_km):
        return None
    due_on = done_on + timedelta(days=svc.repeat_days) if svc.repeat_days else None
    due_km = (done_km or 0) + svc.repeat_km if svc.repeat_km and done_km is not None else None
    if due_on is None and due_km is None:
        return None
    twin = db.query(OpsService).filter_by(
        tenant_id=svc.tenant_id, property_id=svc.property_id, name=svc.name, status="open", due_on=due_on, due_km=due_km
    )
    if twin.first() is not None:
        return None
    nxt = OpsService(
        tenant_id=svc.tenant_id,
        property_id=svc.property_id,
        name=svc.name,
        due_on=due_on,
        due_km=due_km,
        status="open",
        repeat_days=svc.repeat_days,
        repeat_km=svc.repeat_km,
        staff_id=svc.staff_id,
        checklist=svc.checklist,
        created_by=actor_id,
    )
    db.add(nxt)
    db.flush()
    return nxt


def sync_tenant_jobs(db: Session, tenant_id: str, today: date | None = None) -> dict:
    if today is None:
        from app.services.booking_agenda_service import tenant_today

        today = tenant_today(db, tenant_id)
    return {"daily": spawn_daily_jobs(db, tenant_id, today), "services": spawn_due_services(db, tenant_id, today)}
