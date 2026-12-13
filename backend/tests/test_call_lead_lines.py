"""Which phone lines make leads is the client's choice (call_lead_lines; owner, 13 Dec 2026). Switched off, a call on that
line is saved only when the person is already a lead; both on by default (how HAIP worked before)."""

import uuid

from app.models.audit_event import AuditEvent
from app.models.call import Call
from app.models.guest import Guest
from app.models.tenant import Tenant
from app.services import call_lead_lines
from tests.test_ivr_team_numbers import GUEST, _owner_headers, _payload, ingest  # noqa: F401 -- ingest is a fixture
from tests.test_mobile_devices import _auth, _call, _other_tenant, _register, _tid, _user, queued  # noqa: F401

NEWCOMER = "+919845000777"


def _switch(db, tid, **lines):
    tenant = db.get(Tenant, tid)
    tenant.brand_config = {**(tenant.brand_config or {}), call_lead_lines.KEY: lines}
    db.commit()


# ─── Settings endpoint ────────────────────────────────────────────────────────


def test_settings_default_on_then_saved_and_audited(client, db, tenant_and_user):
    tid = _tid(tenant_and_user)
    h = _owner_headers(tenant_and_user)
    assert client.get("/api/v1/call-leads/settings", headers=h).json() == {
        "office_line": True,
        "team_phones": True,
        "chosen": False,
    }
    r = client.put("/api/v1/call-leads/settings", json={"team_phones": False}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json() == {"office_line": True, "team_phones": False, "chosen": True}
    assert db.get(Tenant, tid).brand_config["call_leads"] == {"team_phones": False}
    audit = db.query(AuditEvent).filter_by(tenant_id=tid, action="call_leads.settings_changed").one()
    assert audit.payload["before"]["team_phones"] is True and audit.payload["after"]["team_phones"] is False
    assert client.put("/api/v1/call-leads/settings", json={"bogus": True}, headers=h).status_code == 422


def test_staff_cannot_read_or_change_the_switches(client, db, tenant_and_user):
    _, foh = _user(db, _tid(tenant_and_user))
    assert client.get("/api/v1/call-leads/settings", headers=foh).status_code == 403
    assert client.put("/api/v1/call-leads/settings", json={"office_line": False}, headers=foh).status_code == 403


def test_one_workspaces_switch_never_reaches_another(client, db, tenant_and_user, ingest):  # noqa: F811
    from app.models.user import UserRole

    tid = _tid(tenant_and_user)
    client.put("/api/v1/call-leads/settings", json={"office_line": False}, headers=_owner_headers(tenant_and_user))
    other = _other_tenant(db)
    _, their_owner = _user(db, other.id, role=UserRole.OWNER)
    assert client.get("/api/v1/call-leads/settings", headers=their_owner).json()["office_line"] is True
    assert ingest(other.id, _payload("inbound", NEWCOMER))[0]["status"] == "created"
    assert ingest(tid, _payload("inbound", NEWCOMER))[0]["status"] == "skipped_line_off"


def test_tenant_patch_refuses_the_key(client, tenant_and_user):
    r = client.patch(
        "/api/v1/tenants/me",
        json={"brand_config": {"call_leads": {"office_line": False}}},
        headers=_owner_headers(tenant_and_user),
    )
    assert r.status_code == 422


# ─── Office line (IVR) ────────────────────────────────────────────────────────


def test_office_line_off_keeps_calls_of_existing_leads_only(db, tenant_and_user, ingest):  # noqa: F811
    tid = _tid(tenant_and_user)
    lead_call = ingest(tid, _payload("inbound", GUEST))[0]["call_id"]  # switch on: a normal lead
    lead = db.get(Call, lead_call).guest_id
    # Known by number only (a mirrored personal-WhatsApp chat): not a lead, so not kept either.
    db.add(Guest(id=str(uuid.uuid4()), tenant_id=tid, name="Mirror only", phone=NEWCOMER))
    db.commit()
    _switch(db, tid, office_line=False)
    before = db.query(Guest).filter_by(tenant_id=tid).count()
    again = ingest(tid, _payload("outbound", GUEST))[0]
    assert again["status"] == "created" and db.get(Call, again["call_id"]).guest_id == lead
    for number in (NEWCOMER, "+919845000888"):
        result, fetched = ingest(tid, _payload("inbound", number))
        assert result["status"] == "skipped_line_off" and fetched == []
    assert db.query(Call).filter_by(tenant_id=tid).count() == 2
    assert db.query(Guest).filter_by(tenant_id=tid).count() == before


# ─── Team members' own phones (Calls app) ─────────────────────────────────────


def test_team_phones_off_saves_only_calls_with_existing_leads(client, db, tenant_and_user, ingest, queued):  # noqa: F811
    tid = _tid(tenant_and_user)
    ingest(tid, _payload("inbound", GUEST))  # GUEST is a lead (an office-line call)
    dev = _register(client, _owner_headers(tenant_and_user), settings={"unknown_numbers": "always"})
    _switch(db, tid, team_phones=False)
    r = client.post(
        "/api/v1/device-calls",
        json={"calls": [_call(number=GUEST), _call(number=NEWCOMER)]},
        headers=_auth(dev["token"]),
    )
    assert [x["status"] for x in r.json()["results"]] == ["queued", "skipped_line_off"]
    assert len(queued) == 1
    _switch(db, tid, team_phones=True)  # back on: the phone's own unknown-number rule decides, as before
    r = client.post("/api/v1/device-calls", json={"calls": [_call(number=NEWCOMER)]}, headers=_auth(dev["token"]))
    assert r.json()["results"][0]["status"] == "queued"
