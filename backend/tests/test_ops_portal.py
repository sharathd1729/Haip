"""Operations screens that came with the guest app: board, one request, arrivals, extras, alert rules, results, settings.
Each with the wrong role and another workspace refused."""

import uuid
from unittest.mock import patch

import pytest

from app.models.ops import EscalationChain, OpsItem, OpsItemMessage
from app.models.user import UserRole
from app.schemas.guest_app import RequestIn
from app.services import guest_addons as ga
from app.services import ops_requests
from tests.conftest import seed_capabilities
from tests.ops_helpers import prop, staff
from tests.test_guest_app import _on
from tests.test_increment1_defect_specs import _h, _user
from tests.test_ops_files import _actor_u1, _stay, _tenant  # noqa: F401


@pytest.fixture()
def w(db):
    t = _tenant(db)
    p = prop(db, t.id, "Van 1")
    stay = _stay(db, t, p, start=2, nights=2)
    _on(db, t)
    tech = staff(db, t.id, "Ravi Kumar", "maintenance")
    seed_capabilities(db, t.id)
    owner, agent = _user(db, t.id, UserRole.OWNER), _user(db, t.id, UserRole.CONCIERGE)
    with (
        patch("app.api.v1.endpoints.ops_portal.queue_delivery"),
        patch("app.api.v1.endpoints.ops_portal.queue") as tell,
    ):
        item, _ = ops_requests.open_request(
            db, stay, RequestIn(type="broken", text="AC warm", client_id=uuid.uuid4().hex)
        )
        db.commit()
        yield type(
            "W",
            (),
            {"t": t, "p": p, "stay": stay, "tech": tech, "o": _h(owner), "a": _h(agent), "item": item, "tell": tell},
        )()


def test_board_shows_live_requests_and_the_team(client, db, w):
    b = client.get("/api/v1/ops/board", headers=w.o).json()
    assert [r["label"] for r in b["requests"]] == ["Something is broken"] and b["requests"][0]["stage"] == "received"
    assert b["team"][0]["name"] == "Ravi Kumar" and b["today"]["asked"] == 1


def test_office_takes_gives_writes_and_closes(client, db, w):
    url = f"/api/v1/ops/requests/{w.item.id}"
    assert client.post(f"{url}/accept", headers=w.a).json()["stage"] == "accepted"
    assert client.post(f"{url}/accept", headers=w.o).status_code == 409
    given = client.post(f"{url}/give", headers=w.a, json={"staff_id": w.tech.id}).json()
    assert given["helper"]["name"] == "Ravi Kumar"
    client.post(f"{url}/messages", headers=w.a, data={"text": "Coming"})
    assert w.tell.call_args.args[3] == "team_wrote"
    n = w.tell.call_count
    client.post(f"{url}/messages", headers=w.a, data={"text": "Old unit", "note": "true"})
    assert w.tell.call_count == n  # a private note never goes to the guest
    seen = client.get(url, headers=w.a).json()
    assert [m["side"] for m in seen["messages"]] == ["guest", "staff", "note"]
    assert any("Given to Ravi" in e["text"] for e in seen["events"])
    assert client.post(f"{url}/fixed", headers=w.a, data={"cause": "Filter"}).json()["stage"] == "check"
    token = ga.token_for(ga.ensure_link(db, w.stay))
    db.commit()
    guest = client.get(f"/api/v1/public/app/{token}/requests/{w.item.id}").json()
    assert "Old unit" not in str(guest)


def test_arrivals_say_what_is_missing_and_hide_money_without_the_right(client, db, w):
    row = client.get("/api/v1/ops/arrivals", headers=w.o).json()["coming"][0]
    assert row["ids"] == [0, 8] and row["signed"] is False and row["owed"] > 0
    assert row["missing"] == ["8 IDs", "the indemnity", "the balance"]
    with patch("app.api.v1.endpoints.ops_portal._money", return_value=False):
        assert client.get("/api/v1/ops/arrivals", headers=w.o).json()["coming"][0]["owed"] is None
    r = client.post(f"/api/v1/ops/arrivals/{w.stay.id}/remind", headers=w.a)
    assert r.status_code == 409 and "/r/app/" in r.json()["detail"]["link"]  # WhatsApp not connected: copy it instead


