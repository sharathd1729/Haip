"""AI guest check (services/contact_kind.py; owner, 13 Dec 2026, Rathaa): the call read and the chat summary also say who the
person is. With the workspace's switch on, a vendor / colleague / personal / collaboration / wrong-number contact is taken off
the leads (their contact type); a person can always put them back, and the AI never overrides a person. Plus: a personal
WhatsApp message that reaches HAIP late (the phone was offline) never makes a new lead.
"""

import json
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from app.core.prompt_versions import get_version
from app.models.audit_event import AuditEvent
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.models.user import UserRole
from app.services import contact_kind, contact_types
from tests.test_mobile_devices import _auth, _other_tenant, _tid, _user
from tests.workers import call_analysis_harness as h

QUOTE = "we supply the gas cylinders every week"


def _tenant(db, on=True):
    t = Tenant(
        id=str(uuid.uuid4()),
        name="T",
        slug=f"gc-{uuid.uuid4().hex[:6]}",
        plan="growth",
        brand_config={contact_kind.KEY: {"enabled": on}},
    )
    db.add(t)
    db.commit()
    return t


def _person(db, tid, **kw):
    g = Guest(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        name="Ravi",
        phone=f"+9198{uuid.uuid4().int % 10**8:08d}",
        lead_identified_at=datetime.now(UTC),
        **kw,
    )
    db.add(g)
    db.flush()
    inq = Inquiry(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, source=InquirySource.WA_DIRECT)
    db.add(inq)
    db.commit()
    return g, inq


VENDOR = {"kind": "vendor", "reason": "A supplier talking about deliveries.", "quote": QUOTE}


# ─── The model's answer ───────────────────────────────────────────────────────


def test_a_non_guest_answer_needs_their_own_words_in_what_was_read():
    text = "[2.0s] GUEST: Hello sir, we supply the gas cylinders every week, payment pending"
    assert contact_kind.clean(VENDOR, text) == {"kind": "vendor", "reason": VENDOR["reason"], "quote": QUOTE}
    # a quote the model made up = unclear, nothing taken off
    assert contact_kind.clean({**VENDOR, "quote": "I sell solar panels"}, text)["kind"] == "unclear"
    assert contact_kind.clean({"kind": "vendor", "reason": "x"}, text)["kind"] == "unclear"
    # transcript punctuation / a filler word still matches
    assert contact_kind.quote_found("we supply gas cylinders every week", text)
    assert contact_kind.clean({"kind": "guest", "quote": "anything"}, text) == {
        "kind": "guest",
        "reason": None,
        "quote": None,
    }
    assert contact_kind.clean({"kind": "space alien"}, text) is None
    assert contact_kind.clean("vendor", text) is None


# ─── What happens with the answer ─────────────────────────────────────────────


def test_switch_on_takes_a_vendor_off_the_leads_with_an_audited_reason(db):
    t = _tenant(db)
    g, inq = _person(db, t.id)
    assert (
        contact_kind.record(db, t.id, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="call", ref_id="c1")
        == "applied"
    )
    db.commit()
    assert db.get(Guest, g.id).contact_type == contact_types.VENDOR  # out of every lead list / count / My day
    audit = db.query(AuditEvent).filter_by(tenant_id=t.id, action="guest.contact_type_changed").one()
    assert audit.actor_user_id is None and audit.payload["by"] == "ai" and audit.payload["after"] == "vendor"
    assert "reason" not in audit.payload  # no free text in the audit trail
    assert db.get(Inquiry, inq.id).custom_fields[contact_kind.FIELD]["applied"] is True
    assert contact_kind.note(db, t.id, db.get(Guest, g.id))["reason"] == VENDOR["reason"]
    [row] = contact_kind.recent(db, t.id)
    assert (row["guest_id"], row["inquiry_id"], row["kind"]) == (g.id, inq.id, "vendor")


def test_switch_off_only_suggests_and_a_person_decides(db):
    t = _tenant(db, on=False)
    g, inq = _person(db, t.id)
    assert contact_kind.record(db, t.id, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="chat") == "kept"
    db.commit()
    guest = db.get(Guest, g.id)
    assert guest.contact_type is None
    s = contact_types.suggestion(db, t.id, guest)
    assert s["type"] == "vendor" and s["reason"].startswith("HAIP's AI:")


