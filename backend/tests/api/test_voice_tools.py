"""Dograh live mid-call tools: HMAC, handoff price hiding, negotiation floor, idempotent hold + link, tenant isolation."""
import hashlib
import hmac
import json
import os
import uuid
from datetime import date
from decimal import Decimal
from unittest.mock import patch

import pytest
from cryptography.fernet import Fernet

from app.core.encryption import encrypt_credentials
from app.models.audit_event import AuditEvent
from app.models.property import Property, Stay
from app.models.stay_finance import StayPaymentLink
from app.models.task import Task
from app.models.tenant import Tenant
from tests.conftest import *  # noqa: F401,F403

_KEY = Fernet.generate_key().decode()
SECRET = "voice-secret"
CI, CO = date(2027, 3, 10), date(2027, 3, 12)          # not in the default peak range (24 Dec - 1 Jan)
PEAK_CI, PEAK_CO = date(2027, 12, 26), date(2027, 12, 28)


def _tenant(db, secret=SECRET, **cfg):
    os.environ["ENCRYPTION_KEY"] = _KEY
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"v-{uuid.uuid4().hex[:6]}", plan="growth", brand_config=cfg,
               dograh_webhook_secret_enc=encrypt_credentials({"webhook_secret": secret}) if secret else None)
    db.add(t)
    p = Property(id=str(uuid.uuid4()), tenant_id=t.id, name="Villa", slug=f"p-{uuid.uuid4().hex[:6]}", type="villa", max_adults=6, max_children=0)
    db.add(p)
    db.commit()
    return t, p


def _post(client, t, tool, payload, secret=SECRET, sign=True):
    body = json.dumps(payload).encode()
    h = {"Content-Type": "application/json"}
    if sign:
        h["x-dograh-signature"] = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post(f"/api/v1/webhooks/dograh/{t.slug}/tools/{tool}", content=body, headers=h)


def _dates(p, ci=CI, co=CO):
    return {"property_id": p.id, "check_in": ci.isoformat(), "check_out": co.isoformat()}


def test_auth_failures(client, db):
    t, p = _tenant(db)
    q = {"check_in": CI.isoformat(), "check_out": CO.isoformat()}
    assert _post(client, t, "availability-quote", q, sign=False).status_code == 401
    assert _post(client, t, "availability-quote", q, secret="wrong").status_code == 401
    nosecret, _ = _tenant(db, secret=None)
    assert _post(client, nosecret, "availability-quote", q).status_code == 401
    ghost = Tenant(slug="nope", name="x")
    assert _post(client, ghost, "availability-quote", q).status_code == 404
    assert _post(client, t, "availability-quote", {**q, "bogus": 1}).status_code == 422


def test_handoff_hides_every_price(client, db):
    t, p = _tenant(db)                                   # no price_disclosure set = handoff
    with patch("app.services.website_pricing.quote") as quote:
        r = _post(client, t, "availability-quote", {"check_in": CI.isoformat(), "check_out": CO.isoformat()})
    assert r.status_code == 200 and not quote.called
    d = r.json()
    assert d["price_disclosure"] == "handoff" and d["available"] is True and d["handoff_message"]
    assert d["properties"][0]["quote"] is None


def test_grounded_quote_and_conflict(client, db):
    t, p = _tenant(db, price_disclosure="grounded")
    q = type("Q", (), {"total": Decimal("20000"), "stay_net": Decimal("16949.15"), "gst": Decimal("3050.85"),
                       "pay_now": Decimal("10000"), "nights": [1, 2]})()
    with patch("app.services.website_pricing.quote", return_value=q):
        d = _post(client, t, "availability-quote", {"check_in": CI.isoformat(), "check_out": CO.isoformat()}).json()
        assert d["properties"][0]["quote"] == {"total": 20000.0, "stay_net": 16949.15, "gst": 3050.85, "deposit_amount": 10000.0,
                                               "currency": "INR", "nights": 2}
        db.add(Stay(tenant_id=t.id, guest_id=_guest(db, t), property_id=p.id, check_in=CI, check_out=CO, status="confirmed"))
        db.commit()
        d = _post(client, t, "availability-quote", {"check_in": CI.isoformat(), "check_out": CO.isoformat()}).json()
    assert d["available"] is False and d["properties"][0]["available"] is False and d["properties"][0]["quote"] is None


def _guest(db, t):
    from app.models.guest import Guest
    g = Guest(id=str(uuid.uuid4()), tenant_id=t.id, name="Blocker", phone="+919800000001")
    db.add(g)
    db.commit()
    return g.id