def test_alert_rules_are_the_business_own(client, db, w):
    rules = client.get("/api/v1/ops/alert-rules", headers=w.o).json()["rules"]
    assert rules[0]["key"] == "emergency" and rules[1]["steps"][0]["names"] == ["Ravi Kumar"]
    body = {
        "label": "Pool problem",
        "icon": "wrench",
        "duty": "maintenance",
        "severity": "high",
        "accept_minutes": 3,
        "fix_minutes": 20,
        "steps": [{"type": "staff", "staff_id": w.tech.id, "wait_minutes": 0}, {"type": "role", "role": "owner"}],
    }
    assert client.put("/api/v1/ops/alert-rules/pool", headers=w.a, json=body).status_code == 403
    saved = client.put("/api/v1/ops/alert-rules/pool", headers=w.o, json=body)
    assert saved.status_code == 200, saved.text
    new = next(r for r in saved.json()["rules"] if r["key"] == "pool")
    assert new["own"] and new["steps"][0]["wait_minutes"] == 0 and new["accept_minutes"] == 3
    assert db.query(EscalationChain).filter_by(request_type="pool").count() == 1
    # The duty's own order, on the roster page, does not change.
    assert client.get("/api/v1/ops/escalation-chains", headers=w.o).json()["chains"] == []
    t = client.post("/api/v1/ops/alert-rules/pool/test", headers=w.o)
    assert t.status_code == 201 and db.get(OpsItem, t.json()["id"]).source == "test"
    assert len(client.get("/api/v1/ops/board", headers=w.o).json()["requests"]) == 1  # a test is not a guest's request


def test_results_count_each_request_once(client, db, w):
    client.post(f"/api/v1/ops/requests/{w.item.id}/accept", headers=w.a)
    r = client.get("/api/v1/ops/results?days=7", headers=w.o).json()
    assert r["asked"] == 1 and sum(d["on_time"] + d["late"] for d in r["days"]) == 1 and len(r["days"]) == 7
    assert r["rating"] is None and r["people"][0]["requests"] == 1


def test_settings_only_for_managers_and_keys_only_by_upload(client, db, w):
    now = client.get("/api/v1/ops/guest-app", headers=w.a).json()["settings"]
    assert client.put("/api/v1/ops/guest-app", headers=w.a, json=now).status_code == 403
    out = client.put(
        "/api/v1/ops/guest-app", headers=w.o, json={**now, "theme": "plum", "logo_key": "other-tenant/x.png"}
    )
    assert out.status_code == 200 and out.json()["settings"]["theme"] == "plum"
    assert out.json()["settings"]["logo_key"] is None
    r = client.patch("/api/v1/tenants/me", headers=w.o, json={"brand_config": {"guest_app": {"enabled": False}}})
    db.refresh(w.t)
    assert w.t.brand_config["guest_app"]["enabled"] is True, r.text


def test_an_extra_is_made_for_every_unit_with_its_details(client, db, w):
    prop(db, w.t.id, "Van 2")
    body = {
        "name": "Cinema",
        "price": 2500,
        "details": {"pick_day": True, "includes": ["Projector"], "photo_key": "x/y.jpg"},
    }
    assert client.post("/api/v1/ops/guest-app/extras", headers=w.a, json=body).status_code == 403
    rows = client.post("/api/v1/ops/guest-app/extras", headers=w.o, json=body).json()
    assert len(rows) == 2 and rows[0]["details"]["pick_day"] and rows[0]["details"]["photo_key"] is None


def test_another_workspace_sees_nothing(client, db, w):
    t2 = _tenant(db)
    seed_capabilities(db, t2.id)
    h = _h(_user(db, t2.id, UserRole.OWNER))
    assert client.get("/api/v1/ops/board", headers=h).json()["requests"] == []
    assert client.get(f"/api/v1/ops/requests/{w.item.id}", headers=h).status_code == 404
    assert client.post(f"/api/v1/ops/arrivals/{w.stay.id}/link", headers=h).status_code == 404
    assert client.post(f"/api/v1/ops/staff/{w.tech.id}/phone-page", headers=h).status_code == 404
    assert db.query(OpsItemMessage).filter_by(tenant_id=t2.id).count() == 0