def test_the_ai_never_overrides_a_person_a_booking_or_a_dismissal(db):
    t = _tenant(db)
    chosen, inq1 = _person(db, t.id, contact_type="guest")  # a person said "Guest"
    assert (
        contact_kind.record(db, t.id, guest_id=chosen.id, inquiry_id=inq1.id, verdict=VENDOR, source="call")
        == "blocked:chosen"
    )
    assert contact_types.suggestion(db, t.id, chosen) is None  # and is not asked again
    booked, inq2 = _person(db, t.id)
    prop = Property(id=str(uuid.uuid4()), tenant_id=t.id, name="Villa", slug=f"villa-{uuid.uuid4().hex[:6]}")
    db.add(prop)
    db.flush()
    db.add(
        Stay(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            guest_id=booked.id,
            property_id=prop.id,
            check_in=datetime.now(UTC).date(),
            check_out=(datetime.now(UTC) + timedelta(days=2)).date(),
        )
    )
    db.commit()
    assert (
        contact_kind.record(db, t.id, guest_id=booked.id, inquiry_id=inq2.id, verdict=VENDOR, source="call")
        == "blocked:booked"
    )
    waved, inq3 = _person(db, t.id, contact_type_dismissed="vendor")
    assert (
        contact_kind.record(db, t.id, guest_id=waved.id, inquiry_id=inq3.id, verdict=VENDOR, source="call")
        == "blocked:dismissed"
    )
    db.commit()
    assert {db.get(Guest, x.id).contact_type for x in (booked, waved)} == {None}
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="guest.contact_type_changed").count() == 0


def test_once_put_back_by_a_person_the_ai_leaves_them_alone(db):
    t = _tenant(db)
    g, inq = _person(db, t.id)
    contact_kind.record(db, t.id, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="call")
    db.commit()
    owner, _ = _user(db, t.id, role=UserRole.OWNER)
    contact_types.set_type(db, owner, db.get(Guest, g.id), "guest")
    db.commit()
    assert contact_kind.note(db, t.id, db.get(Guest, g.id)) is None and contact_kind.recent(db, t.id) == []
    assert (
        contact_kind.record(db, t.id, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="call")
        == "blocked:chosen"
    )
    assert db.get(Guest, g.id).contact_type == "guest"


def test_an_unclear_read_never_wipes_a_clear_one(db):
    t = _tenant(db, on=False)
    g, inq = _person(db, t.id)
    contact_kind.record(db, t.id, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="call")
    contact_kind.record(db, t.id, guest_id=g.id, inquiry_id=inq.id, verdict={"kind": "unclear"}, source="chat")
    db.commit()
    assert db.get(Inquiry, inq.id).custom_fields[contact_kind.FIELD]["kind"] == "vendor"


def test_another_workspaces_person_is_never_touched(db):
    t, other = _tenant(db), _tenant(db)
    g, inq = _person(db, other.id)
    assert contact_kind.record(db, t.id, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="call") is None
    db.commit()
    assert db.get(Guest, g.id).contact_type is None and contact_kind.recent(db, other.id) == []


# ─── The call read ────────────────────────────────────────────────────────────

SUPPLIER_CALL = [
    {"speaker": "agent", "t0": 0.0, "t1": 2.0, "text": "Hello, Ratha caravans."},
    {
        "speaker": "guest",
        "t0": 2.0,
        "t1": 6.0,
        "text": "Sir, we supply the gas cylinders every week. The bill is pending.",
    },
]


def test_the_call_read_asks_who_it_is_and_takes_a_supplier_off(db):
    t = h.tenant(db)
    t.brand_config = {contact_kind.KEY: {"enabled": True}}
    db.commit()
    g, inq = _person(db, t.id)
    c = h.call(db, t.id, turns=SUPPLIER_CALL, guest_id=g.id, inquiry_id=inq.id)
    llm = h.ScriptedLLM(h.answer(contact_kind=VENDOR))
    h.run(db, t.id, c.id, llm)
    system = llm.calls[0][1]["system_prompt"]
    assert "PART 5 -- WHO IS THIS" in system and "wrong_number" in system
    assert get_version("call_analysis") == "call-analysis-v8"
    db.expire_all()
    from app.models.call import Call

    call = db.get(Call, c.id)
    assert call.ai_score_status == "done" and call.ai_insights["contact_kind"]["kind"] == "vendor"
    assert db.get(Guest, g.id).contact_type == contact_types.VENDOR


def test_a_made_up_quote_on_a_call_changes_nothing(db):
    t = h.tenant(db)
    t.brand_config = {contact_kind.KEY: {"enabled": True}}
    db.commit()
    g, inq = _person(db, t.id)
    c = h.call(db, t.id, guest_id=g.id, inquiry_id=inq.id)  # a normal booking call
    h.run(db, t.id, c.id, h.ScriptedLLM(h.answer(contact_kind=VENDOR)))
    db.expire_all()
    assert db.get(Guest, g.id).contact_type is None


# ─── The chat summary ─────────────────────────────────────────────────────────


