"""Phase 1 Step 1 tests: ops_follow.py, no_show_at, ops_expenses.ops_item_id, GuestCompensation, and DPDP erasure."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.models.guest import Guest
from app.models.ops import OpsItem, OpsSettings
from app.models.ops_files import GuestCompensation, OpsExpense, OpsFile, OpsFileEvent, OpsJob
from app.models.ops_fleet import OpsAutoMessage
from app.models.property import Stay
from app.services import dpdp_erasure_service, ops_follow, ops_pack_seed, ops_trip_service
from tests.ops_helpers import ist, phone, prop, tenant, user
from app.models.user import UserRole


def _setup_villa(db, check_in=date(2026, 12, 27), check_out=date(2026, 12, 31)):
    t = tenant(db)
    t.business_type = "villa"
    db.commit()
    ops_pack_seed.seed(db, t.id)
    p1 = prop(db, t.id, name="Villa A")
    p2 = prop(db, t.id, name="Villa B")
    g = Guest(tenant_id=t.id, name="Priya", phone=phone())
    db.add(g)
    db.commit()
    u = user(db, t.id, UserRole.OWNER)
    s = Stay(
        tenant_id=t.id,
        property_id=p1.id,
        guest_id=g.id,
        check_in=check_in,
        check_out=check_out,
        check_in_time="14:00",
        check_out_time="11:00",
        status="confirmed",
        total_amount=Decimal("20000"),
    )
    db.add(s)
    db.flush()
    f = ops_trip_service.ensure_file(db, t.id, s)
    assert f is not None
    db.commit()
    return t, p1, p2, g, u, s, f


def test_first_run_fills_planned_silently(db):
    t, p1, _p2, _g, _u, s, f = _setup_villa(db)
    assert f.planned is None
    before_events = db.query(OpsFileEvent).filter_by(file_id=f.id).count()
    res = ops_follow.follow_file(db, f)
    assert res["initialized"] is True
    assert f.planned["unit"] == p1.id
    assert f.planned["check_in"] == s.check_in.isoformat()
    assert db.query(OpsFileEvent).filter_by(file_id=f.id).count() == before_events


def test_date_change_moves_open_jobs_and_keeps_completed_cleaning(db):
    t, p1, _p2, _g, _u, s, f = _setup_villa(db)
    ops_follow.follow_file(db, f)
    done_clean = OpsJob(
        tenant_id=t.id,
        file_id=f.id,
        property_id=p1.id,
        kind="cleaning",
        due_at=ist(2026, 12, 30, 11),
        status="done",
        completed_at=ist(2026, 12, 30, 12),
    )
    open_clean = OpsJob(
        tenant_id=t.id,
        file_id=f.id,
        property_id=p1.id,
        kind="cleaning",
        due_at=ist(2026, 12, 31, 11),
        status="open",
    )
    db.add_all([done_clean, open_clean])
    db.commit()

    # Extend stay by 2 nights and shift arrival by 1 day.
    s.check_in = date(2026, 12, 28)
    s.check_out = date(2027, 1, 2)
    db.flush()
    res = ops_follow.follow_file(db, f)
    assert res["dates_changed"] is True

    db.refresh(done_clean)
    assert done_clean.status == "done"  # completed work never touched
    readiness = db.query(OpsJob).filter_by(file_id=f.id, kind="readiness", status="open").first()
    assert readiness is not None and readiness.due_at is not None
    clean_after = db.query(OpsJob).filter_by(tenant_id=t.id, source_key=f"clean_after:{s.id}:{s.property_id}").first()
    assert clean_after is not None and clean_after.status == "open"


def test_unit_change_before_arrival_replaces_readiness_and_resets_ready(db):
    t, p1, p2, _g, _u, s, f = _setup_villa(db)
    ops_follow.follow_file(db, f)
    old_job = db.query(OpsJob).filter_by(file_id=f.id, kind="readiness", status="open").one()
    f.state = "ready"
    db.commit()

    s.property_id = p2.id
    db.flush()
    res = ops_follow.follow_file(db, f)
    assert res["unit_changed"] is True
    db.refresh(old_job)
    assert old_job.status == "cancelled"
    assert f.state == "preparing"
    new_job = db.query(OpsJob).filter_by(file_id=f.id, kind="readiness", status="open").one()
    assert new_job.id != old_job.id and new_job.property_id == p2.id


def test_cancel_before_arrival_and_reopen_same_file(db):
    _t, p1, _p2, _g, _u, s, f = _setup_villa(db)
    ops_follow.follow_file(db, f)
    s.status = "cancelled"
    db.flush()
    res = ops_follow.follow_file(db, f)
    assert res["cancelled"] is True and f.state == "cancelled"
    assert db.query(OpsJob).filter_by(file_id=f.id, status="open").count() == 0

    s.status = "confirmed"
    db.flush()
    res2 = ops_follow.follow_file(db, f)
    assert res2["reopened"] is True and f.state == "preparing"
    new_job = db.query(OpsJob).filter_by(file_id=f.id, kind="readiness", status="open").one()
    assert new_job.property_id == p1.id


def test_cancel_mid_stay_does_not_auto_close(db):
    _t, _p1, _p2, _g, _u, s, f = _setup_villa(db)
    ops_follow.follow_file(db, f)
    f.dispatched_at = ist(2026, 12, 27, 15)
    f.state = "staying"
    db.commit()

    s.status = "cancelled"
    db.flush()
    res = ops_follow.follow_file(db, f)
    assert res["cancelled"] is False and f.state == "staying"


def test_mark_no_show_and_undo(db):
    _t, _p1, _p2, _g, u, s, f = _setup_villa(db)
    ops_follow.follow_file(db, f)
    # 14:00 arrival + 2h59m => refused.
    with pytest.raises(HTTPException) as exc:
        ops_follow.mark_no_show(db, f, u.id, now=ist(2026, 12, 27, 16, 59))
    assert exc.value.status_code == 409

    # 14:00 arrival + 3h => allowed; stops open jobs, leaves Stay untouched.
    ops_follow.mark_no_show(db, f, u.id, now=ist(2026, 12, 27, 17, 0))
    assert f.no_show_at is not None and s.status == "confirmed"
    assert db.query(OpsJob).filter_by(file_id=f.id, status="open").count() == 0

    ops_follow.undo_no_show(db, f, u.id, now=ist(2026, 12, 27, 17, 10))
    assert f.no_show_at is None


def test_correction_notice_respects_auto_work_on_and_fires_once(db):
    t, p1, _p2, _g, _u, s, f = _setup_villa(db)
    ops_follow.follow_file(db, f)
    msg = OpsAutoMessage(
        tenant_id=t.id,
        file_id=f.id,
        kind="guest_pretrip",
        recipient="guest",
        status="sent",
        told={"unit": p1.id, "check_in_time": "14:00", "driver": None},
        sent_at=datetime.now(timezone.utc),
    )
    db.add(msg)
    db.commit()

    # auto_work_on is False by default -> pending, corrected_at untouched.
    s.check_in_time = "16:00"
    db.flush()
    r1 = ops_follow.follow_file(db, f)
    assert r1["correction_pending"] is True and r1["corrections_sent"] == 0
    assert msg.corrected_at is None

    # Turn auto_work_on on -> fires once, second change does not fire again.
    srow = db.query(OpsSettings).filter_by(tenant_id=t.id).first()
    if srow is not None:
        srow.auto_work_on = True
    else:
        db.add(OpsSettings(tenant_id=t.id, auto_work_on=True))
    db.flush()
    msg.told = {"unit": p1.id, "check_in_time": "14:00", "driver": None}
    s.check_in_time = "17:00"
    db.flush()
    r2 = ops_follow.follow_file(db, f)
    assert r2["corrections_sent"] == 1 and msg.corrected_at is not None

    s.check_in_time = "18:00"
    db.flush()
    r3 = ops_follow.follow_file(db, f)
    assert r3["corrections_sent"] == 0


def test_ops_expense_item_link_and_guest_compensation_erasure(db):
    t, p1, _p2, g, u, s, f = _setup_villa(db)
    item = OpsItem(
        tenant_id=t.id,
        kind="incident",
        title="AC repair",
        severity="high",
        duty="maintenance",
        property_id=p1.id,
        stay_id=s.id,
        guest_id=g.id,
    )
    db.add(item)
    db.flush()
    exp = OpsExpense(
        tenant_id=t.id,
        file_id=f.id,
        property_id=p1.id,
        ops_item_id=item.id,
        category="repair",
        amount=Decimal("1500.00"),
    )
    comp = GuestCompensation(
        tenant_id=t.id,
        stay_id=s.id,
        ops_item_id=item.id,
        kind="refund",
        amount_paise=100000,
        reason="AC downtime goodwill refund",
        status="pending",
        created_by=u.id,
    )
    db.add_all([exp, comp])
    db.commit()

    assert exp.ops_item_id == item.id
    assert comp.amount_paise == 100000 and comp.status == "pending"

    dpdp_erasure_service.erase_guest(db, t.id, g.id)
    assert db.query(GuestCompensation).filter_by(id=comp.id).first() is None
