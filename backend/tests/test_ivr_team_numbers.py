"""IVR calls (Vobiz, Mcube) with team & office numbers (13 Dec 2026: Ratha's lead reports counted office and supplier calls
as leads). A call whose CUSTOMER number is a staff phone (HAIP account or Ops staff profile), a number on the team list or the
office DID makes nothing: no Call, guest, enquiry, conversation or playbook. "Not a lead" works on IVR calls too. People
marked vendor / other leave the Home enquiry count and the daily lead report."""

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy.orm import Session as SASession

from app.adapters.ivr.base import CallWebhookPayload
from app.models.audit_event import AuditEvent
from app.models.call import Call, CallDirection
from app.models.conversation import ChannelType, Conversation
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.ops import StaffProfile
from app.models.tenant import Tenant
from app.services import team_numbers
from app.workers.tasks import call_ingest
from tests.test_mobile_devices import _auth, _other_tenant, _tid, _user

DID = "+918041234536"  # the office line (Vobiz DID)
SUPPLIER = "+919900011122"
DRIVER = "+919811122233"
GUEST = "+917249066854"


class _Adapter:
    def __init__(self, payload):
        self.payload = payload

    def parse_call_webhook(self, raw):
        return self.payload


def _payload(direction, customer, agent_number="", provider="vobiz"):
    inbound = direction == "inbound"
    return CallWebhookPayload(
        ivr_call_id=f"{provider}-{uuid.uuid4().hex[:10]}",
        direction=direction,
        from_number=customer if inbound else DID,
        to_number=DID if inbound else customer,
        duration_seconds=42,
        recording_url="https://media.vobiz.ai/rec.mp3",
        agent_number=agent_number,
        started_at="2026-12-12T10:00:00+00:00",
        ended_at="2026-12-12T10:00:42+00:00",
        provider=provider,
        raw={},
    )


@pytest.fixture()
def ingest(monkeypatch, db):
    """Run IVR ingest with the real code on the test's connection; returns (result, recording fetches queued)."""
    monkeypatch.setattr(call_ingest, "SessionLocal", lambda: SASession(bind=db.connection()))

    def run(tenant_id, payload):
        fetched = []
        monkeypatch.setattr(call_ingest, "get_ivr_adapter", lambda provider: _Adapter(payload))
        monkeypatch.setattr(call_ingest.fetch_and_store_recording, "delay", lambda **kw: fetched.append(kw))
        return call_ingest.ingest_call.run(payload={}, tenant_id=tenant_id, ivr_provider=payload.provider), fetched

    return run


def _counts(db, tid):
    return tuple(db.query(m).filter(m.tenant_id == tid).count() for m in (Call, Guest, Inquiry, Conversation))


def _add_number(db, tid, number, label="supplier"):
    team_numbers.add(db, db.get(Tenant, tid), number, label, None)
    db.commit()


def _owner_headers(tenant_and_user):
    return _auth(tenant_and_user["access_token"])


# ─── Ingest ───────────────────────────────────────────────────────────────────


def test_ivr_calls_with_team_numbers_make_nothing(db, tenant_and_user, ingest, monkeypatch):
    tid = _tid(tenant_and_user)
    queued = []
    monkeypatch.setattr("app.workers.tasks.lead_playbooks.queue_on_call", lambda *a: queued.append(a))
    _add_number(db, tid, "099000 11122")  # added (any format)
    db.add(StaffProfile(id=str(uuid.uuid4()), tenant_id=tid, name="Ravi (driver)", phone_e164=DRIVER, active=True))
    colleague, _ = _user(db, tid)
    colleague.phone = "09845600011"  # HAIP account, stored without +91
    db.commit()
    before = _counts(db, tid)
    for payload in (
        _payload("inbound", SUPPLIER),
        _payload("outbound", SUPPLIER),
        _payload("inbound", DRIVER),
        _payload("inbound", "+919845600011", provider="mcube"),
    ):
        result, fetched = ingest(tid, payload)
        assert result["status"] == "skipped_team" and result["call_id"] is None, result
        assert fetched == []
    assert _counts(db, tid) == before
    assert queued == []


def test_office_did_as_the_caller_makes_nothing(db, tenant_and_user, ingest):
    from app.core.encryption import encrypt_credentials
    from app.models.integration import Integration

    tid = _tid(tenant_and_user)
    db.add(
        Integration(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            kind="vobiz",
            status="active",
            credentials_kms_blob=encrypt_credentials({"webhook_secret": "s", "did_number": "08041234536"}),
        )
    )
    db.commit()
    result, _ = ingest(tid, _payload("inbound", DID))
    assert result["status"] == "skipped_team" and result["kind"] == "office"