def _summary_run(db, tid, iid, contact):
    payload = {
        "summary": "A colleague asking about the duty roster. Not a booking. Nothing to do.",
        "analysis": {"contact_kind": contact},
        "extracted": {},
    }
    calls = []

    class _LLM:
        async def complete(self, **kwargs):
            calls.append(kwargs)
            return {"content": json.dumps(payload), "model": "fake"}

    from app.workers.tasks.generate_ai_summary import generate_ai_summary

    with (
        patch("app.workers.tasks.generate_ai_summary.get_llm", lambda task: _LLM()),
        patch("app.workers.tasks.generate_ai_summary.SessionLocal", return_value=db),
        patch.object(db, "close"),
        patch("app.services.lead_autopilot_service.queue_evaluation"),
    ):
        generate_ai_summary.run(inquiry_id=iid, tenant_id=tid, force=True)
    db.expire_all()
    return calls


def test_the_chat_summary_takes_a_colleague_off_from_their_own_words(db):
    t = _tenant(db)
    g, inq = _person(db, t.id)
    conv = Conversation(
        id=str(uuid.uuid4()),
        tenant_id=t.id,
        guest_id=g.id,
        inquiry_id=inq.id,
        channel=ChannelType.WHATSAPP,
        is_open=True,
    )
    db.add(conv)
    db.flush()
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            conversation_id=conv.id,
            direction=MessageDirection.INBOUND,
            channel=ChannelType.WHATSAPP,
            body="bro I am on the night shift tomorrow, who is driving Ratha 2?",
            created_at=datetime.now(UTC),
        )
    )
    db.commit()
    calls = _summary_run(
        db,
        t.id,
        inq.id,
        {
            "kind": "colleague",
            "reason": "A team member asking about shifts.",
            "quote": "I am on the night shift tomorrow",
        },
    )
    assert "contact_kind" in calls[0]["system_prompt"] and get_version("leads360_summary") == "leads360-summary-v12"
    assert db.get(Guest, g.id).contact_type == contact_types.OTHER
    assert db.get(Inquiry, inq.id).ai_analysis["contact_kind"]["kind"] == "colleague"


def test_the_chat_summary_ignores_words_only_we_wrote(db):
    t = _tenant(db)
    g, inq = _person(db, t.id)
    conv = Conversation(
        id=str(uuid.uuid4()),
        tenant_id=t.id,
        guest_id=g.id,
        inquiry_id=inq.id,
        channel=ChannelType.WHATSAPP,
        is_open=True,
    )
    db.add(conv)
    db.flush()
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            conversation_id=conv.id,
            direction=MessageDirection.OUTBOUND,
            channel=ChannelType.WHATSAPP,
            body=QUOTE,
            created_at=datetime.now(UTC),
        )
    )
    db.commit()
    _summary_run(db, t.id, inq.id, VENDOR)
    assert db.get(Guest, g.id).contact_type is None


# ─── Personal WhatsApp: a late message makes no new lead ──────────────────────


def _bridge(db):
    from tests.services.test_whatsapp_personal_service import _make_agent, _make_session, _make_tenant

    t = _make_tenant(db)
    agent = _make_agent(db, t.id)
    return t, _make_session(db, t.id, agent.id)


def test_a_message_delivered_days_late_after_the_phone_reconnects_is_mirrored_not_a_lead(db):
    from app.services import whatsapp_personal_service as svc

    t, s = _bridge(db)
    with (
        patch("app.services.push_service.send_to_tenant") as push,
        patch("app.services.whatsapp_personal_service.trigger_summary_refresh"),
    ):
        m = svc.ingest_chat_message(
            db,
            s,
            bridge_message_id="late-1",
            from_phone="+919833344455",
            from_name="Asha",
            body="Is the caravan free on 20 Dec?",
            chat_jid="919833344455@s.whatsapp.net",
            occurred_at=datetime.now(UTC) - timedelta(days=3),
        )
    db.commit()
    assert m is not None and m.channel_metadata.get("late") is True and m.created_at is not None
    guest = db.query(Guest).filter_by(id=db.get(Conversation, m.conversation_id).guest_id).one()
    assert guest.lead_identified_at is None and guest.phone == "+919833344455"  # shown, not a lead
    assert db.query(Inquiry).filter_by(tenant_id=t.id).count() == 0
    push.assert_not_called()
    # the same person writing again now becomes a lead, as before
    with (
        patch("app.services.push_service.send_to_tenant"),
        patch("app.services.whatsapp_personal_service.trigger_summary_refresh"),
    ):
        svc.ingest_chat_message(
            db,
            s,
            bridge_message_id="live-1",
            from_phone="+919833344455",
            from_name="Asha",
            body="Hello again",
            chat_jid="919833344455@s.whatsapp.net",
            occurred_at=datetime.now(UTC) - timedelta(minutes=1),
        )
    db.commit()
    assert db.get(Guest, guest.id).lead_identified_at is not None
    assert db.query(Inquiry).filter_by(tenant_id=t.id).count() == 1