def test_negotiate_accept_counter_and_peak(client, db):
    t, p = _tenant(db)
    base = {**_dates(p), "base_total": 10000, "requested_total": 9500}
    d = _post(client, t, "negotiate", base).json()
    assert d["decision"] == "accepted" and d["approved_total"] == 9500.0
    below = _post(client, t, "negotiate", {**base, "requested_total": 8000}).json()          # floor is 9000 (10% max)
    assert below["decision"] == "counter" and below["approved_total"] == below["floor_total"] == 9000.0 and below["task_id"]
    peak = _post(client, t, "negotiate", {**_dates(p, PEAK_CI, PEAK_CO), "base_total": 10000, "requested_total": 9900}).json()
    assert peak["decision"] == "escalate" and peak["reason"] == "peak_dates" and peak["approved_total"] == 10000.0
    assert db.query(Task).filter_by(tenant_id=t.id, priority="high").count() == 2
    assert _post(client, t, "negotiate", {**base, "requested_total": 30000}).status_code == 422


def _hold(p, key="idem-key-0001", **kw):
    return {"idempotency_key": key, **_dates(p), "guest_phone": "+919845612345", "guest_name": "Asha", "amount": 5000, **kw}


LINK = {"id": "plink_1", "short_url": "https://rzp.io/i/abc"}


@pytest.fixture()
def pay():
    with patch("app.services.payment_link_service.razorpay_credentials", return_value={"key_id": "k", "key_secret": "s"}), \
         patch("app.services.payment_link_service.rzp.create_payment_link", return_value=LINK) as rzp, \
         patch("app.services.wa_booking_messages.send_guest_text", return_value={"status": "queued"}) as wa:
        yield rzp, wa


def test_hold_link_happy_path_and_idempotent_retry(client, db, pay):
    rzp, wa = pay
    t, p = _tenant(db)
    r = _post(client, t, "send-hold-link", _hold(p))
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["replayed"] is False and d["payment_link_url"] == LINK["short_url"] and d["whatsapp_status"] == "queued" and d["hold_until"]
    stay = db.query(Stay).filter_by(tenant_id=t.id, id=d["stay_id"]).one()
    assert stay.hold_until is not None and stay.channel_source == "voice_ai" and db.query(StayPaymentLink).filter_by(stay_id=stay.id).count() == 1
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="voice_tool.send_hold_link", target_id="idem-key-0001").count() == 1
    again = _post(client, t, "send-hold-link", _hold(p)).json()
    assert again["replayed"] is True and again["stay_id"] == d["stay_id"] and again["payment_link_url"] == LINK["short_url"]
    assert db.query(Stay).filter_by(tenant_id=t.id).count() == 1 and rzp.call_count == 1 and wa.call_count == 1


def test_hold_link_conflict_is_409_with_no_link_or_message(client, db, pay):
    rzp, wa = pay
    t, p = _tenant(db)
    db.add(Stay(tenant_id=t.id, guest_id=_guest(db, t), property_id=p.id, check_in=CI, check_out=CO, status="confirmed"))
    db.commit()
    assert _post(client, t, "send-hold-link", _hold(p)).status_code == 409
    assert db.query(StayPaymentLink).filter_by(tenant_id=t.id).count() == 0 and not rzp.called and not wa.called
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="voice_tool.send_hold_link_conflict").count() == 1


def test_other_tenants_property_is_404_everywhere(client, db, pay):
    a, _ = _tenant(db)
    _, pb = _tenant(db)
    assert _post(client, a, "availability-quote", {**_dates(pb)}).status_code == 404
    assert _post(client, a, "negotiate", {**_dates(pb), "base_total": 1000, "requested_total": 900}).status_code == 404
    assert _post(client, a, "send-hold-link", _hold(pb)).status_code == 404


def test_a_past_date_is_moved_to_the_next_future_one_instead_of_refused(client, db):
    t, p = _tenant(db, price_disclosure="grounded")
    past_in, past_out = date(date.today().year - 1, 1, 1), date(date.today().year - 1, 1, 2)
    r = _post(client, t, "availability-quote", {"check_in": past_in.isoformat(), "check_out": past_out.isoformat()})
    d = r.json()
    assert r.status_code == 200 and d["dates_used"]["check_in"] >= date.today().isoformat() and "Do not ask the caller for the year" in d["dates_note"]


def test_a_hold_link_for_dates_that_have_passed_is_refused(client, db, pay):
    t, p = _tenant(db, price_disclosure="grounded")
    past = date(date.today().year - 1, 1, 1)
    body = {**_hold(p), "check_in": past.isoformat(), "check_out": date(past.year, 1, 2).isoformat(), "idempotency_key": "past-dates-0001"}
    r = _post(client, t, "send-hold-link", body)
    assert r.status_code in (400, 422) and "already passed" in r.text
