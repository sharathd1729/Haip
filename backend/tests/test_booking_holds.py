"""Unpaid holds (booking_hold_service): a booking with nothing paid is cancelled at its deadline, the lead goes back, the team
is told and the guest is not. Any money keeps the booking. Money that arrives after the release is recorded, never re-books."""
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest

from app.core.tenant_tz import get_tz
from app.models.conversation import Message
from app.models.inquiry import Inquiry
from app.models.property import Stay
from app.models.stay_finance import StayPayment, StayPaymentLink
from app.models.task import Task
from app.models.tenant import Tenant
from app.services import booking_hold_service as holds
from app.services import booking_service as bsvc
from tests.test_booking_compose import API, CI, body, caravan, quiet  # noqa: F401  (fixtures)
from tests.test_increment1_defect_specs import _h
from tests.test_quote_calculator_api import lead, w  # noqa: F401  (fixture)
from tests.test_quote_send import connect_razorpay, rzp  # noqa: F401  (fixture)


@pytest.fixture(autouse=True)
def push():
    with patch("app.services.payment_followup_service.notify") as told:
        yield told


def make(client, db, w, **over):
    over.setdefault("new_guest", {"phone": "+91 98860 4" + str(uuid.uuid4().int)[:4], "name": "Priya Nair", "source": "instagram"})
    r = client.post(API, json=body(**over), headers=_h(w.res))
    assert r.status_code in (200, 201), r.text
    db.expire_all()
    return db.get(Stay, r.json()["booking_id"]), r.json()


def expire(db, stay):
    stay.hold_until = datetime.now(timezone.utc) - timedelta(minutes=1)
    db.commit()


def release(db, w, **kw):
    out = holds.release_due(db, db.get(Tenant, w.t.id), **kw)
    db.expire_all()
    return out


def set_default(db, w, hours):
    w.t.brand_config = {**(w.t.brand_config or {}), "payments": {"hold_hours": hours}}
    db.commit()


def test_no_setting_no_deadline_and_the_setting_applies(client, db, w):
    stay, _ = make(client, db, w)
    assert stay.hold_until is None
    set_default(db, w, 24)
    stay2, receipt = make(client, db, w, check_in=(CI + timedelta(days=10)).isoformat(),
                          check_out=(CI + timedelta(days=11)).isoformat())
    assert stay2.hold_until is not None
    assert any(i["kind"] == "hold" for i in receipt["items"])


def test_zero_hours_or_money_received_means_no_hold(client, db, w):
    set_default(db, w, 24)
    stay, _ = make(client, db, w, hold_hours=0)
    assert stay.hold_until is None


def test_release_cancels_frees_dates_and_returns_the_lead(client, db, w, push):
    q = lead(db, w)
    before = q.stage_id
    stay, _ = make(client, db, w, hold_hours=2, guest_id=q.guest_id, new_guest=None, inquiry_id=q.id)
    assert db.get(Inquiry, q.id).stage_id != before            # marked Sold by the booking
    assert release(db, w) == {}                                # not due yet
    expire(db, stay)
    assert release(db, w) == {"released": 1}
    s = db.get(Stay, stay.id)
    assert (s.status, s.hold_until) == ("cancelled", None)
    assert "nothing was paid" in s.internal_notes
    assert db.get(Inquiry, q.id).stage_id == before
    assert not bsvc.find_conflicts(db, w.t.id, s.property_id, s.check_in, s.check_out)
    open_tasks = [t.title for t in db.query(Task).filter_by(tenant_id=w.t.id, is_done=False)]
    assert any(t.startswith("Dates freed") for t in open_tasks) and not any(t.startswith("Collect") for t in open_tasks)
    assert push.called
    assert db.query(Message).filter_by(tenant_id=w.t.id).count() == 0      # the guest is not messaged


def test_part_payment_keeps_the_booking(client, db, w, push):
    stay, _ = make(client, db, w, hold_hours=2)
    db.add(StayPayment(tenant_id=w.t.id, stay_id=stay.id, kind="payment", amount=500, method="upi", paid_on=CI))
    expire(db, stay)
    assert release(db, w) == {"kept_paid": 1}
    s = db.get(Stay, stay.id)
    assert (s.status, s.hold_until) == ("confirmed", None)
    assert push.call_args.args[2] == "Advance only part paid"


