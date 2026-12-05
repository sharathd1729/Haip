"""Calls app team & office numbers (team_numbers): colleagues, office line, drivers, suppliers are not leads, so their
calls are dropped at upload; "Not a lead" on a Calls-app call adds the number and deletes its calls."""
import uuid

import pytest

from app.models.audit_event import AuditEvent
from app.models.call import Call
from app.models.guest import Guest
from app.models.user import UserRole
from app.workers.tasks import call_ingest
from tests.test_mobile_devices import KNOWN, UNKNOWN, _auth, _call, _other_tenant, _register, _run_ingest, _tid, _user


@pytest.fixture()
def queued(monkeypatch):
    sent = []
    monkeypatch.setattr(call_ingest.ingest_call, "delay", lambda payload, tenant_id, provider: sent.append((payload, tenant_id, provider)))
    return sent


COLLEAGUE = "+919900011122"


def _owner(tenant_and_user):
    return _auth(tenant_and_user["access_token"])


def test_list_has_staff_phones_and_added_numbers(client, db, tenant_and_user):
    tid = _tid(tenant_and_user)
    staff, _ = _user(db, tid)
    staff.phone = "09900011122"
    db.commit()
    r = client.post("/api/v1/calls-app/team-numbers", json={"number": "080 4000 1234", "label": "office"},
                    headers=_owner(tenant_and_user))
    assert r.status_code == 201, r.text
    rows = client.get("/api/v1/calls-app/team-numbers", headers=_owner(tenant_and_user)).json()["numbers"]
    assert {(x["number"], x["label"], x["staff"]) for x in rows} == {(COLLEAGUE, "colleague", True),
                                                                      ("+918040001234", "office", False)}
    assert client.delete("/api/v1/calls-app/team-numbers", params={"number": "+918040001234"},
                         headers=_owner(tenant_and_user)).status_code == 204
    assert db.query(AuditEvent).filter(AuditEvent.tenant_id == tid, AuditEvent.action.like("team_numbers.%")).count() == 2


def test_staff_cannot_manage_the_list(client, db, tenant_and_user):
    _, foh = _user(db, _tid(tenant_and_user))
    assert client.get("/api/v1/calls-app/team-numbers", headers=foh).status_code == 403
    assert client.post("/api/v1/calls-app/team-numbers", json={"number": COLLEAGUE}, headers=foh).status_code == 403


def test_another_workspace_does_not_see_the_list(client, db, tenant_and_user):
    client.post("/api/v1/calls-app/team-numbers", json={"number": COLLEAGUE}, headers=_owner(tenant_and_user))
    other = _other_tenant(db)
    _, their_owner = _user(db, other.id, role=UserRole.OWNER)
    assert client.get("/api/v1/calls-app/team-numbers", headers=their_owner).json()["numbers"] == []


def test_calls_with_team_numbers_and_staff_phones_are_never_stored(client, db, tenant_and_user, queued):
    tid = _tid(tenant_and_user)
    staff, _ = _user(db, tid)
    staff.phone = "+919811122233"
    db.commit()
    client.post("/api/v1/calls-app/team-numbers", json={"number": COLLEAGUE, "label": "office"}, headers=_owner(tenant_and_user))
    dev = _register(client, _owner(tenant_and_user), settings={"unknown_numbers": "always"})
    r = client.post("/api/v1/device-calls", json={"calls": [_call(number=COLLEAGUE), _call(number="09811122233"),
                                                            _call(number=UNKNOWN)]}, headers=_auth(dev["token"]))
    assert [x["status"] for x in r.json()["results"]] == ["skipped_team", "skipped_team", "queued"]
    assert len(queued) == 1


def test_not_a_lead_deletes_the_numbers_calls_and_stops_future_ones(client, db, tenant_and_user, queued, monkeypatch):
    tid = _tid(tenant_and_user)
    dev = _register(client, _owner(tenant_and_user), settings={"unknown_numbers": "always"})
    client.post("/api/v1/device-calls", json={"calls": [_call(number=COLLEAGUE, cid="a"), _call(number=COLLEAGUE, cid="b"),
                                                        _call(number=UNKNOWN, cid="c")]}, headers=_auth(dev["token"]))
    _run_ingest(monkeypatch, db, queued)
    first = db.query(Call).filter(Call.ivr_call_id.like("%:a")).one()
    person = first.guest_id
    _, foh = _user(db, tid)
    assert client.post(f"/api/v1/calls-app/calls/{first.id}/not-a-lead", json={"label": "colleague"}, headers=foh).status_code == 403
    r = client.post(f"/api/v1/calls-app/calls/{first.id}/not-a-lead", json={"label": "colleague"}, headers=_owner(tenant_and_user))
    assert r.status_code == 200, r.text
    assert r.json() == {"deleted_calls": 2, "erased_people": 1}
    assert [i for (i,) in db.query(Call.ivr_call_id).filter(Call.tenant_id == tid).all()] == [f"mobile_app:{dev['id']}:c"]
    assert db.get(Guest, person).is_deleted
    again = client.post("/api/v1/device-calls", json={"calls": [_call(number=COLLEAGUE, cid="d")]}, headers=_auth(dev["token"]))
    assert again.json()["results"][0]["status"] == "skipped_team"
    assert db.query(AuditEvent).filter_by(tenant_id=tid, action="team_numbers.calls_deleted").count() == 1