def test_guest_calls_still_make_a_lead_and_the_agent_leg_still_matches(db, tenant_and_user, ingest):
    """The agent leg is the staff member's own phone: it attributes the call, it never skips it."""
    tid = _tid(tenant_and_user)
    agent, _ = _user(db, tid)
    agent.phone = DRIVER
    db.commit()
    result, fetched = ingest(tid, _payload("inbound", GUEST, agent_number=DRIVER))
    assert result["status"] == "created"
    call = db.get(Call, result["call_id"])
    assert call.agent_id == agent.id and call.inquiry_id and len(fetched) == 1
    assert db.get(Guest, call.guest_id).phone == GUEST


def test_call_history_office_lines_never_drop_an_ivr_guest(db, tenant_and_user, ingest):
    """An old IVR row with the guest on the office side (Jade's Mcube calls before 7 Nov) puts that guest into
    office_lines; IVR ingest must still treat their next call as a guest call."""
    tid = _tid(tenant_and_user)
    db.add(
        Call(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            ivr_provider="mcube",
            ivr_call_id=f"old-{uuid.uuid4().hex[:6]}",
            direction=CallDirection.INBOUND,
            from_number=DID,
            to_number=GUEST,
        )
    )
    db.commit()
    assert GUEST in team_numbers.office_lines(db, tid)
    result, _ = ingest(tid, _payload("inbound", GUEST, provider="mcube"))
    assert result["status"] == "created"


def test_another_workspaces_team_number_does_not_skip_calls_here(db, tenant_and_user, ingest):
    tid = _tid(tenant_and_user)
    other = _other_tenant(db)
    _add_number(db, other.id, SUPPLIER)
    db.add(StaffProfile(id=str(uuid.uuid4()), tenant_id=other.id, name="Their driver", phone_e164=DRIVER, active=True))
    db.commit()
    assert ingest(tid, _payload("inbound", SUPPLIER))[0]["status"] == "created"
    assert ingest(tid, _payload("inbound", DRIVER))[0]["status"] == "created"
    assert ingest(other.id, _payload("inbound", SUPPLIER))[0]["status"] == "skipped_team"


def test_listing_shows_ops_staff(client, db, tenant_and_user):
    tid = _tid(tenant_and_user)
    db.add(StaffProfile(id=str(uuid.uuid4()), tenant_id=tid, name="Ravi (driver)", phone_e164=DRIVER, active=True))
    db.add(StaffProfile(id=str(uuid.uuid4()), tenant_id=tid, name="Gone", phone_e164="+919811100000", active=False))
    db.commit()
    rows = client.get("/api/v1/calls-app/team-numbers", headers=_owner_headers(tenant_and_user)).json()["numbers"]
    assert {"number": DRIVER, "label": "colleague", "name": "Ravi (driver)", "staff": True, "ops": True} in rows
    assert all(r["number"] != "+919811100000" for r in rows)


# ─── Not a lead on IVR calls ──────────────────────────────────────────────────


def test_not_a_lead_on_an_ivr_call_deletes_its_calls_and_the_call_only_person(client, db, tenant_and_user, ingest):
    tid = _tid(tenant_and_user)
    first = ingest(tid, _payload("inbound", SUPPLIER))[0]["call_id"]
    ingest(tid, _payload("outbound", SUPPLIER))
    keep = ingest(tid, _payload("inbound", GUEST))[0]["call_id"]
    person = db.get(Call, first).guest_id
    _, foh = _user(db, tid)
    assert (
        client.post(f"/api/v1/calls-app/calls/{first}/not-a-lead", json={"label": "supplier"}, headers=foh).status_code
        == 403
    )
    r = client.post(
        f"/api/v1/calls-app/calls/{first}/not-a-lead",
        json={"label": "supplier"},
        headers=_owner_headers(tenant_and_user),
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"deleted_calls": 2, "erased_people": 1}
    assert [c for (c,) in db.query(Call.id).filter(Call.tenant_id == tid).all()] == [keep]
    assert db.get(Guest, person).is_deleted
    assert SUPPLIER in team_numbers.numbers(db, db.get(Tenant, tid))
    assert ingest(tid, _payload("inbound", SUPPLIER))[0]["status"] == "skipped_team"
    audit = db.query(AuditEvent).filter_by(tenant_id=tid, action="team_numbers.calls_deleted").one()
    assert audit.payload["from"] == "ivr" and audit.payload["calls"] == 2


