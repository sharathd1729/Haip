"""The guest app and staff phone pages (migration 238): signing in with a WhatsApp code, home, check-in, signing, extras for
a chosen evening, a late return, asking for help from start to finish, staff with no login, and who may open what."""

import uuid
from datetime import timedelta
from unittest.mock import patch

import pytest

from app.models.guest_addons import GuestAddonLink, GuestAddonOrder
from app.models.ops import OpsAlertSend, OpsItem
from app.models.ops_files import OpsJobItem
from app.models.ops_fleet import OpsGuestForm
from app.models.stay_finance import StayAddOn, StayPaymentLink
from app.services import guest_addons as ga
from app.services import guest_app_config, guest_login, staff_app
from app.services.booking_agenda_service import tenant_today
from tests.ops_helpers import prop, staff
from tests.test_booking_detail import _connect_razorpay
from tests.test_guest_addons import SECRET, _addon, _fake_link, _webhook
from tests.test_ops_files import _actor_u1, _stay, _tenant  # noqa: F401

CLAUSES = [{"icon": "shield", "title": "Safety", "text": "Wear seat belts while moving."}]


class FakeRedis(dict):
    def incr(self, k):
        self[k] = int(self.get(k) or 0) + 1
        return self[k]

    def expire(self, k, s):
        return True

    def set(self, k, v, ex=None):
        self[k] = v

    def delete(self, k):
        return 1 if self.pop(k, None) is not None else 0


@pytest.fixture()
def quiet():
    with (
        patch("app.services.payment_link_service.rzp.create_payment_link", side_effect=_fake_link) as link,
        patch("app.services.payment_events_service._enqueue"),
        patch("app.workers.tasks.ops_escalation.queue_delivery"),
        patch("app.api.v1.endpoints.guest_app.queue_delivery"),
        patch("app.workers.tasks.guest_app.queue"),
        patch("app.api.v1.endpoints.guest_app.queue") as tell,
    ):
        quiet.tell, quiet.link = tell, link
        yield quiet


def _on(db, t, **kw):
    base = {"enabled": True, "features": {"indemnity": True}, "indemnity": CLAUSES, "phone": "+919800000001"}
    t.brand_config = {**(t.brand_config or {}), "guest_app": {**base, **kw}}
    db.commit()


@pytest.fixture()
def w(db, quiet):
    t = _tenant(db)
    p = prop(db, t.id, "Van 1")
    stay = _stay(db, t, p, start=0, nights=3)
    stay.adults, stay.children = 2, 0
    _connect_razorpay(db, t.id, SECRET)
    _on(db, t)
    link = ga.ensure_link(db, stay)
    tech = staff(db, t.id, "Ravi Kumar", "maintenance")
    db.commit()
    return type("W", (), {"t": t, "p": p, "stay": stay, "link": link, "tech": tech, "token": ga.token_for(link)})()


def _url(w, path=""):
    return f"/api/v1/public/app/{w.token}{path}"


def _ask(client, w, **kw):
    data = {"type": "broken", "text": "The AC is warm", "client_id": uuid.uuid4().hex, **kw}
    return client.post(_url(w, "/requests"), data=data)


# ── Opening it ──────────────────────────────────────────────────────────────


def test_home_shows_this_booking_and_what_is_missing(client, db, w):
    body = client.get(_url(w)).json()
    assert body["trip"]["unit"] == "Van 1" and body["trip"]["nights"] == 3 and body["phase"] == "before"
    assert [s["key"] for s in body["checkin"]["steps"]] == ["ids", "sign", "details", "balance"]
    assert body["checkin"]["done"] == 0 and body["money"]["owed"] > 0
    assert "route" in {t["key"] for t in body["request_types"]}


def test_switched_off_or_wrong_link_opens_nothing(client, db, w):
    assert client.get("/api/v1/public/app/nope").status_code == 404
    _on(db, w.t, enabled=False)
    assert client.get(_url(w)).status_code == 404