def test_late_means_more_than_half_an_hour():
    from app.services.whatsapp_personal_service import arrived_late

    now = datetime(2026, 12, 13, 15, 0, tzinfo=UTC)
    assert arrived_late(now - timedelta(minutes=31), now) and not arrived_late(now - timedelta(minutes=5), now)
    assert not arrived_late(None, now) and arrived_late(datetime(2026, 12, 7, 10, 0), now)


def test_a_new_personal_whatsapp_number_is_read_until_haip_can_tell(db):
    from app.services import whatsapp_personal_service as svc

    t, s = _bridge(db)
    t.brand_config = {**(t.brand_config or {}), contact_kind.KEY: {"enabled": True}}
    db.commit()
    with (
        patch("app.services.push_service.send_to_tenant"),
        patch("app.services.whatsapp_personal_service.trigger_summary_refresh") as summary,
    ):
        svc.ingest_chat_message(
            db,
            s,
            bridge_message_id="n-1",
            from_phone="+919844455566",
            from_name="Kiran",
            body="Hi",
            chat_jid="919844455566@s.whatsapp.net",
            occurred_at=datetime.now(UTC),
        )
        svc.ingest_chat_message(
            db,
            s,
            bridge_message_id="n-2",
            from_phone="+919844455566",
            from_name="Kiran",
            body="Rates for 2?",
            chat_jid="919844455566@s.whatsapp.net",
            occurred_at=datetime.now(UTC),
        )
    assert summary.call_count == 2  # held by the lead check: each message asks for a read (the 10-minute debounce joins them)
    g = db.query(Guest).filter_by(tenant_id=t.id).one()
    assert g.lead_identified_at is None and g.lead_hold == "reading"


# ─── Settings ─────────────────────────────────────────────────────────────────


def test_owner_switches_it_on_audited_and_sees_who_was_taken_off(client, db, tenant_and_user):
    tid = _tid(tenant_and_user)
    hdr = _auth(tenant_and_user["access_token"])
    assert client.get("/api/v1/ai-guest-check/settings", headers=hdr).json() == {
        "enabled": False,
        "places": {"staff_phones": "read", "office_line": "talk", "personal_whatsapp": "read", "official_whatsapp": "asks"},
        "recent": [],
    }
    r = client.put("/api/v1/ai-guest-check/settings", json={"enabled": True}, headers=hdr)
    assert r.status_code == 200 and r.json()["enabled"] is True
    audit = db.query(AuditEvent).filter_by(tenant_id=tid, action="ai_guest_check.settings_changed").one()
    assert audit.payload["before"]["enabled"] is False and audit.payload["after"]["enabled"] is True
    g, inq = _person(db, tid)
    contact_kind.record(db, tid, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="call")
    db.commit()
    [row] = client.get("/api/v1/ai-guest-check/settings", headers=hdr).json()["recent"]
    assert row["inquiry_id"] == inq.id and row["label"] == "Vendor or another business"
    assert client.put("/api/v1/ai-guest-check/settings", json={"enabled": True, "x": 1}, headers=hdr).status_code == 422


def test_staff_cannot_change_it_and_workspaces_stay_apart(client, db, tenant_and_user):
    tid = _tid(tenant_and_user)
    _, foh = _user(db, tid)
    assert client.get("/api/v1/ai-guest-check/settings", headers=foh).status_code == 403
    assert client.put("/api/v1/ai-guest-check/settings", json={"enabled": True}, headers=foh).status_code == 403
    client.put(
        "/api/v1/ai-guest-check/settings", json={"enabled": True}, headers=_auth(tenant_and_user["access_token"])
    )
    other = _other_tenant(db)
    _, their_owner = _user(db, other.id, role=UserRole.OWNER)
    assert client.get("/api/v1/ai-guest-check/settings", headers=their_owner).json()["enabled"] is False


def test_tenant_patch_refuses_the_key(client, tenant_and_user):
    r = client.patch(
        "/api/v1/tenants/me",
        json={"brand_config": {"ai_guest_check": {"enabled": True}}},
        headers=_auth(tenant_and_user["access_token"]),
    )
    assert r.status_code == 422


def test_the_lead_page_shows_the_ais_reason(client, db, tenant_and_user):
    tid = _tid(tenant_and_user)
    db.get(Tenant, tid).brand_config = {contact_kind.KEY: {"enabled": True}}
    db.commit()
    g, inq = _person(db, tid)
    contact_kind.record(db, tid, guest_id=g.id, inquiry_id=inq.id, verdict=VENDOR, source="call")
    db.commit()
    body = client.get(f"/api/v1/leads/{inq.id}", headers=_auth(tenant_and_user["access_token"])).json()
    assert body["contact_type"] == "vendor" and body["contact_type_ai"]["reason"] == VENDOR["reason"]