def test_not_a_lead_keeps_a_person_known_from_a_chat_but_takes_them_off_the_leads(client, db, tenant_and_user, ingest):
    tid = _tid(tenant_and_user)
    call_id = ingest(tid, _payload("inbound", SUPPLIER))[0]["call_id"]
    person = db.get(Call, call_id).guest_id
    db.add(Conversation(id=str(uuid.uuid4()), tenant_id=tid, guest_id=person, channel=ChannelType.WHATSAPP))
    db.commit()
    r = client.post(
        f"/api/v1/calls-app/calls/{call_id}/not-a-lead",
        json={"label": "colleague"},
        headers=_owner_headers(tenant_and_user),
    )
    assert r.json() == {"deleted_calls": 1, "erased_people": 0}
    guest = db.get(Guest, person)
    db.refresh(guest)
    assert not guest.is_deleted and guest.contact_type == "other"
    assert {t for (t,) in db.query(Inquiry.lead_type).filter_by(tenant_id=tid, guest_id=person).all()} == {"vendor"}
    assert (
        db.query(AuditEvent).filter_by(tenant_id=tid, action="guest.contact_type_changed", target_id=person).count()
        == 1
    )


def test_not_a_lead_refuses_the_office_line_and_hand_logged_calls(client, db, tenant_and_user):
    tid = _tid(tenant_and_user)
    office = Call(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        ivr_provider="mcube",
        ivr_call_id=f"m-{uuid.uuid4().hex[:6]}",
        direction=CallDirection.INBOUND,
        from_number=DID,
        to_number=DID,
    )  # old row: office line as the caller
    manual = Call(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        ivr_provider="manual",
        ivr_call_id=f"x-{uuid.uuid4().hex[:6]}",
        direction=CallDirection.OUTBOUND,
        from_number="",
        to_number=GUEST,
    )
    db.add_all([office, manual])
    db.commit()
    for call in (office, manual):
        r = client.post(
            f"/api/v1/calls-app/calls/{call.id}/not-a-lead",
            json={"label": "office"},
            headers=_owner_headers(tenant_and_user),
        )
        assert r.status_code == 422, r.text
    assert db.query(Call).filter_by(tenant_id=tid).count() == 2
    assert DID not in {r["number"] for r in team_numbers._added(db.get(Tenant, tid))}


def test_not_a_lead_on_another_workspaces_ivr_call_is_404_and_touches_nothing(client, db, tenant_and_user, ingest):
    other = _other_tenant(db)
    call_id = ingest(other.id, _payload("inbound", SUPPLIER))[0]["call_id"]
    r = client.post(
        f"/api/v1/calls-app/calls/{call_id}/not-a-lead",
        json={"label": "supplier"},
        headers=_owner_headers(tenant_and_user),
    )
    assert r.status_code == 404
    assert db.get(Call, call_id) is not None


def test_phone_system_lookup_is_customer_side_and_per_workspace(db, tenant_and_user):
    from app.services.mobile_call_forget import phone_system_calls_with_number

    tid = _tid(tenant_and_user)
    other = _other_tenant(db)
    rows = {
        "in": Call(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            ivr_provider="vobiz",
            ivr_call_id="a1",
            direction=CallDirection.INBOUND,
            from_number="919900011122",
            to_number=DID,
        ),
        "out": Call(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            ivr_provider="vobiz",
            ivr_call_id="a2",
            direction=CallDirection.OUTBOUND,
            from_number=DID,
            to_number=SUPPLIER,
        ),
        "office_side": Call(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            ivr_provider="vobiz",
            ivr_call_id="a3",
            direction=CallDirection.INBOUND,
            from_number=GUEST,
            to_number=SUPPLIER,
        ),
        "app": Call(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            ivr_provider="mobile_app",
            ivr_call_id="mobile_app:d:1",
            direction=CallDirection.INBOUND,
            from_number=SUPPLIER,
            to_number="",
        ),
        "theirs": Call(
            id=str(uuid.uuid4()),
            tenant_id=other.id,
            ivr_provider="vobiz",
            ivr_call_id="a4",
            direction=CallDirection.INBOUND,
            from_number=SUPPLIER,
            to_number=DID,
        ),
    }
    db.add_all(rows.values())
    db.commit()
    assert set(phone_system_calls_with_number(db, tid, SUPPLIER)) == {rows["in"].id, rows["out"].id}


# ─── Counts: people marked vendor / other ─────────────────────────────────────


def _person_with_enquiry(db, tid, contact_type=None):
    g = Guest(id=str(uuid.uuid4()), tenant_id=tid, name="Caller", contact_type=contact_type)
    db.add(g)
    db.flush()
    db.add(Inquiry(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, created_at=datetime.now(UTC)))
    db.commit()
    return g