def test_a_new_phone_needs_the_code_when_the_business_asks(client, db, w):
    _on(db, w.t, code_on_new_phone=True)
    r = client.get(_url(w))
    assert r.status_code == 401 and r.json()["detail"]["slug"] == w.t.slug
    assert client.get(_url(w), headers={"X-Guest-Key": guest_login.device_key(w.link)}).status_code == 200


# ── Signing in ──────────────────────────────────────────────────────────────


def test_code_sign_in_opens_only_that_guests_bookings(client, db, w):
    r, sent = FakeRedis(), {}
    phone = w.stay.guest.phone
    site = f"/api/v1/public/app/site/{w.t.slug}"

    class Adapter:
        def send_template(self, **kw):
            sent.update(kw)

    with (
        patch("app.core.cache._client", return_value=r),
        patch("app.workers.tasks.guest_app.send_code.delay") as delay,
        patch("app.services.lead_alert_sender.wa_credentials", return_value=("1", "tok")),
        patch("app.services.lead_alert_sender.template_approved", return_value="en"),
        patch("app.services.lead_alert_sender._adapter", return_value=Adapter()),
        patch("app.services.lead_alert_sender._run", side_effect=lambda x: x),
    ):
        assert client.post(f"{site}/code", json={"phone": phone}).json()["ending"] == phone[-4:]
        guest_login.deliver_code(db, *delay.call_args.args)
        code = sent["components"][0]["parameters"][0]["text"]
        assert len(code) == 6 and code not in str(dict(r))  # only its hash is kept
        wrong = "000000" if code != "000000" else "111111"
        assert client.post(f"{site}/verify", json={"phone": phone, "code": wrong}).status_code == 401
        body = client.post(f"{site}/verify", json={"phone": phone, "code": code}).json()
        assert [t["token"] for t in body["trips"]] == [w.token]
        assert client.post(f"{site}/verify", json={"phone": phone, "code": code}).status_code == 401  # one use
        # A stranger's number gets the same answer and no code.
        sent.clear()
        assert client.post(f"{site}/code", json={"phone": "+919811112222"}).status_code == 200
        assert guest_login.deliver_code(db, *delay.call_args.args) == "unknown" and not sent
        for _ in range(4):
            last = client.post(f"{site}/code", json={"phone": phone})
        assert last.status_code == 429


# ── Check-in ────────────────────────────────────────────────────────────────


def _person(name, number="ABCDE1234F"):
    return {"entry": {"name": name, "age": "30", "id_type": "voter_id", "id_number": number}}


def test_check_in_person_by_person_then_sign_and_send(client, db, w):
    r = client.put(_url(w, "/people/0"), json=_person("Asha Rao"))
    assert r.status_code == 200, r.text
    assert r.json()["people"][0] == {"n": 0, "name": "Asha Rao", "id_label": "Voter ID", "ending": "234F", "done": True}
    form = db.query(OpsGuestForm).one()
    assert "ABCDE1234F" not in str(form.data)  # encrypted while waiting
    finish = {
        "emergency_name": "Dev",
        "emergency_phone": "+919800000002",
        "agreed": True,
        "signed_name": "Asha Rao",
        "consent_version": r.json()["form"]["consent"]["version"],
    }
    assert "1 traveller" in client.post(_url(w, "/details"), json=finish).json()["detail"]
    assert client.put(_url(w, "/people/1"), json=_person("Dev Rao")).status_code == 200
    assert client.put(_url(w, "/people/2"), json=_person("Nobody")).status_code == 404
    done = client.post(_url(w, "/details"), json=finish)
    assert done.status_code == 200, done.text
    assert {s["key"]: s["done"] for s in done.json()["steps"]}["details"] is True
    db.refresh(form)
    assert form.submitted_at and len(form.data["guests"]) == 2 and "draft" not in form.data