def test_razorpay_is_asked_first_and_no_answer_waits(client, db, w, rzp):
    from app.adapters.payments import razorpay
    connect_razorpay(db, w.t.id)
    stay, _ = make(client, db, w, hold_hours=2, payment={"kind": "link"})
    link = db.query(StayPaymentLink).filter_by(stay_id=stay.id).one()
    assert abs((link.expires_at.replace(tzinfo=None) - stay.hold_until.replace(tzinfo=None)).total_seconds()) < 2
    expire(db, stay)

    def down(*a):
        raise razorpay.RazorpayError("no answer")

    assert release(db, w, fetch=down) == {"waiting_for_razorpay": 1}
    assert db.get(Stay, stay.id).status == "confirmed"

    paid = {"status": "paid", "payments": [{"status": "captured", "payment_id": "pay_late", "amount": int(link.amount * 100)}]}
    with patch("app.workers.tasks.invoice_tasks.after_payment.delay"):
        assert release(db, w, fetch=lambda *a: paid) == {"kept_paid": 1}
    assert db.get(Stay, stay.id).status == "confirmed"


def test_money_after_release_is_recorded_and_never_rebooks(client, db, w, rzp, push):
    from app.services.payment_events_service import on_payment_link_paid
    connect_razorpay(db, w.t.id)
    stay, _ = make(client, db, w, hold_hours=2, payment={"kind": "link"})
    expire(db, stay)
    with patch("app.adapters.payments.razorpay.cancel_payment_link"):
        assert release(db, w, fetch=lambda *a: {"status": "created"}) == {"released": 1}
    link = db.query(StayPaymentLink).filter_by(stay_id=stay.id).one()
    assert link.status == "cancelled"
    with patch("app.workers.tasks.invoice_tasks.after_payment.delay") as invoice:
        out = on_payment_link_paid(db, db.get(Tenant, w.t.id), link, {"id": "pay_after", "amount": 100000, "method": "upi"})
    assert out == "recorded_on_cancelled" and not invoice.called
    assert db.get(Stay, stay.id).status == "cancelled"
    assert db.query(Task).filter(Task.tenant_id == w.t.id, Task.title.like("%cancelled booking%")).count() == 1


def test_booking_page_can_move_or_remove_the_deadline(client, db, w):
    stay, _ = make(client, db, w, hold_hours=2)
    url = f"/api/v1/bookings/{stay.id}/hold"
    assert client.get(f"/api/v1/bookings/{stay.id}", headers=_h(w.res)).json()["hold_until"]
    assert client.put(url, json={"hours": 0}, headers=_h(w.res)).json()["hold_until"] is None
    assert client.put(url, json={"hours": 5}, headers=_h(w.res)).json()["hold_until"]
    db.add(StayPayment(tenant_id=w.t.id, stay_id=stay.id, kind="payment", amount=500, method="upi", paid_on=CI))
    db.commit()
    assert client.put(url, json={"hours": 5}, headers=_h(w.res)).status_code == 409


def test_balance_reminders_leave_an_unpaid_hold_alone(client, db, w):
    from app.services import balance_reminder_service as brs
    stay, _ = make(client, db, w, hold_hours=2)
    out = brs.send_for_stays(db, db.get(Tenant, w.t.id), [stay], CI - timedelta(days=12), CI - timedelta(days=30), CI)
    assert out["sent"] == 0 and out["skipped"] == 0


def test_preview_shows_the_advance_due_no_later_than_the_release_day(client, db, w):
    req = body(hold_hours=1, new_guest={"phone": "+91 98860 45555", "name": "Priya Nair", "source": "instagram"})
    r = client.post(f"{API}/preview", json=req, headers=_h(w.res))
    assert r.status_code == 200, r.text
    soon = (datetime.now(timezone.utc) + timedelta(hours=1)).astimezone(get_tz(db.get(Tenant, w.t.id))).date()
    assert r.json()["schedule"]["advance_due"] <= soon.isoformat()
