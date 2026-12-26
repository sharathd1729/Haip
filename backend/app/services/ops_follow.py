"""Booking-change follow sync & no-show lifecycle for OpsFile (Phase 1 Step 1, migration 239).

One idempotent entry point, ``follow_file(db, f)``, compares ``f.planned`` against the live ``Stay`` and ``f.details``:
  * First run (``planned is None``): records the snapshot silently (no events, no messages).
  * Cancelled before arrival: cancels file + open jobs (leaves money/paid extras alone).
  * Cancelled while in-house: never auto-closes; appends one timeline warning.
  * Reopened booking: restores the same file to its initial state and opens a fresh readiness checklist.
  * Date / time change: moves due_at on open checklists, reschedules unfinished cleaning jobs (keeps completed ones),
    ensures a single idempotent ``clean_after`` turnover job, and warns on crew overlaps without blocking the edit.
  * Unit change before arrival: cancels old readiness job, opens a fresh readiness job for the new unit, and drops
    ``ready`` back to ``preparing``.
  * Correction notices: at most one per ``crew_brief`` / ``guest_pretrip`` message with non-empty ``told``, gated on
    ``ops_settings.auto_work_on``.

``follow_file`` is the single code path that cancels or reopens an OpsFile.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import append_audit
from app.models.ops import OpsSettings
from app.models.ops_files import OpsFile, OpsJob
from app.models.ops_fleet import OpsAutoMessage
from app.models.property import Stay
from app.services import booking_agenda_service, ops_money as money, ops_pack_catalog as packs, roster_service

LIVE_STAY = ("confirmed", "checked_in", "checked_out")
_NO_SHOW_GRACE = timedelta(hours=3)
_CORRECTION_KINDS = ("crew_brief", "guest_pretrip")
_IN_HOUSE_CANCEL_NOTE = "Booking cancelled in HAIP while guest is here — confirm status"


def _now(now: datetime | None = None) -> datetime:
    now = now or datetime.now(UTC)
    return now if now.tzinfo else now.replace(tzinfo=UTC)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _parse_hhmm(hhmm: str | None, default: time) -> time:
    try:
        h, m = (hhmm or "").split(":")
        return time(int(h), int(m))
    except Exception:  # noqa: BLE001 -- bad/empty string falls back to default hour
        return default


def _local_dt(db: Session, tenant_id: str, d: date, hhmm: str | None, default: time) -> datetime:
    tz = roster_service.tenant_tz(db, tenant_id)
    return datetime.combine(d, _parse_hhmm(hhmm, default), tzinfo=tz).astimezone(UTC)


def _lock_file(db: Session, f: OpsFile) -> OpsFile:
    """Lock the OpsFile row on PostgreSQL; safe no-op on SQLite."""
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        locked = db.query(OpsFile).filter_by(id=f.id, tenant_id=f.tenant_id).with_for_update().first()
        if locked is not None:
            return locked
    return f


def _initial_state(f: OpsFile) -> str:
    return "handed_over" if f.pack == "caravan_rv" else "preparing"


def _snapshot(stay: Stay, f: OpsFile) -> dict:
    driver_id = (f.details or {}).get("driver_staff_id") or (f.details or {}).get("caretaker_staff_id")
    return {
        "unit": stay.property_id,
        "check_in": stay.check_in.isoformat() if stay.check_in else None,
        "check_out": stay.check_out.isoformat() if stay.check_out else None,
        "check_in_time": stay.check_in_time,
        "check_out_time": stay.check_out_time,
        "driver": driver_id,
        "crew_ids": sorted(money.crew_ids(f)),
    }


def _cancel_open_jobs(db: Session, f: OpsFile) -> int:
    rows = db.query(OpsJob).filter_by(tenant_id=f.tenant_id, file_id=f.id, status="open").all()
    for job in rows:
        job.status = "cancelled"
    return len(rows)


def _ensure_readiness(db: Session, f: OpsFile, property_id: str | None) -> OpsJob:
    from app.services import ops_trip_service as trips

    existing = (
        db.query(OpsJob)
        .filter_by(tenant_id=f.tenant_id, file_id=f.id, kind="readiness", status="open")
        .first()
    )
    if existing is not None:
        return existing
    return trips._open_job(db, f, "readiness", property_id)


def _ensure_clean_after(db: Session, f: OpsFile, stay: Stay, due_at: datetime) -> OpsJob | None:
    if not stay.check_out or not stay.property_id:
        return None
    key = f"clean_after:{stay.id}:{stay.property_id}"
    existing = db.query(OpsJob).filter_by(tenant_id=f.tenant_id, source_key=key).first()
    if existing is not None:
        if existing.status == "cancelled" and f.state != "cancelled" and not f.no_show_at:
            existing.status = "open"
        if existing.status == "open":
            existing.due_at = due_at
            existing.property_id = stay.property_id
        return existing
    cleaner = (f.details or {}).get("cleaner_staff_id") or (f.details or {}).get("helper_staff_id")
    job = OpsJob(
        tenant_id=f.tenant_id,
        file_id=f.id,
        property_id=stay.property_id,
        kind="clean_after",
        staff_id=cleaner,
        due_at=due_at,
        status="open",
        source_key=key,
        title="Clean after guest",
    )
    db.add(job)
    db.flush()
    return job


def _reschedule_cleaning(db: Session, f: OpsFile, stay: Stay) -> int:
    """Move unfinished mid-stay cleaning jobs onto the new stay window; keep completed ones untouched."""
    from app.services import ops_stay_service

    rule = ops_stay_service._clean_rule(f.pack)
    if rule is None or not stay.check_in or not stay.check_out:
        return 0
    min_nights, every = rule
    open_jobs = (
        db.query(OpsJob)
        .filter_by(tenant_id=f.tenant_id, file_id=f.id, kind="cleaning", status="open")
        .order_by(OpsJob.due_at)
        .all()
    )
    done_dates = {
        _aware(j.due_at).date()
        for j in db.query(OpsJob).filter_by(tenant_id=f.tenant_id, file_id=f.id, kind="cleaning", status="done")
        if j.due_at
    }
    nights = (stay.check_out - stay.check_in).days
    wanted: list[date] = []
    if nights >= min_nights:
        offset = every
        while offset < nights:
            d = stay.check_in + timedelta(days=offset)
            if d not in done_dates:
                wanted.append(d)
            offset += every

    changed = 0
    cleaner = (f.details or {}).get("cleaner_staff_id")
    for idx, d in enumerate(wanted):
        due = _local_dt(db, f.tenant_id, d, "11:00", time(11, 0))
        if idx < len(open_jobs):
            job = open_jobs[idx]
            if _aware(job.due_at) != due or job.property_id != stay.property_id:
                job.due_at = due
                job.property_id = stay.property_id
                changed += 1
        else:
            key = f"clean:{f.id}:{d.isoformat()}"
            prior = db.query(OpsJob).filter_by(tenant_id=f.tenant_id, source_key=key).first()
            if prior is not None:
                if prior.status == "cancelled":
                    prior.status = "open"
                    prior.due_at = due
                    prior.property_id = stay.property_id
                    changed += 1
            else:
                db.add(
                    OpsJob(
                        tenant_id=f.tenant_id,
                        file_id=f.id,
                        property_id=stay.property_id,
                        kind="cleaning",
                        staff_id=cleaner,
                        due_at=due,
                        status="open",
                        source_key=key,
                    )
                )
                changed += 1
    for extra in open_jobs[len(wanted) :]:
        extra.status = "cancelled"
        changed += 1
    db.flush()
    return changed


def _crew_clashes(db: Session, f: OpsFile, stay: Stay) -> list[str]:
    from app.services import ops_trip_service as trips

    crew = set(money.crew_ids(f))
    if not crew or not stay.check_in or not stay.check_out:
        return []
    others = (
        db.query(OpsFile, Stay)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .filter(
            OpsFile.tenant_id == f.tenant_id,
            OpsFile.id != f.id,
            OpsFile.state != "cancelled",
            OpsFile.no_show_at.is_(None),
            Stay.status.in_(LIVE_STAY),
            Stay.check_in <= stay.check_out,
            Stay.check_out >= stay.check_in,
        )
        .all()
    )
    clashes: list[str] = []
    for other_file, other_stay in others:
        if not trips._overlaps(stay, other_stay):
            continue
        shared = crew & set(money.crew_ids(other_file))
        if shared:
            clashes.append(f"Crew overlap with booking {other_stay.id}: {', '.join(sorted(shared))}")
    return clashes


def _handle_corrections(
    db: Session, f: OpsFile, snap: dict, now: datetime
) -> tuple[int, bool]:
    """Send at most one correction per crew_brief / guest_pretrip message when auto_work_on is True."""
    settings = db.query(OpsSettings).filter_by(tenant_id=f.tenant_id).first()
    auto_on = bool(settings and settings.auto_work_on)
    rows = (
        db.query(OpsAutoMessage)
        .filter(
            OpsAutoMessage.tenant_id == f.tenant_id,
            OpsAutoMessage.file_id == f.id,
            OpsAutoMessage.kind.in_(_CORRECTION_KINDS),
            OpsAutoMessage.status == "sent",
            OpsAutoMessage.told.isnot(None),
            OpsAutoMessage.corrected_at.is_(None),
        )
        .all()
    )
    pending = [
        m
        for m in rows
        if isinstance(m.told, dict)
        and m.told
        and any(m.told.get(k) != snap.get(k) for k in ("unit", "check_in_time", "driver"))
    ]
    if not pending:
        return 0, False
    if not auto_on:
        return 0, True
    for m in pending:
        m.told = {
            **(m.told or {}),
            "unit": snap["unit"],
            "check_in_time": snap["check_in_time"],
            "driver": snap["driver"],
        }
        m.corrected_at = now
        money.event(db, f, f"Correction noted for {m.kind} ({m.recipient})", auto=True)
    db.flush()
    return len(pending), False


def follow_file(
    db: Session,
    f: OpsFile,
    *,
    today: date | None = None,
    now: datetime | None = None,
) -> dict:
    """Compare ``f.planned`` with the live booking and reconcile jobs, state, and correction markers. Idempotent."""
    f = _lock_file(db, f)
    now = _now(now)
    stay = money.stay_of(db, f)
    snap = _snapshot(stay, f)
    out: dict = {
        "file_id": f.id,
        "initialized": False,
        "cancelled": False,
        "reopened": False,
        "unit_changed": False,
        "dates_changed": False,
        "jobs_moved": 0,
        "crew_clashes": [],
        "corrections_sent": 0,
        "correction_pending": False,
    }

    # First run: fill planned silently (no date/unit diff events, no messages), except still cancel if stay is cancelled.
    if f.planned is None:
        if stay.status == "cancelled" and f.state in packs.CANCELLABLE:
            f.state = "cancelled"
            _cancel_open_jobs(db, f)
            money.event(db, f, "Booking cancelled in HAIP", auto=True)
            out["cancelled"] = True
        f.planned = snap
        flag_modified(f, "planned")
        db.flush()
        out["initialized"] = True
        return out

    prev = dict(f.planned or {})

    # Booking cancelled.
    if stay.status == "cancelled":
        if f.state in packs.CANCELLABLE:
            f.state = "cancelled"
            _cancel_open_jobs(db, f)
            money.event(db, f, "Booking cancelled in HAIP", auto=True)
            out["cancelled"] = True
        elif f.dispatched_at is not None and f.state != "closed":
            from app.models.ops_files import OpsFileEvent

            already = (
                db.query(OpsFileEvent.id)
                .filter_by(tenant_id=f.tenant_id, file_id=f.id, text=_IN_HOUSE_CANCEL_NOTE)
                .first()
            )
            if already is None:
                money.event(db, f, _IN_HOUSE_CANCEL_NOTE, auto=True)
        f.planned = snap
        flag_modified(f, "planned")
        db.flush()
        return out

    # Booking reopened after cancellation.
    if f.state == "cancelled" and stay.status in LIVE_STAY:
        f.state = _initial_state(f)
        _ensure_readiness(db, f, stay.property_id)
        money.event(db, f, "Booking reopened in HAIP — fresh checklist opened", auto=True)
        out["reopened"] = True

    if f.no_show_at is not None or f.state == "closed":
        f.planned = snap
        flag_modified(f, "planned")
        db.flush()
        return out

    # Unit changed before arrival.
    unit_changed = prev.get("unit") != snap["unit"]
    if unit_changed and f.dispatched_at is None:
        old_jobs = (
            db.query(OpsJob)
            .filter_by(tenant_id=f.tenant_id, file_id=f.id, kind="readiness", status="open")
            .all()
        )
        for job in old_jobs:
            job.status = "cancelled"
        db.flush()
        _ensure_readiness(db, f, stay.property_id)
        if f.state == "ready":
            f.state = "preparing"
            money.event(db, f, "Unit changed — no longer ready", auto=True)
        else:
            money.event(db, f, "Unit changed — fresh checklist opened", auto=True)
        out["unit_changed"] = True

    # Dates or times changed.
    dates_changed = any(
        prev.get(k) != snap[k] for k in ("check_in", "check_out", "check_in_time", "check_out_time")
    )
    if dates_changed:
        out["dates_changed"] = True
        if stay.check_in:
            in_due = _local_dt(db, f.tenant_id, stay.check_in, stay.check_in_time, time(12, 0))
            for job in db.query(OpsJob).filter_by(
                tenant_id=f.tenant_id, file_id=f.id, kind="readiness", status="open"
            ):
                job.due_at = in_due
                out["jobs_moved"] += 1
        if stay.check_out:
            out_due = _local_dt(db, f.tenant_id, stay.check_out, stay.check_out_time, time(11, 0))
            for job in db.query(OpsJob).filter(
                OpsJob.tenant_id == f.tenant_id,
                OpsJob.file_id == f.id,
                OpsJob.kind.in_(("return", "inspection")),
                OpsJob.status == "open",
            ):
                job.due_at = out_due
                out["jobs_moved"] += 1
            _ensure_clean_after(db, f, stay, out_due)
        out["jobs_moved"] += _reschedule_cleaning(db, f, stay)
        money.event(db, f, "Booking dates or times updated — jobs adjusted", auto=True)

    if dates_changed or prev.get("crew_ids") != snap["crew_ids"]:
        clashes = _crew_clashes(db, f, stay)
        out["crew_clashes"] = clashes
        for c in clashes:
            money.event(db, f, c, auto=True)

    if unit_changed or prev.get("check_in_time") != snap["check_in_time"] or prev.get("driver") != snap["driver"]:
        sent, pending = _handle_corrections(db, f, snap, now)
        out["corrections_sent"] = sent
        out["correction_pending"] = pending

    f.planned = snap
    flag_modified(f, "planned")
    db.flush()
    return out


def mark_no_show(db: Session, f: OpsFile, actor_id: str, now: datetime | None = None) -> OpsFile:
    """Mark a booking as did-not-arrive (allowed only >= 3 h after arrival time and before dispatch/check-in)."""
    f = _lock_file(db, f)
    now = _now(now)
    if f.dispatched_at is not None:
        raise HTTPException(status_code=409, detail="Cannot mark no-show after check-in or dispatch.")
    if f.state == "cancelled":
        raise HTTPException(status_code=409, detail="This booking is already cancelled.")
    if f.no_show_at is not None:
        return f
    stay = money.stay_of(db, f)
    arrival = _local_dt(db, f.tenant_id, stay.check_in, stay.check_in_time, time(12, 0))
    if now < arrival + _NO_SHOW_GRACE:
        raise HTTPException(
            status_code=409,
            detail="No-show can only be marked 3 hours after the planned arrival time.",
        )
    f.no_show_at = now
    _cancel_open_jobs(db, f)
    money.event(db, f, "Guest marked as did not arrive — open jobs stopped", actor_id=actor_id)
    append_audit(
        db,
        tenant_id=f.tenant_id,
        actor_user_id=actor_id,
        action="ops.file.no_show",
        target_type="ops_file",
        target_id=f.id,
        payload={"stay_id": f.stay_id},
    )
    db.flush()
    return f


def undo_no_show(db: Session, f: OpsFile, actor_id: str, now: datetime | None = None) -> OpsFile:
    """Undo a no-show mark and reconcile the file back against the live booking."""
    f = _lock_file(db, f)
    if f.no_show_at is None:
        return f
    f.no_show_at = None
    money.event(db, f, "No-show undone — file active again", actor_id=actor_id)
    append_audit(
        db,
        tenant_id=f.tenant_id,
        actor_user_id=actor_id,
        action="ops.file.no_show_undone",
        target_type="ops_file",
        target_id=f.id,
        payload={"stay_id": f.stay_id},
    )
    db.flush()
    follow_file(db, f, now=now)
    return f


def sync_all_files(db: Session, tenant_id: str, today: date | None = None) -> dict:
    """Create files for live bookings that lack one and run ``follow_file`` on active / cancellable / cancelled files."""
    from app.services import ops_trip_service as trips

    today = today or booking_agenda_service.tenant_today(db, tenant_id)
    created = cancelled = reopened = followed = 0
    have = {sid for (sid,) in db.query(OpsFile.stay_id).filter(OpsFile.tenant_id == tenant_id)}
    for stay in db.query(Stay).filter(
        Stay.tenant_id == tenant_id, Stay.status.in_(LIVE_STAY), Stay.check_out >= today
    ):
        if stay.id not in have and trips.ensure_file(db, tenant_id, stay) is not None:
            created += 1
    files = (
        db.query(OpsFile)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .filter(
            OpsFile.tenant_id == tenant_id,
            or_(
                OpsFile.state.in_(packs.CANCELLABLE),
                Stay.status == "cancelled",
                OpsFile.state == "cancelled",
            ),
            Stay.check_out >= today - timedelta(days=7),
        )
        .all()
    )
    for f in files:
        res = follow_file(db, f, today=today)
        followed += 1
        if res["cancelled"]:
            cancelled += 1
        if res["reopened"]:
            reopened += 1
    return {"created": created, "cancelled": cancelled, "reopened": reopened, "followed": followed}