def test_signing_is_a_typed_name_and_a_finger_only_if_the_business_wants_it(client, db, w):
    ind = client.get(_url(w, "/checkin")).json()["indemnity"]
    assert ind["sign_with"] == "name"
    body = {"name": "Asha Rao", "sha": ind["sha"], "agreed": True}
    assert client.post(_url(w, "/sign"), json={**body, "agreed": False}).status_code == 422
    _on(db, w.t, sign_with="draw")
    assert "finger" in client.post(_url(w, "/sign"), json=body).json()["detail"]
    _on(db, w.t)
    _on(db, w.t, indemnity=[{**CLAUSES[0], "text": "New words here."}])
    assert client.post(_url(w, "/sign"), json=body).status_code == 409  # the words changed since the guest read them
    _on(db, w.t)
    assert client.get(_url(w, "/agreement.pdf")).status_code == 404  # nothing signed yet
    out = client.post(_url(w, "/sign"), json=body).json()["indemnity"]
    pdf = client.get(_url(w, "/agreement.pdf"))
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert out["signed_name"] == "Asha Rao" and out["signed_at"]
    _on(db, w.t, indemnity=[{**CLAUSES[0], "text": "New words here."}])
    kept = client.get(_url(w, "/checkin")).json()["indemnity"]
    assert kept["clauses"][0]["text"] == CLAUSES[0]["text"]  # what was signed never changes
    assert client.post(_url(w, "/sign"), json=body).status_code == 409


def test_balance_link_comes_back_to_the_app_and_is_reused(client, db, w, quiet):
    a = client.post(_url(w, "/pay"))
    assert a.status_code == 200 and "/r/app/" in quiet.link.call_args.kwargs["callback_url"]
    n = quiet.link.call_count
    client.post(_url(w, "/pay"))
    assert quiet.link.call_count == n


# ── Extras ──────────────────────────────────────────────────────────────────


def _paid(client, db, w, items):
    r = client.post(_url(w, "/orders"), json={"items": items})
    assert r.status_code == 201, r.text
    o = db.query(GuestAddonOrder).filter_by(stay_id=w.stay.id).order_by(GuestAddonOrder.created_at.desc()).first()
    plink = db.get(StayPaymentLink, o.payment_link_id)
    hook = _webhook(client, w.t.slug, plink.external_id, f"pay_{uuid.uuid4().hex[:8]}", int(float(o.amount) * 100))
    assert hook.status_code == 200, hook.text
    db.expire_all()
    return o


def test_an_extra_for_tonight_alerts_at_once_with_its_packing_list(client, db, w):
    more = {"pick_day": True, "ready_time": "19:30", "includes": ["Wood 12 kg", "Mats"]}
    fire = _addon(db, w.t, w.p, "Bonfire night", 1500, details=more)
    desk = staff(db, w.t.id, "Manju", "front_desk")
    db.commit()
    today = tenant_today(db, w.t.id)
    offer = client.get(_url(w, "/extras")).json()["offers"][0]
    assert offer["days"][0] == today.isoformat() and len(offer["days"]) == 3
    pick = {"addon_id": fire.id, "quantity": 1}
    assert client.post(_url(w, "/orders"), json={"items": [pick]}).status_code == 400  # which evening?
    o = _paid(client, db, w, [{**pick, "wanted_on": today.isoformat()}])
    item = db.query(OpsItem).filter_by(source_ref=f"gao-paid:{o.id}").one()
    assert item.severity == "high" and item.dispatched_step is not None and "ready by 19:30" in item.summary
    assert desk.id in {s.staff_id for s in db.query(OpsAlertSend).filter_by(item_id=item.id)}
    assert [r.label for r in db.query(OpsJobItem).filter(OpsJobItem.key.like(f"{o.id.replace('-', '')}%"))] == more[
        "includes"
    ]
    seen = client.get(_url(w, f"/orders/{o.id}")).json()
    assert seen["status"] == "paid" and seen["progress"] is None and seen["wanted_on"] == today.isoformat()


def test_a_paid_late_return_changes_the_booking(client, db, w):
    w.stay.check_out_time = "11:00"
    late = _addon(db, w.t, w.p, "Late return", 2000, stay_change="late_check_out", details={"new_time": "16:00"})
    db.commit()
    _paid(client, db, w, [{"addon_id": late.id, "quantity": 1}])
    db.refresh(w.stay)
    assert w.stay.check_out_time == "16:00"