# ── Add a request for a caller, join, a new time, a phone answer ─────────────


def _add(client, w, **kw):
    data = {"stay_id": w.stay.id, "type": "broken", "text": "Fan is noisy", **kw}
    return client.post("/api/v1/ops/requests", headers=w.a, data={k: v for k, v in data.items() if v is not None})


def test_staff_add_a_request_for_a_booking_and_for_a_unit_with_no_booking(client, db, w):
    r = _add(client, w)
    assert r.status_code == 201, r.text
    item = db.get(OpsItem, r.json()["id"])
    assert (item.source, item.stay_id, item.guest_id, item.severity) == ("guest_app", w.stay.id, w.stay.guest_id, "high")
    assert [m["side"] for m in r.json()["messages"]] == ["guest", "note"]
    unit = _add(client, w, stay_id=None, property_id=w.p.id)
    assert unit.status_code == 201, unit.text
    u = db.get(OpsItem, unit.json()["id"])
    assert (u.source, u.stay_id, u.property_id, u.guest_id) == ("staff", None, w.p.id, None)
    assert _add(client, w, stay_id=None).status_code == 422  # neither a booking nor a unit
    assert _add(client, w, text=" ").status_code == 422
    assert _add(client, w, type="made_up").status_code == 422


def test_a_manual_request_stays_with_the_team_when_the_guest_app_is_off(client, db, w):
    _on(db, w.t, enabled=False)
    item = db.get(OpsItem, _add(client, w).json()["id"])
    assert item.source == "staff" and not esc_is_guest(item)
    assert any(c["id"] == item.id for c in client.get("/api/v1/ops/board", headers=w.o).json()["requests"])


def esc_is_guest(item):
    from app.services import ops_escalation_service as esc

    return esc.is_guest_ticket(item)


def test_a_safety_word_in_a_manual_request_is_critical_and_rings_the_owners(client, db, w):
    from app.models.ops import OpsEscalationEvent

    r = _add(client, w, text="Smell of gas in the kitchen", severity="low")
    assert r.status_code == 201, r.text
    item = db.get(OpsItem, r.json()["id"])
    assert (item.category, item.severity, item.duty) == ("safety", "critical", "ops_manager")
    # the chain already reached the owner here, so no second copy; either way the owner is alerted exactly once
    from app.models.ops import OpsAlertSend
    from app.models.user import User

    owner = db.query(User).filter_by(tenant_id=w.t.id, role=UserRole.OWNER).one()
    assert db.query(OpsAlertSend).filter_by(item_id=item.id, user_id=owner.id, channel="push").count() == 1
    assert "created" in [e.event for e in db.query(OpsEscalationEvent).filter_by(item_id=item.id)]


def test_adding_a_request_needs_the_right_and_stays_in_the_workspace(client, db, w):
    t2 = _tenant(db)
    seed_capabilities(db, t2.id)
    other = _h(_user(db, t2.id, UserRole.OWNER))
    r = client.post("/api/v1/ops/requests", headers=other, data={"stay_id": w.stay.id, "type": "broken", "text": "x"})
    assert r.status_code == 404
    assert client.post("/api/v1/ops/requests", data={"type": "broken", "text": "x"}).status_code in (401, 403)
    cook = _h(_user(db, w.t.id, UserRole.FOH))
    assert client.post("/api/v1/ops/requests", headers=cook, data={"type": "broken", "text": "x"}).status_code in (403, 422)


def test_join_moves_the_chat_hides_the_newer_request_and_refuses_chains(client, db, w):
    newer, _ = ops_requests.open_request(db, w.stay, RequestIn(type="broken", text="Still warm", client_id=uuid.uuid4().hex))
    db.commit()
    url = f"/api/v1/ops/requests/{newer.id}/join"
    assert client.post(url, headers=w.a, json={"target_item_id": newer.id}).status_code == 409  # itself
    r = client.post(url, headers=w.a, json={"target_item_id": w.item.id})
    assert r.status_code == 200, r.text
    assert [m["body"] for m in r.json()["messages"]] == ["AC warm", "Still warm"]
    db.refresh(newer)
    assert newer.joined_into_id == w.item.id and newer.status == "cancelled"
    ids = [c["id"] for c in client.get("/api/v1/ops/board", headers=w.o).json()["requests"]]
    assert ids == [w.item.id]
    assert client.post(url, headers=w.a, json={"target_item_id": w.item.id}).status_code == 409  # already joined
    t2 = _tenant(db)
    seed_capabilities(db, t2.id)
    other = _h(_user(db, t2.id, UserRole.OWNER))
    assert client.post(url, headers=other, json={"target_item_id": w.item.id}).status_code == 404


