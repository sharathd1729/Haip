"""Bookings > Collections: the daily "checked out, still owes" sweep (checkout_balance_sweep + payments.checked_out_owing).
SQLite run."""
import uuid
from datetime import date, timedelta

from app.models.base import gen_uuid
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.property import Property, Stay
from app.models.stay_finance import StayDeposit, StayPayment
from app.models.task import Task
from app.models.tenant import Tenant
from app.services import checkout_balance_sweep as sweep

T = date(2026, 12, 5)


def _d(n):
    return T + timedelta(days=n)


def _tenant(db):
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"t-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(t)
    db.flush()
    return t


def _stay(db, tid, a, b, status="checked_out", total=20000, paid=0, channel="direct", name="Asha Rao", inquiry_id=None):
    p = Property(id=gen_uuid(), tenant_id=tid, name="Ratha 1", slug=f"p-{uuid.uuid4().hex[:6]}", type="caravan", is_active=True)
    g = Guest(id=gen_uuid(), tenant_id=tid, name=name, phone=f"+9199{uuid.uuid4().int % 10**8:08d}")
    db.add_all([p, g])
    db.flush()
    s = Stay(id=gen_uuid(), tenant_id=tid, guest_id=g.id, property_id=p.id, check_in=_d(a), check_out=_d(b), status=status,
             total_amount=total, channel_source=channel, inquiry_id=inquiry_id)
    db.add(s)
    db.flush()
    if paid:
        db.add(StayPayment(tenant_id=tid, stay_id=s.id, kind="payment", amount=paid, method="upi", paid_on=_d(a)))
    return s


def _tasks(db, tid):
    return db.query(Task).filter(Task.tenant_id == tid, Task.kind == sweep.KIND).all()


def test_one_task_per_checked_out_booking_that_still_owes_and_never_twice(db):
    t = _tenant(db)
    owes = _stay(db, t.id, -4, -2, paid=5000)                                # checked out, ₹15,000 still owed
    forgot = _stay(db, t.id, -6, -3, status="confirmed", name="Ravi Kumar")  # confirmed but the trip ended: counts too
    paid = _stay(db, t.id, -4, -1, paid=20000, name="Paid Guest")
    _stay(db, t.id, -4, -1, status="cancelled", name="Cancelled Guest")
    _stay(db, t.id, 1, 3, status="confirmed", name="Upcoming Guest")          # not checked out yet
    _stay(db, t.id, -4, -1, channel="airbnb", name="Ota Guest")               # the OTA collects
    _stay(db, t.id, -90, -88, name="Old Guest")                               # outside the 30-day window
    db.add(StayDeposit(tenant_id=t.id, stay_id=paid.id, amount=10000, status="held"))   # a deposit is never "owed"
    db.commit()

    assert sweep.sweep_tenant(db, t.id, T)["created"] == 2
    db.commit()
    tasks = _tasks(db, t.id)
    assert {x.guest_id for x in tasks} == {owes.guest_id, forgot.guest_id}
    assert all(x.priority == "high" and not x.is_done for x in tasks)
    assert any("Asha Rao" in x.title and "Ratha 1" in x.title for x in tasks)

    # Re-run (and after someone closed one): nothing new.
    tasks[0].is_done = True
    db.commit()
    assert sweep.sweep_tenant(db, t.id, T)["created"] == 0
    assert sweep.sweep_tenant(db, t.id, _d(1))["created"] == 0
    assert len(_tasks(db, t.id)) == 2


def test_task_goes_to_the_lead_owner_and_carries_the_lead(db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    owner = tenant_and_user["user"].id
    g = Guest(id=gen_uuid(), tenant_id=tid, name="Lead Guest", phone="+919900000001")
    db.add(g)
    db.flush()
    inq = Inquiry(id=gen_uuid(), tenant_id=tid, guest_id=g.id, assigned_to=owner)
    db.add(inq)
    db.flush()
    s = _stay(db, tid, -3, -1, inquiry_id=inq.id)
    db.commit()
    sweep.sweep_tenant(db, tid, T)
    db.commit()
    task = next(x for x in _tasks(db, tid) if x.inquiry_id == inq.id)
    assert task.assigned_to == owner and task.guest_id == s.guest_id


def test_sweep_is_tenant_scoped(db):
    a, b = _tenant(db), _tenant(db)
    _stay(db, b.id, -3, -1)
    db.commit()
    assert sweep.sweep_tenant(db, a.id, T) == {"checked": 0, "created": 0}
    db.commit()
    assert _tasks(db, a.id) == [] and _tasks(db, b.id) == []


def test_beat_task_runs_every_active_tenant(db, monkeypatch):
    from app.workers.tasks import invoice_tasks

    t = _tenant(db)
    _stay(db, t.id, -3, -1)
    db.commit()
    monkeypatch.setattr(invoice_tasks, "SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    monkeypatch.setattr("app.services.booking_agenda_service.tenant_today", lambda _db, _tid: T)
    out = invoice_tasks.checked_out_owing()
    assert out[t.id]["created"] == 1