def test_an_extra_we_cannot_do_moves_to_another_evening_or_is_refunded(client, db, w):
    fire = _addon(db, w.t, w.p, "Bonfire night", 1500, details={"pick_day": True})
    db.commit()
    today = tenant_today(db, w.t.id)
    o = _paid(client, db, w, [{"addon_id": fire.id, "quantity": 1, "wanted_on": today.isoformat()}])
    with patch("app.services.wa_booking_messages.send_guest_text", return_value={"status": "queued"}) as said:
        out = ga.move_order(db, o, "another_day", "u1", today + timedelta(days=1), "")
        assert out["wanted_on"] == (today + timedelta(days=1)).isoformat() and "moved" in said.call_args.args[3]
        assert db.query(StayAddOn).filter_by(stay_id=w.stay.id).count() == 1
        assert ga.move_order(db, o, "refund", "u1", None, "")["refund_status"] == "due"
        assert db.query(StayAddOn).filter_by(stay_id=w.stay.id).count() == 0  # off the bill
        assert ga.move_order(db, o, "refund_done", "u1", None, "")["refund_status"] == "done"
        with pytest.raises(Exception) as e:
            ga.move_order(db, o, "refund_done", "u1", None, "")
    assert e.value.status_code == 409


# ── Asking for help ─────────────────────────────────────────────────────────


def test_help_from_asking_to_yes_it_is_fixed(client, db, w, quiet):
    r = _ask(client, w)
    assert r.status_code == 201, r.text
    req = r.json()
    assert req["stage"] == "received" and req["ringing"] == ["Ravi"] and req["accept_by"]
    page = "/api/v1/public/team/" + staff_app.url_for(db, w.tech).rsplit("/", 1)[-1]
    db.commit()
    jobs = client.get(page).json()
    assert [j["id"] for j in jobs["ringing"]] == [req["id"]] and "phone" not in str(jobs["ringing"])
    job = f"{page}/jobs/{req['id']}"
    assert client.post(f"{job}/accept").json()["stage"] == "accepted"
    assert client.post(f"{job}/on-way", json={"minutes": 12}).status_code == 200
    seen = client.get(_url(w, f"/requests/{req['id']}")).json()
    assert seen["stage"] == "on_way" and seen["helper"]["name"] == "Ravi" and seen["eta_minutes"] == 12
    client.post(f"{job}/messages", data={"text": "Leaving now"})
    client.post(_url(w, f"/requests/{req['id']}/messages"), data={"text": "Thank you"})
    chat = client.get(_url(w, f"/requests/{req['id']}")).json()["messages"]
    assert [m["side"] for m in chat] == ["guest", "staff", "guest"]
    assert client.post(f"{job}/fixed", data={"cause": "Filter blocked"}).json()["stage"] == "check"
    assert quiet.tell.call_args.args[3] == "fixed"
    no = client.post(_url(w, f"/requests/{req['id']}/answer"), json={"fixed": False, "text": "Still warm"}).json()
    assert no["stage"] == "received" and no["eta_minutes"] is None
    client.post(f"{job}/accept")
    client.post(f"{job}/fixed")
    assert client.post(_url(w, f"/requests/{req['id']}/answer"), json={"fixed": True}).json()["stage"] == "done"
    again = client.post(_url(w, f"/requests/{req['id']}/answer"), json={"fixed": True})
    assert again.status_code == 409
    lists = client.get(_url(w, "/requests")).json()
    assert [x["id"] for x in lists["done"]] == [req["id"]] and not lists["now"]


def test_a_double_tap_is_one_request_and_an_empty_one_is_refused(client, db, w):
    cid = uuid.uuid4().hex
    assert _ask(client, w, client_id=cid).json()["id"] == _ask(client, w, client_id=cid).json()["id"]
    assert db.query(OpsItem).filter_by(source="guest_app").count() == 1
    assert _ask(client, w, text=" ").status_code == 422
    assert _ask(client, w, type="made_up").status_code == 409