def test_a_new_time_is_fifteen_thirty_or_sixty_and_keeps_the_first_promise(client, db, w):
    url = f"/api/v1/ops/requests/{w.item.id}"
    client.post(f"{url}/accept", headers=w.a)
    db.refresh(w.item)
    promise, due = w.item.first_promise_at, w.item.resolve_due_at
    w.item.new_time_asked_at = w.item.late_told_at = due
    db.commit()
    assert client.post(f"{url}/extend", headers=w.a, json={"minutes": 20}).status_code == 422
    r = client.post(f"{url}/extend", headers=w.a, json={"minutes": 60})
    assert r.status_code == 200, r.text
    db.refresh(w.item)
    assert w.item.resolve_due_at - due == __import__("datetime").timedelta(minutes=60)
    assert w.item.first_promise_at == promise and w.item.new_time_asked_at is None and w.item.late_told_at is None
    assert w.tell.call_args.args[3] == "new_time"
    assert r.json()["first_promise_at"] and "late_told_at" in r.json()


def test_staff_record_the_guests_phone_answer(client, db, w):
    url = f"/api/v1/ops/requests/{w.item.id}"
    assert client.post(f"{url}/answer", headers=w.a, json={"fixed": True}).status_code == 409  # nobody asked yet
    client.post(f"{url}/accept", headers=w.a)
    assert client.post(f"{url}/fixed", headers=w.a, data={}).json()["stage"] == "check"
    no = client.post(f"{url}/answer", headers=w.a, json={"fixed": False, "note": "Still warm"})
    assert no.status_code == 200 and no.json()["stage"] == "received"
    client.post(f"{url}/accept", headers=w.a)
    client.post(f"{url}/fixed", headers=w.a, data={})
    yes = client.post(f"{url}/answer", headers=w.a, json={"fixed": True})
    assert yes.status_code == 200 and yes.json()["stage"] == "done"


# ── Bills on a request and guest compensation ────────────────────────────────


def _file(db, w):
    from app.models.ops_files import OpsFile

    f = OpsFile(id=str(uuid.uuid4()), tenant_id=w.t.id, stay_id=w.stay.id, pack="caravan_rv", state="handed_over", details={})
    db.add(f)
    db.commit()
    return f


def test_a_bill_tied_to_a_request_shows_on_it_and_in_the_results(client, db, w):
    url = f"/api/v1/ops/requests/{w.item.id}"
    body = {"category": "repair", "amount": "750", "vendor": "Local AC shop"}
    assert client.post(f"{url}/expenses", headers=w.a, json=body).status_code == 409   # no booking file yet
    f = _file(db, w)
    r = client.post(f"{url}/expenses", headers=w.a, json=body)
    assert r.status_code == 201, r.text
    assert r.json()["expense_total"] == 750.0 and r.json()["expenses"][0]["file_id"] == f.id
    assert client.get(url, headers=w.a).json()["expense_total"] == 750.0
    assert client.get("/api/v1/ops/results?days=7", headers=w.o).json()["ticket_expenses_total"] == 750.0