def test_not_a_lead_on_another_workspaces_call_is_404(client, db, tenant_and_user):
    other = _other_tenant(db)
    call = Call(id=str(uuid.uuid4()), tenant_id=other.id, ivr_call_id=f"mobile_app:x:{uuid.uuid4().hex[:6]}",
                ivr_provider="mobile_app", direction="inbound", from_number=KNOWN, to_number="")
    db.add(call)
    db.commit()
    r = client.post(f"/api/v1/calls-app/calls/{call.id}/not-a-lead", json={}, headers=_owner(tenant_and_user))
    assert r.status_code == 404


def test_cleanup_script_dry_run_then_apply(client, db, tenant_and_user, queued, monkeypatch):
    from app.models.tenant import Tenant
    from scripts.team_calls_cleanup import run
    tid = _tid(tenant_and_user)
    dev = _register(client, _owner(tenant_and_user), settings={"unknown_numbers": "always"})
    client.post("/api/v1/device-calls", json={"calls": [_call(number=COLLEAGUE), _call(number=UNKNOWN)]}, headers=_auth(dev["token"]))
    _run_ingest(monkeypatch, db, queued)
    client.post("/api/v1/calls-app/team-numbers", json={"number": COLLEAGUE}, headers=_owner(tenant_and_user))
    tenant = db.get(Tenant, tid)
    dry = run(db, tenant, apply=False)
    assert (dry["calls"], [r[0] for r in dry["rows"]]) == (1, ["1122"])
    assert db.query(Call).filter_by(tenant_id=tid).count() == 2   # a dry run writes nothing
    done = run(db, tenant, apply=True)
    assert (done["calls"], done["people"]) == (1, 1)
    assert db.query(Call).filter_by(tenant_id=tid).count() == 1


OFFICE_DID = "+918041234536"


def _ivr_call(db, tid, direction, from_number, to_number):
    from app.models.call import CallDirection

    db.add(Call(id=str(uuid.uuid4()), tenant_id=tid, ivr_provider="vobiz", ivr_call_id=f"vobiz-{uuid.uuid4()}",
                direction=CallDirection(direction), from_number=from_number, to_number=to_number))
    db.commit()


def test_ivr_office_line_from_call_history_is_a_team_number(client, db, tenant_and_user, queued):
    """The IVR forwards a guest's call to the agent's mobile showing the office line as the caller (Ratha, 5 Dec 2026):
    the Calls app must drop it instead of making a fake lead out of the office line."""
    tid = _tid(tenant_and_user)
    _ivr_call(db, tid, "inbound", "+919810000048", OFFICE_DID)
    dev = _register(client, _owner(tenant_and_user), settings={"unknown_numbers": "always"})
    r = client.post("/api/v1/device-calls", json={"calls": [_call(number=OFFICE_DID), _call(number=UNKNOWN)]},
                    headers=_auth(dev["token"]))
    assert [x["status"] for x in r.json()["results"]] == ["skipped_team", "queued"]
    rows = client.get("/api/v1/calls-app/team-numbers", headers=_owner(tenant_and_user)).json()["numbers"]
    assert {"number": OFFICE_DID, "label": "office", "name": None, "staff": False, "ivr": True} in rows


def test_vobiz_did_from_credentials_is_a_team_number(db, tenant_and_user):
    from app.core.encryption import encrypt_credentials
    from app.models.integration import Integration
    from app.services import team_numbers

    tid = _tid(tenant_and_user)
    db.add(Integration(id=str(uuid.uuid4()), tenant_id=tid, kind="vobiz", status="active",
                       credentials_kms_blob=encrypt_credentials({"webhook_secret": "s", "did_number": "08041234536"})))
    db.commit()
    assert team_numbers.office_lines(db, tid) == {OFFICE_DID}


def test_another_workspaces_office_line_is_not_a_team_number(db, tenant_and_user):
    from app.services import team_numbers

    other = _other_tenant(db)
    _ivr_call(db, other.id, "outbound", OFFICE_DID, "+919810000048")
    assert team_numbers.office_lines(db, _tid(tenant_and_user)) == set()
    assert team_numbers.office_lines(db, other.id) == {OFFICE_DID}