def test_emergency_alerts_the_owner_at_once(client, db, w):
    from app.models.user import UserRole
    from tests.test_increment1_defect_specs import _user

    owner = _user(db, w.t.id, UserRole.OWNER)
    r = _ask(client, w, type="emergency", text="", lat="12.3", lng="76.6")
    assert r.status_code == 201, r.text
    item = db.get(OpsItem, r.json()["id"])
    assert item.severity == "critical" and item.location["lat"] == 12.3
    assert owner.id in {s.user_id for s in db.query(OpsAlertSend).filter_by(item_id=item.id)}


def test_cannot_take_it_gives_it_back(client, db, w):
    req = _ask(client, w).json()
    page = "/api/v1/public/team/" + staff_app.url_for(db, w.tech).rsplit("/", 1)[-1]
    db.commit()
    client.post(f"{page}/jobs/{req['id']}/accept")
    assert client.post(f"{page}/jobs/{req['id']}/cant").status_code == 200
    item = db.get(OpsItem, req["id"])
    db.refresh(item)
    assert item.status == "open" and item.acknowledged_by_staff_id is None


def _team_page(db, w):
    page = "/api/v1/public/team/" + staff_app.url_for(db, w.tech).rsplit("/", 1)[-1]
    db.commit()
    return page


def test_a_safety_word_in_an_ordinary_request_makes_it_an_emergency_even_past_the_limit(client, db, w):
    from app.models.user import UserRole
    from tests.test_increment1_defect_specs import _user

    owner = _user(db, w.t.id, UserRole.OWNER)
    for _ in range(15):
        assert _ask(client, w).status_code == 201
    assert _ask(client, w).status_code == 409  # the 16th ordinary one is refused
    r = _ask(client, w, text="There is smoke in the bathroom")
    assert r.status_code == 201, r.text
    item = db.get(OpsItem, r.json()["id"])
    assert (item.category, item.severity, item.duty, item.request_type) == ("safety", "critical", "ops_manager", "emergency")
    assert owner.id in {s.user_id for s in db.query(OpsAlertSend).filter_by(item_id=item.id)}
    again = _ask(client, w, text="smoke is getting worse in the bathroom")  # joins: one safety item per stay
    assert again.json()["id"] == item.id


def test_a_safety_word_on_a_closed_request_leaves_it_closed_and_opens_a_new_one(client, db, w):
    req = _ask(client, w).json()
    page = _team_page(db, w)
    client.post(f"{page}/jobs/{req['id']}/accept")
    client.post(f"{page}/jobs/{req['id']}/fixed")
    assert client.post(_url(w, f"/requests/{req['id']}/answer"), json={"fixed": True}).json()["stage"] == "done"
    assert client.post(_url(w, f"/requests/{req['id']}/messages"), data={"text": "thanks again"}).status_code == 409
    r = client.post(_url(w, f"/requests/{req['id']}/messages"), data={"text": "Now there is smoke in the room"})
    assert r.status_code == 201, r.text
    assert r.json()["id"] != req["id"]
    old, new = db.get(OpsItem, req["id"]), db.get(OpsItem, r.json()["id"])
    db.refresh(old)
    assert old.status == "resolved" and (new.category, new.severity, new.status) == ("safety", "critical", "open")


def test_a_safety_word_on_an_open_request_upgrades_it_in_place_and_keeps_what_it_was(client, db, w):
    from app.models.ops import OpsEscalationEvent

    req = _ask(client, w).json()
    item = db.get(OpsItem, req["id"])
    before = (item.category, item.severity, item.duty, item.request_type)
    r = client.post(_url(w, f"/requests/{req['id']}/messages"), data={"text": "Now the wire is giving shock"})
    assert r.status_code == 201 and r.json()["id"] == req["id"]
    db.refresh(item)
    assert (item.category, item.severity, item.duty, item.request_type) == ("safety", "critical", "ops_manager", "emergency")
    ev = db.query(OpsEscalationEvent).filter_by(item_id=item.id, event="safety_upgraded").one()
    d = ev.detail
    assert (d["category"], d["severity"], d["duty"], d["request_type"]) == before and d["resolve_due_at"]