def test_compensation_is_asked_by_staff_and_decided_only_by_someone_with_both_rights(client, db, w):
    from app.models.ledger import LedgerEntry, LedgerLine
    from app.models.ops_files import GuestCompensation

    ask = {"stay_id": w.stay.id, "ops_item_id": w.item.id, "kind": "discount", "amount_paise": 150000, "reason": "AC was warm"}
    r = client.post("/api/v1/ops/compensations", headers=w.a, json=ask)
    assert r.status_code == 201 and r.json()["status"] == "pending" and r.json()["amount_rupees"] == 1500.0
    cid = r.json()["id"]
    assert client.post("/api/v1/ops/compensations", headers=w.a, json={**ask, "amount_paise": 0}).status_code == 422
    assert client.get(f"/api/v1/ops/requests/{w.item.id}", headers=w.a).json()["compensations"][0]["id"] == cid
    assert [c["id"] for c in client.get("/api/v1/ops/compensations?status=pending", headers=w.a).json()] == [cid]

    assert client.post(f"/api/v1/ops/compensations/{cid}/approve", headers=w.a).status_code == 403   # no ops.manage
    with patch("app.api.v1.endpoints.ops_portal.has_capability", side_effect=lambda db_, u, k: k != "money.manage"):
        assert client.post(f"/api/v1/ops/compensations/{cid}/approve", headers=w.o).status_code == 403
        assert client.post(f"/api/v1/ops/compensations/{cid}/decline", headers=w.o).status_code == 403
    assert db.query(GuestCompensation).filter_by(id=cid).one().status == "pending"

    ok = client.post(f"/api/v1/ops/compensations/{cid}/approve", headers=w.o, json={"note": "fair"})
    assert ok.status_code == 200 and ok.json()["status"] == "posted" and ok.json()["ledger_entry_id"]
    entry = db.get(LedgerEntry, ok.json()["ledger_entry_id"])
    lines = db.query(LedgerLine).filter_by(entry_id=entry.id).all()
    assert entry.status == "posted" and sum(ln.debit for ln in lines) == sum(ln.credit for ln in lines) > 0
    assert client.post(f"/api/v1/ops/compensations/{cid}/approve", headers=w.o).status_code == 409
    assert client.get("/api/v1/ops/results?days=7", headers=w.o).json()["compensation_total"] == 1500.0


def test_a_compensation_can_be_declined_and_another_workspace_cannot_touch_it(client, db, w):
    from app.models.ops_files import GuestCompensation

    ask = {"stay_id": w.stay.id, "kind": "voucher", "amount_paise": 50000, "reason": "Late check-in"}
    cid = client.post("/api/v1/ops/compensations", headers=w.a, json=ask).json()["id"]
    t2 = _tenant(db)
    seed_capabilities(db, t2.id)
    other = _h(_user(db, t2.id, UserRole.OWNER))
    assert client.post(f"/api/v1/ops/compensations/{cid}/approve", headers=other).status_code == 404
    assert client.post(f"/api/v1/ops/compensations/{cid}/decline", headers=other).status_code == 404
    assert client.post("/api/v1/ops/compensations", headers=other, json=ask).status_code == 404
    assert client.get("/api/v1/ops/compensations", headers=other).json() == []
    no = client.post(f"/api/v1/ops/compensations/{cid}/decline", headers=w.o, json={"note": "no"})
    assert no.status_code == 200 and no.json()["status"] == "declined" and no.json()["ledger_entry_id"] is None
    assert db.query(GuestCompensation).filter_by(id=cid).one().status == "declined"
    assert client.get("/api/v1/ops/results?days=7", headers=w.o).json()["compensation_total"] == 0


def test_a_stay_change_offer_from_a_request_needs_a_booking(client, db, w):
    from app.services import ops_escalation_service as esc
    from app.services import guest_addons

    body = {"stay_change": "late_check_out", "amount": 1200, "new_time": "14:00"}
    unit_only, _ = esc.create_item(db, w.t.id, title="Van 1: Leak", severity="normal", duty="maintenance", property_id=w.p.id, source="guest_app")
    db.commit()
    assert client.post(f"/api/v1/ops/requests/{unit_only.id}/stay-change-offer", headers=w.a, json=body).status_code == 409
    with patch.object(guest_addons, "_make_link", side_effect=lambda db_, stay, order, actor: setattr(order, "status", "awaiting_payment")):
        r = client.post(f"/api/v1/ops/requests/{w.item.id}/stay-change-offer", headers=w.a, json=body)
    assert r.status_code == 200, r.text
    assert r.json()["stay_change"] == "late_check_out" and r.json()["order"]["amount"] == 1200 and "pay_url" in r.json()
    assert client.post(f"/api/v1/ops/requests/{w.item.id}/stay-change-offer", headers=_h(_user(db, w.t.id, UserRole.MARKETING)), json=body).status_code == 403