def test_home_enquiry_count_and_daily_report_leave_out_vendor_and_other_people(db, tenant_and_user):
    from app.services import lead_daily_report, lead_metrics
    from app.services.date_presets import ist_range_to_utc, today_ist

    tid = _tid(tenant_and_user)
    other = _other_tenant(db)
    _person_with_enquiry(db, tid)
    _person_with_enquiry(db, tid, "travel_agent")  # still sales
    _person_with_enquiry(db, tid, "vendor")
    _person_with_enquiry(db, tid, "other")
    _person_with_enquiry(db, other.id)  # another workspace never counts here
    day = today_ist()
    start, end = ist_range_to_utc(day.isoformat(), day.isoformat())[2:]
    assert lead_metrics.enquiry_counts(db, tid, start, end)["created"] == 2
    report = lead_daily_report.build(db, tid, day)
    assert report["total"]["automatic"]["received"] == 2


# ─── Cleanup of older office-line calls (scripts/team_calls_cleanup.py) ───────


def test_cleanup_script_takes_old_office_line_calls_off_the_leads(db, tenant_and_user, ingest):
    from app.core.encryption import encrypt_credentials
    from app.models.integration import Integration
    from scripts.team_calls_cleanup import run

    tid = _tid(tenant_and_user)
    other = _other_tenant(db)
    # Calls that reached HAIP before anyone put these numbers on the list.
    supplier_call = ingest(tid, _payload("inbound", SUPPLIER))[0]["call_id"]
    ingest(tid, _payload("outbound", SUPPLIER))
    driver_call = ingest(tid, _payload("inbound", DRIVER))[0]["call_id"]
    guest_call = ingest(tid, _payload("inbound", GUEST))[0]["call_id"]
    theirs = ingest(other.id, _payload("inbound", SUPPLIER))[0]["call_id"]
    supplier, driver = db.get(Call, supplier_call).guest_id, db.get(Call, driver_call).guest_id
    db.add(Conversation(id=str(uuid.uuid4()), tenant_id=tid, guest_id=driver, channel=ChannelType.WHATSAPP))
    # An old row that shows the office line as the caller: a real guest call, never deleted by the cleanup.
    office_row = Call(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        ivr_provider="mcube",
        ivr_call_id=f"m-{uuid.uuid4().hex[:6]}",
        direction=CallDirection.INBOUND,
        from_number=DID,
        to_number=DID,
    )
    db.add(office_row)
    db.add(
        Integration(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            kind="vobiz",
            status="active",
            credentials_kms_blob=encrypt_credentials({"webhook_secret": "s", "did_number": DID}),
        )
    )
    db.add(StaffProfile(id=str(uuid.uuid4()), tenant_id=tid, name="Ravi (driver)", phone_e164=DRIVER, active=True))
    db.commit()
    _add_number(db, tid, SUPPLIER, "supplier")
    tenant = db.get(Tenant, tid)

    dry = run(db, tenant, apply=False)
    assert (dry["calls"], dry["ivr_calls"], dry["people"], dry["kept"]) == (3, 3, 1, 1)
    assert {r[0] for r in dry["rows"]} == {SUPPLIER[-4:], DRIVER[-4:]}
    assert db.query(Call).filter_by(tenant_id=tid).count() == 5  # a dry run writes nothing

    done = run(db, tenant, apply=True)
    assert (done["calls"], done["people"], done["kept"]) == (3, 1, 1)
    left = {c for (c,) in db.query(Call.id).filter(Call.tenant_id == tid).all()}
    assert left == {guest_call, office_row.id}
    assert db.get(Guest, supplier).is_deleted
    kept = db.get(Guest, driver)
    db.refresh(kept)
    assert not kept.is_deleted and kept.contact_type == "other"
    assert {t for (t,) in db.query(Inquiry.lead_type).filter_by(tenant_id=tid, guest_id=driver).all()} == {"vendor"}
    changed = db.query(AuditEvent).filter_by(tenant_id=tid, action="guest.contact_type_changed", target_id=driver).one()
    assert changed.payload["actor"] == "script"
    run_audit = (
        db.query(AuditEvent).filter_by(tenant_id=tid, action="team_numbers.calls_deleted", target_id="cleanup").one()
    )
    assert run_audit.payload["ivr_calls"] == 3
    assert db.get(Call, theirs) is not None  # another workspace's calls with the same number stay
    assert run(db, tenant, apply=True)["calls"] == 0  # a second run finds nothing