def test_staff_phone_extends_their_own_job_and_the_first_promise_stays(client, db, w):
    from datetime import UTC, datetime

    req = _ask(client, w).json()
    page = _team_page(db, w)
    job = f"{page}/jobs/{req['id']}"
    assert client.post(f"{job}/extend", json={"minutes": 30}).status_code == 409  # not accepted yet
    client.post(f"{job}/accept")
    item = db.get(OpsItem, req["id"])
    db.refresh(item)
    promise, due = item.first_promise_at, item.resolve_due_at
    item.new_time_asked_at = item.late_told_at = datetime.now(UTC)
    db.commit()
    assert client.post(f"{job}/extend", json={"minutes": 20}).status_code == 422
    assert client.post(f"{job}/extend", json={"minutes": 30}).status_code == 200
    db.refresh(item)
    assert item.resolve_due_at - due == timedelta(minutes=30)
    assert item.first_promise_at == promise and item.new_time_asked_at is None and item.late_told_at is None
    assert quiet_tell_event(db, item) == "time_extended"


def quiet_tell_event(db, item):
    from app.models.ops import OpsEscalationEvent

    return db.query(OpsEscalationEvent).filter_by(item_id=item.id).order_by(OpsEscalationEvent.created_at.desc()).first().event


# ── Who may open what ───────────────────────────────────────────────────────


def test_a_link_never_opens_another_bookings_request_or_order(client, db, w):
    req = _ask(client, w).json()
    other = _stay(db, w.t, prop(db, w.t.id, "Van 2"))
    theirs = ga.token_for(ga.ensure_link(db, other))
    db.commit()
    assert client.get(f"/api/v1/public/app/{theirs}/requests/{req['id']}").status_code == 404
    assert client.get(f"/api/v1/public/app/{theirs}/requests").json()["now"] == []
    assert client.get(f"/api/v1/public/app/{theirs}/orders/{uuid.uuid4()}").status_code == 404


def test_staff_see_only_their_own_jobs_and_a_lost_phone_is_signed_out(client, db, w):
    req = _ask(client, w).json()
    cook = staff(db, w.t.id, "Lakshmi", "fnb")
    page = "/api/v1/public/team/" + staff_app.url_for(db, cook).rsplit("/", 1)[-1]
    db.commit()
    assert client.get(page).json()["ringing"] == []
    assert client.get(f"{page}/jobs/{req['id']}").status_code == 404
    staff_app.url_for(db, cook, reset=True)
    db.commit()
    assert client.get(page).status_code == 401


def test_low_rating_alerts_and_everyone_gets_the_same_link(client, db, w):
    w.stay.check_in, w.stay.check_out = w.stay.check_in - timedelta(days=5), w.stay.check_in - timedelta(days=2)
    db.commit()
    with patch("app.services.ops_review_request.review_link", return_value="https://g.page/r/x"):
        out = client.post(_url(w, "/rating"), json={"stars": 2, "words": "Cold water"}).json()
    assert out["phase"] == "after" and out["after"]["rating"]["stars"] == 2
    assert out["after"]["review_url"] == "https://g.page/r/x"
    assert db.query(OpsItem).filter_by(source_ref=f"gapp-rating:{w.stay.id}").count() == 1
    assert db.get(GuestAddonLink, w.link.id).rated_at


def test_settings_never_turn_on_by_a_broken_value(db, w):
    w.t.brand_config = {"guest_app": {"enabled": True, "theme": "neon"}}
    assert guest_app_config.get(w.t).enabled is False


