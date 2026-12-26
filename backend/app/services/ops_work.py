"""The day's work outside a guest's request (Operations > Jobs and Checklists): tickets the team raised, cleaning and
turnovers, and every open checklist (before arrival, during the day, after check-out), each given to one person.

Tickets are ops_items (alerts and escalation: ops_escalation_service). Checklists are ops_jobs + ops_job_items. A
booking's own checklists (file_id set) keep their rules in ops_stay_service / ops_trip_service: a tick goes through them,
so "ready" still moves the booking on. Work without a booking (file_id NULL) lives here.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.ops import OpsItem, StaffProfile
from app.models.ops_files import OpsFile, OpsJob, OpsJobItem
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.services import ops_pack_catalog as packs
from app.services import ops_pack_seed, ops_requests, ops_stay_service, roster_service
from app.services import ops_escalation_service as esc
from app.services import ops_trip_service as trips
from app.services.booking_agenda_service import tenant_today
from app.services.guest_ops_tickets import LIVE

# Which part of a booking a checklist belongs to. "cleaning" is the mid-stay clean; it has no lines, only done or not.
PHASE = {
    "readiness": "before", "daily": "during", "cleaning": "during", "return": "after", "inspection": "after", "turnover": "after",
    "clean_after": "after", "service": "during", "call": "during", "found": "during",
}
NEW_KINDS = ("daily", "turnover", "cleaning", "found", "call")  # what a person can start by hand; the others open with the booking
DUTY = {"daily": "housekeeping", "turnover": "housekeeping", "cleaning": "housekeeping", "found": "housekeeping", "call": "front_desk"}


BEFORE_ANY = tuple({*ops_stay_service.BEFORE_WELCOME, *trips.BEFORE_ROAD})


def _aware(v: datetime | None) -> datetime | None:
    return v if v is None or v.tzinfo else v.replace(tzinfo=UTC)


def _iso(v: datetime | None) -> str | None:
    v = _aware(v)
    return v.isoformat() if v else None


def pack_of(db: Session, tenant_id: str) -> str:
    tenant = db.get(Tenant, tenant_id)
    pack = packs.pack_for_business_type(tenant.business_type if tenant else None)
    if pack is None:
        raise HTTPException(status_code=409, detail="Choose your type of business in Settings > Workspace first.")
    return pack


def _name(kind: str, names: dict[str, str]) -> str:
    return names.get(kind) or ("Cleaning" if kind == "cleaning" else kind.replace("_", " ").capitalize())


def _names(db: Session, tenant_id: str) -> dict[str, str]:
    pack = pack_of(db, tenant_id)
    return {k: ops_pack_seed.current_name(db, tenant_id, pack, k) for k in packs.get(pack)["checklists"]}


def _views(db: Session, tenant_id: str, jobs: list[OpsJob]) -> list[dict]:
    """Every job with its lines, its unit, guest and person. One query per table."""
    ids = [j.id for j in jobs] or ["-"]
    lines: dict[str, list[OpsJobItem]] = {}
    for i in db.query(OpsJobItem).filter(OpsJobItem.tenant_id == tenant_id, OpsJobItem.job_id.in_(ids)):
        lines.setdefault(i.job_id, []).append(i)
    order = ops_pack_seed.line_order(db, tenant_id, {j.template_id for j in jobs if j.template_id})
    units = {p.id: p.name for p in db.query(Property.id, Property.name).filter(Property.tenant_id == tenant_id)}
    people = {s.id: s.name for s in db.query(StaffProfile.id, StaffProfile.name).filter(StaffProfile.tenant_id == tenant_id)}
    files = {
        f.id: (f, s)
        for f, s in db.query(OpsFile, Stay)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .filter(OpsFile.tenant_id == tenant_id, OpsFile.id.in_([j.file_id for j in jobs if j.file_id] or ["-"]))
    }
    names, now = _names(db, tenant_id), datetime.now(UTC)
    out = []
    for j in jobs:
        rank = order.get(j.template_id, {})
        rows = sorted(lines.get(j.id, []), key=lambda i: (rank.get(i.key, len(rank)), i.key))
        f, stay = files.get(j.file_id, (None, None))
        due = _aware(j.due_at)
        out.append(
            {
                "id": j.id,
                "kind": j.kind,
                "title": j.title,
                "note": j.note,
                "source_key": j.source_key,
                "name": _name(j.kind, names),
                "phase": PHASE.get(j.kind, "during"),
                "file_id": j.file_id,
                "stay_id": stay.id if stay else None,
                "guest": stay.guest.name if stay and stay.guest else None,
                "check_in": stay.check_in.isoformat() if stay else None,
                "check_out": stay.check_out.isoformat() if stay else None,
                "unit": units.get(j.property_id) or units.get(stay.property_id if stay else None),
                "property_id": j.property_id,
                "helper": {"name": people[j.staff_id], "staff_id": j.staff_id} if j.staff_id in people else None,
                "due_at": _iso(j.due_at),
                "late": bool(j.status == "open" and due and due < now),
                "status": j.status,
                "completed_at": _iso(j.completed_at),
                "done": sum(1 for i in rows if i.status == "green"),
                "total": len(rows),
                "must_left": sum(1 for i in rows if i.critical and i.status != "green"),
                "problems": sum(1 for i in rows if i.status == "red"),
                "items": [
                    {
                        "key": i.key,
                        "label": i.label,
                        "critical": i.critical,
                        "source": i.source,
                        "status": i.status,
                        "note": i.note,
                        "photo": ops_requests.photo_url(i.photo_key),
                        "by": people.get(i.set_by_staff_id),
                        "at": _iso(i.set_at),
                    }
                    for i in rows
                ],
            }
        )
    return out


def jobs_for(db: Session, tenant_id: str, today: date, days: int = 7, only: str | None = None) -> list[dict]:
    """Checklists and cleans that matter now: open ones of bookings arriving in the next days, staying or just over; open
    ones without a booking; and what was finished today."""
    tz = roster_service.tenant_tz(db, tenant_id)
    start = datetime.combine(today, time(0), tzinfo=tz).astimezone(UTC)
    rows = (
        db.query(OpsJob, OpsFile, Stay)
        .outerjoin(OpsFile, OpsFile.id == OpsJob.file_id)
        .outerjoin(Stay, Stay.id == OpsFile.stay_id)
        .filter(
            OpsJob.tenant_id == tenant_id,
            OpsJob.staff_id == only if only else True,
            OpsJob.kind.in_(PHASE),  # what to pack for a paid extra ("addons") is on the Extras screen
            or_(
                (OpsJob.status == "done") & (OpsJob.completed_at >= start),
                (OpsJob.status == "open") & OpsJob.file_id.is_(None),
                # A booking's list stays "open" for ever: only live bookings, and only while the list can still be ticked.
                (OpsJob.status == "open")
                & (OpsFile.state.notin_(("closed", "cancelled")) | (OpsJob.kind == "clean_after"))  # the clean outlives the file
                & (Stay.status != "cancelled")
                & or_(OpsJob.kind != "readiness", OpsFile.state.in_(BEFORE_ANY) & (Stay.check_in <= today + timedelta(days=days)))
                & or_(OpsJob.kind != "inspection", OpsFile.state == "checked_out"),
            ),
        )
        .order_by(OpsJob.due_at, OpsJob.created_at)
        .limit(500)
        .all()
    )
    keep = []
    for j, f, stay in rows:
        if j.status == "open":
            # Before arrival: only until the guest is here (the booking's own rule locks it then).
            if f is not None and j.kind == "readiness" and not _before(f):
                continue
            if f is None and j.due_at and _aware(j.due_at).astimezone(tz).date() > today + timedelta(days=days):
                continue
        keep.append(j)
    if not keep:
        return []
    # Soonest first: its own time, else the day the guest comes (or left, for the lists after a stay).
    return sorted(_views(db, tenant_id, keep), key=lambda v: v["due_at"] or v["check_out" if v["phase"] == "after" else "check_in"] or "9")


def _before(f: OpsFile) -> bool:
    return f.state in (ops_stay_service.BEFORE_WELCOME if packs.is_stay(f.pack) else trips.BEFORE_ROAD)


def tickets(db: Session, tenant_id: str, today: date) -> list[dict]:
    """Issues the team raised (a guest's own request is on the Live screen): live ones, then what was closed today."""
    tz = roster_service.tenant_tz(db, tenant_id)
    start = datetime.combine(today, time(0), tzinfo=tz).astimezone(UTC)
    q = db.query(OpsItem).filter(OpsItem.tenant_id == tenant_id, OpsItem.source.notin_(esc.GUEST_SOURCES))
    q = q.filter(OpsItem.source_ref.is_(None) | ~OpsItem.source_ref.like("gao-paid:%"))  # a paid extra: the Extras screen
    live = q.filter(OpsItem.status.in_(LIVE)).order_by(OpsItem.created_at.desc()).limit(200).all()
    done = q.filter(OpsItem.status == "resolved", OpsItem.resolved_at >= start).order_by(OpsItem.resolved_at.desc()).limit(30).all()
    units = {p.id: p.name for p in db.query(Property.id, Property.name).filter(Property.tenant_id == tenant_id)}
    batch = ops_requests.Batch(db, tenant_id, [*live, *done])
    now, out = datetime.now(UTC), []
    for i in [*live, *done]:
        late = _aware(i.ack_due_at if i.status == "open" else i.resolve_due_at)
        out.append(
            {
                "id": i.id,
                "title": i.title,
                "summary": i.summary,
                "category": i.category,
                "severity": i.severity,
                "duty": i.duty,
                "unit": units.get(i.property_id),
                "property_id": i.property_id,
                "stage": {"open": "new", "resolved": "done"}.get(i.status, "doing"),
                "helper": ops_requests.holder(db, i),
                "ringing": batch.ring.get(i.id, []) if i.status == "open" and i.dispatched_step is not None else [],
                "step": i.current_step,
                "late": bool(i.status != "resolved" and late and late < now),
                "created_at": _iso(i.created_at),
                "done_at": _iso(i.resolved_at),
            }
        )
    return out


def mine(db: Session, staff: StaffProfile, today: date) -> list[dict]:
    """The lists and cleans given to this person (staff phone): open ones, and what was finished today. No guest surname."""
    rows = jobs_for(db, staff.tenant_id, today, only=staff.id)
    return [{**j, "guest": ops_requests.first(j["guest"]), "stay_id": None, "file_id": None, "booked": bool(j["file_id"])} for j in rows]


def get(db: Session, tenant_id: str, job_id: str) -> OpsJob:
    job = db.query(OpsJob).filter_by(id=job_id, tenant_id=tenant_id).first()
    if job is None:
        raise HTTPException(status_code=404, detail="We could not find this checklist.")
    return job


def view(db: Session, job: OpsJob) -> dict:
    return _views(db, job.tenant_id, [job])[0]


def start(db: Session, tenant_id: str, kind: str, property_id: str, staff_id: str | None, day: date, at: time) -> OpsJob:
    """A round, a turnover or a clean for one place, with the business's own list. The same one twice a day: 409."""
    due = datetime.combine(day, at, tzinfo=roster_service.tenant_tz(db, tenant_id)).astimezone(UTC)
    for j in db.query(OpsJob).filter_by(tenant_id=tenant_id, property_id=property_id, kind=kind, status="open", file_id=None):
        if _aware(j.due_at) == due:
            raise HTTPException(status_code=409, detail="This is already planned for that time.")
    job = OpsJob(tenant_id=tenant_id, property_id=property_id, kind=kind, staff_id=staff_id, due_at=due, status="open")
    db.add(job)
    db.flush()
    if kind != "cleaning":
        t = ops_pack_seed.template(db, tenant_id, pack_of(db, tenant_id), kind, property_id)
        job.template_id = t.id
        for it in t.items:
            db.add(
                OpsJobItem(
                    tenant_id=tenant_id,
                    job_id=job.id,
                    key=it["key"],
                    label=it["label"],
                    critical=bool(it["critical"]),
                    source=it.get("source", "staff"),
                    photo_required=bool(it.get("photo")),
                    status="pending",
                )
            )
    db.flush()
    return job


def record_found_item(
    db: Session,
    tenant_id: str,
    *,
    property_id: str,
    title: str,
    file_id: str | None = None,
    stay_id: str | None = None,
    note: str | None = None,
    staff_id: str | None = None,
    actor_user_id: str | None = None,
    source_ref: str | None = None,
) -> OpsJob:
    """Lost and found: something a guest left. One job with three lines, until it is given back."""
    from app.services import ops_jobs

    if file_id is None and stay_id is not None:
        if db.query(Stay.id).filter_by(id=stay_id, tenant_id=tenant_id).first() is None:
            raise HTTPException(status_code=404, detail="We could not find this booking.")
        f = db.query(OpsFile).filter_by(tenant_id=tenant_id, stay_id=stay_id).first()
        file_id = f.id if f else None
    elif file_id is not None and db.query(OpsFile.id).filter_by(id=file_id, tenant_id=tenant_id).first() is None:
        raise HTTPException(status_code=404, detail="We could not find this booking.")
    job, _ = ops_jobs._ensure_job(
        db,
        tenant_id,
        source_key=f"found:{source_ref or uuid.uuid4().hex[:16]}",
        kind="found",
        property_id=property_id,
        file_id=file_id,
        staff_id=staff_id,
        due_at=datetime.now(UTC),
        title=title,
        note=note,
        checklist=[
            {"key": "where_found", "label": "Where found & photo", "critical": True, "photo": True},
            {"key": "kept_where", "label": "Where kept", "critical": True},
            {"key": "returned_to", "label": "Given back to guest", "critical": False},
        ],
    )
    return job


def listing(db: Session, tenant_id: str, kind: str, statuses: tuple[str, ...], limit: int = 100) -> list[dict]:
    rows = (
        db.query(OpsJob)
        .filter(OpsJob.tenant_id == tenant_id, OpsJob.kind == kind, OpsJob.status.in_(statuses))
        .order_by(OpsJob.created_at.desc())
        .limit(limit)
        .all()
    )
    return _views(db, tenant_id, rows) if rows else []


def give(db: Session, job: OpsJob, staff: StaffProfile | None) -> None:
    if job.status != "open":
        raise HTTPException(status_code=409, detail="This is already finished.")
    job.staff_id = staff.id if staff else None
    db.flush()


def tick(db: Session, job: OpsJob, key: str, status: str, note: str | None, *, user_id=None, staff_id=None) -> None:
    """One line: green, red (with what is wrong) or back to pending. A booking's own list goes through its rules."""
    if job.status != "open":
        raise HTTPException(status_code=409, detail="This list is already finished.")
    item = db.query(OpsJobItem).filter_by(tenant_id=job.tenant_id, job_id=job.id, key=key).first()
    if item is None:
        raise HTTPException(status_code=404, detail="We could not find this line.")
    if item.source == "system":
        raise HTTPException(status_code=409, detail="HAIP fills this line in from the booking.")
    f = db.get(OpsFile, job.file_id) if job.file_id else None
    if f is not None and job.kind == "readiness":
        service = ops_stay_service if packs.is_stay(f.pack) else trips
        service.set_item(db, f, key, status, note, user_id=user_id, staff_id=staff_id)
    elif f is not None and job.kind == "inspection":
        ops_stay_service.set_item(db, f, key, status, note, user_id=user_id, staff_id=staff_id)
    else:
        trips._set(item, status, note, user_id, staff_id)
    db.flush()


def tell_office(db: Session, job: OpsJob, key: str, note: str | None, staff: StaffProfile) -> list[str]:
    """A staff member marked a line as a problem on their phone: an issue for the ops manager, once while it is open."""
    line = db.query(OpsJobItem).filter_by(tenant_id=job.tenant_id, job_id=job.id, key=key).one()
    ref, v = f"line:{line.id}", view(db, job)
    mine = db.query(OpsItem.id).filter(OpsItem.tenant_id == job.tenant_id, OpsItem.source_ref.like(f"{ref}:%"))
    if mine.filter(OpsItem.status.in_(LIVE)).first():
        return []
    _, sends = esc.create_item(
        db,
        job.tenant_id,
        title=(note or line.label)[:200],
        summary=f"{line.label}. From {staff.name}, {v['name']}"[:500],
        kind="incident",
        category="other",
        severity="high" if line.critical else "normal",
        duty="ops_manager",
        property_id=job.property_id or (_stay_of(db, job).property_id if job.file_id else None),
        source="staff",
        source_ref=f"{ref}:{mine.count() + 1}",
    )
    return sends


def _stay_of(db: Session, job: OpsJob) -> Stay:
    return db.query(Stay).join(OpsFile, OpsFile.stay_id == Stay.id).filter(OpsFile.id == job.file_id).one()


def finish(db: Session, job: OpsJob, *, user_id=None, staff_id=None) -> None:
    """Done. A list with a must-do line still open cannot be finished; a booking's before-arrival and check-out lists are
    finished by the booking itself (welcome, settle)."""
    if job.status != "open":
        raise HTTPException(status_code=409, detail="This is already finished.")
    if job.file_id and job.kind == "cleaning":
        ops_stay_service.finish_cleaning(db, db.get(OpsFile, job.file_id), job.id, actor_id=user_id, staff_id=staff_id)
        return
    if job.file_id:
        raise HTTPException(status_code=409, detail="Tick the lines here, then move the booking on from its file.")
    left = db.query(OpsJobItem).filter_by(tenant_id=job.tenant_id, job_id=job.id, critical=True).filter(OpsJobItem.status != "green")
    n = left.count()
    if n:
        raise HTTPException(status_code=409, detail=f"{n} must-do {'line is' if n == 1 else 'lines are'} still open.")
    job.status, job.completed_at = "done", datetime.now(UTC)
    db.flush()


def cancel(db: Session, job: OpsJob) -> None:
    if job.file_id or job.status != "open":
        raise HTTPException(status_code=409, detail="Only an open job without a booking can be removed.")
    job.status = "cancelled"
    db.flush()


def work(db: Session, tenant_id: str) -> dict:
    today = tenant_today(db, tenant_id)
    names = _names(db, tenant_id)
    return {
        "today": today.isoformat(),
        "jobs": jobs_for(db, tenant_id, today),
        "tickets": tickets(db, tenant_id, today),
        "units": [
            {"id": i, "name": n}
            for i, n in db.query(Property.id, Property.name).filter_by(tenant_id=tenant_id).order_by(Property.name)
        ],
        "kinds": [{"kind": k, "name": _name(k, names), "phase": PHASE[k]} for k in NEW_KINDS if k == "cleaning" or k in names],
    }