def test_an_id_photo_is_read_and_never_kept(db, w):
    import io

    from PIL import Image

    from app.services import guest_id_reader as reader

    buf, box = io.BytesIO(), FakeRedis()
    Image.new("RGB", (60, 40), "white").save(buf, "JPEG")
    answer = {
        "is_id": True,
        "name": " Asha  Rao ",
        "id_type": "aadhaar",
        "id_number": "1234 5678 9012",
        "birth_year": 1990,
    }
    with patch.object(reader, "_redis", return_value=box), patch("app.services.media_storage._put") as stored:
        job = reader.start(w.stay, buf.getvalue(), "image/jpeg")
        assert reader.result(w.stay, job) == {"state": "reading"} and b"JFIF" not in str(dict(box)).encode()
        reader.run(w.t.id, job, describe=lambda model, jpg, prompt: (answer, {"model": "test"}))
        assert not stored.called and not [k for k in box if k.endswith(":photo")]
        assert "Asha" not in str(dict(box))  # the answer waits encrypted
        assert reader.result(w.stay, job)["found"]["id_number"] == "123456789012"
        other = _stay(db, w.t, w.p, start=20, nights=1)
        with pytest.raises(Exception, match="take the photo again"):
            reader.result(other, job)
        job = reader.start(w.stay, buf.getvalue(), "image/jpeg")
        reader.run(w.t.id, job, describe=lambda *a: 1 / 0)
        assert reader.result(w.stay, job) == {"state": "failed"} and not [k for k in box if k.endswith(":photo")]


def test_erasing_a_guest_takes_the_chat_photos_place_signature_and_orders(client, db, w):
    from app.models.ops import OpsItemMessage
    from app.services import dpdp_erasure_service, ops_requests

    item_id = _ask(client, w, text="I am at the gate, call Asha").json()["id"]
    item = db.get(OpsItem, item_id)
    ops_requests.share_location(db, item, 12.9, 77.5)
    ops_requests.guest_wrote(db, item, "Here is a photo", f"{w.t.id}/ops/guest_forms/x/p.jpg")
    w.link.indemnity = {"name": "Asha Rao"}
    db.add(GuestAddonOrder(tenant_id=w.t.id, stay_id=w.stay.id, items=[], amount=100, status="awaiting_payment"))
    db.commit()
    stay_id, tid = w.stay.id, w.t.id
    out = dpdp_erasure_service.erase_guest(db, tid, w.stay.guest_id)
    db.commit()
    db.expire_all()
    assert f"{tid}/ops/guest_forms/x/p.jpg" in out["files"]
    for model in (OpsItemMessage, GuestAddonLink, GuestAddonOrder):
        assert db.query(model).filter_by(tenant_id=tid).count() == 0, model.__tablename__
    kept = db.get(OpsItem, item_id)  # the team's counts stay, the person does not
    assert (kept.stay_id, kept.guest_id, kept.summary, kept.location) == (None, None, None, None) and stay_id


# ── Small things people see first ───────────────────────────────────────────


@pytest.mark.parametrize(
    "route, place",
    [
        ("Bengaluru - Coorg - Bengaluru", "Coorg"),
        ("Bengaluru to Coorg", "Coorg"),
        ("Bengaluru → Mysuru → Coorg", "Mysuru"),
        ("Coorg", "Coorg"),
        ("Bengaluru - bengaluru", "Bengaluru"),
        ("-", "-"),
    ],
)
def test_the_title_is_where_they_are_going(route, place):
    from app.services.guest_app import _place

    assert _place(route) == place


def test_the_tab_title_call_tells_only_name_and_colours(client, db, w):
    out = client.get(_url(w, "/look"))
    assert out.status_code == 200 and set(out.json()) == {"name", "theme", "is_trip", "booking"}
    db.refresh(w.link)
    assert w.link.opened_at is None  # a link preview is not the guest opening it
    assert client.get("/api/v1/public/app/wrong-token/look").status_code == 404


def test_guest_links_use_the_apps_own_address_when_set(monkeypatch):
    from types import SimpleNamespace

    from app.services import guest_login

    t = SimpleNamespace(slug="demo-caravans")
    monkeypatch.setattr(guest_login.settings, "FRONTEND_URL", "https://www.example.com/")
    monkeypatch.setattr(guest_login.settings, "GUEST_APP_URL", "")
    assert guest_login.app_url(t, "tok") == "https://www.example.com/r/app/tok"
    assert guest_login.sign_in_url(t) == "https://www.example.com/r/app/in/demo-caravans"
    monkeypatch.setattr(guest_login.settings, "GUEST_APP_URL", "https://jolliday.example.com/")
    assert guest_login.app_url(t, "tok") == "https://jolliday.example.com/r/app/tok"
    assert guest_login.sign_in_url(t) == "https://jolliday.example.com/demo-caravans"
