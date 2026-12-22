"""Lead check (owner, 22 Dec 2026; services/lead_check.py): HAIP reads first, then counts.

Pinned: with the check on a missed call is not a lead until somebody talks; a staff-phone call counts only once the AI says
guest; an office-line call counts when somebody talks; "hi" on the official WhatsApp waits, a real question counts; any other
way in (a form, a booking, a person's word) counts at once; voicemail heard later takes the lead back; one person on several
channels is one lead; switched off, HAIP behaves as before and nobody stays held; the re-check of old leads is a dry run
until applied and never touches another workspace.
"""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest

from app.models.call import Call, CallDirection
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.property import Property, Stay
from app.models.user import UserRole
from app.services import contact_kind, contact_types, identity_service, lead_check, lead_metrics
from tests.api.test_reports_leads import _headers, _tenant, _user
from tests.test_ivr_team_numbers import _payload, ingest  # noqa: F401


def _now():
    return datetime.now(UTC)


def _on(db, places=None):
    t = _tenant(db)
    t.brand_config = {**(t.brand_config or {}), "ai_guest_check": {"enabled": True, "places": places or {}}}
    db.flush()
    return t


def _phone():
    return f"+9198{uuid.uuid4().int % 10**8:08d}"


def _person(db, t, source="ivr_call", phone=None):
    gid, _ = identity_service.resolve_gid(db, t.id, "phone", phone or _phone(), source=source)
    return db.query(Guest).filter_by(id=gid).one()


def _call(db, t, g, *, provider="mobile_app", outbound=False, status="completed", seconds=90, kind=None, ago=1):
    c = Call(
        id=str(uuid.uuid4()),
        tenant_id=t.id,
        guest_id=g.id,
        ivr_provider=provider,
        ivr_call_id=uuid.uuid4().hex,
        direction=CallDirection.OUTBOUND if outbound else CallDirection.INBOUND,
        from_number=g.phone,
        to_number="+918000000000",
        duration_seconds=seconds,
        ivr_dial_status=status,
        ai_insights={"contact_kind": {"kind": kind}} if kind else None,
        created_at=_now() - timedelta(hours=ago),
    )
    db.add(c)
    db.flush()
    return c


def _wrote(db, t, g, body, meta=None):
    conv = db.query(Conversation).filter_by(tenant_id=t.id, guest_id=g.id, channel=ChannelType.WHATSAPP).first()
    if conv is None:
        conv = Conversation(
            id=str(uuid.uuid4()), tenant_id=t.id, guest_id=g.id, channel=ChannelType.WHATSAPP, is_open=True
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
            body=body,
            channel_metadata=meta,
            created_at=_now(),
        )
    )
    db.flush()


def _leads(db, t):
    db.flush()
    return lead_metrics.count_new_leads(db, t.id, _now() - timedelta(days=5), _now() + timedelta(minutes=5))


@pytest.mark.parametrize("provider", ["mobile_app", "vobiz"])
@pytest.mark.parametrize("outbound", [True, False])
def test_a_missed_call_is_not_a_lead_until_somebody_talks(db, provider, outbound):
    t = _on(db)
    g = _person(db, t)
    _call(db, t, g, provider=provider, outbound=outbound, status="no-answer", seconds=0, ago=5)
    assert lead_check.settle(db, t.id, g.id) == "missed"
    assert g.lead_identified_at is None and g.lead_hold == "missed" and _leads(db, t) == 0
    c = _call(db, t, g, provider=provider, outbound=True, kind="guest", ago=1)
    assert lead_check.settle(db, t.id, g.id) == "lead"
    assert g.lead_hold is None and g.lead_held_at is None and _leads(db, t) == 1
    assert abs(lead_check._aware(g.lead_identified_at) - lead_check._aware(c.created_at)) < timedelta(
        seconds=1
    )  # the day they talked


def test_a_staff_phone_call_counts_only_once_the_ai_says_guest(db):
    t = _on(db)
    g = _person(db, t)
    c = _call(db, t, g)
    assert lead_check.settle(db, t.id, g.id) == "reading" and _leads(db, t) == 0
    c.ai_insights = {"contact_kind": {"kind": "unclear"}}
    assert lead_check.settle(db, t.id, g.id) == "unclear" and _leads(db, t) == 0
    c.ai_insights = {"contact_kind": {"kind": "guest"}}
    assert lead_check.settle(db, t.id, g.id) == "lead" and _leads(db, t) == 1


def test_a_supplier_is_never_counted_and_an_unread_call_goes_unclear_after_a_day(db):
    t = _on(db)
    supplier = _person(db, t)
    _call(db, t, supplier, kind="vendor")
    contact_kind.record(
        db, t.id, guest_id=supplier.id, inquiry_id=None, verdict={"kind": "vendor", "quote": "x"}, source="call"
    )
    assert lead_check.settle(db, t.id, supplier.id) == "not_guest"
    old = _person(db, t)
    _call(db, t, old, ago=30)
    assert lead_check.settle(db, t.id, old.id) == "unclear"
    assert _leads(db, t) == 0


def test_an_office_line_call_counts_when_somebody_talks_and_voicemail_takes_it_back(db):
    t = _on(db)
    g = _person(db, t)
    c = _call(db, t, g, provider="vobiz", outbound=True)
    assert lead_check.settle(db, t.id, g.id) == "lead" and _leads(db, t) == 1
    c.ai_disposition = "voicemail"  # the AI heard no person
    assert lead_check.settle(db, t.id, g.id) is None  # an ordinary look never takes a lead back
    assert lead_check.settle(db, t.id, g.id, demote=True) == "missed"
    assert g.lead_identified_at is None and _leads(db, t) == 0


def test_the_client_chooses_the_rule_per_place(db):
    t = _on(db, {"staff_phones": "talk", "office_line": "read"})
    staff, office = _person(db, t), _person(db, t)
    _call(db, t, staff)
    _call(db, t, office, provider="vobiz")
    assert lead_check.settle(db, t.id, staff.id) == "lead"
    assert lead_check.settle(db, t.id, office.id) == "reading"


@pytest.mark.parametrize(
    "text,expected",
    [
        ("Hi", False),
        ("Hello sir, good morning 🙏", False),
        ("ok thanks", False),
        ("[template]", False),
        ("", False),
        ("Hi, is a villa free on 26 Dec?", True),
        ("price", True),
    ],
)
def test_a_greeting_is_not_a_question(text, expected):
    assert lead_check.asks(text) is expected


def test_official_whatsapp_waits_for_more_than_hi(db):
    t = _on(db)
    g = _person(db, t, source="whatsapp")
    _wrote(db, t, g, "Hi")
    assert lead_check.settle(db, t.id, g.id) == "unclear"
    _wrote(db, t, g, "Do you have a villa for 6 on the 26th?")
    assert lead_check.settle(db, t.id, g.id) == "lead" and g.lead_identified_via == "whatsapp"


def test_personal_whatsapp_waits_for_the_read(db):
    from app.models.inquiry import Inquiry, InquirySource, InquiryStage

    t = _on(db)
    g = _person(db, t, source="whatsapp_personal")
    inq = Inquiry(
        id=str(uuid.uuid4()), tenant_id=t.id, guest_id=g.id, stage=InquiryStage.NEW, source=InquirySource.WA_DIRECT
    )
    db.add(inq)
    _wrote(db, t, g, "Need a villa for the weekend", {"source": "personal_bridge"})
    assert lead_check.settle(db, t.id, g.id) == "reading"
    inq.ai_analysis = {"contact_kind": {"kind": "guest"}}
    assert lead_check.settle(db, t.id, g.id) == "lead"


def test_any_other_way_in_counts_at_once(db):
    t = _on(db)
    form = _person(db, t, source="lead_form")
    assert form.lead_identified_at and form.lead_hold is None
    phone = _phone()
    called = _person(db, t, phone=phone)
    assert called.lead_hold == "reading"
    again = _person(db, t, source="website", phone=phone)  # the caller now fills in the website form
    assert again.id == called.id and again.lead_identified_at and again.lead_hold is None
    assert _leads(db, t) == 2


def test_a_booking_or_a_persons_word_counts(db):
    t = _on(db)
    owner = _user(db, t.id, UserRole.OWNER)
    booked, told = _person(db, t), _person(db, t)
    for g in (booked, told):
        _call(db, t, g, status="no-answer", seconds=0)
        lead_check.settle(db, t.id, g.id)
    prop = Property(id=str(uuid.uuid4()), tenant_id=t.id, name="Lake House", slug=uuid.uuid4().hex[:12])
    db.add(prop)
    db.flush()
    db.add(
        Stay(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            guest_id=booked.id,
            property_id=prop.id,
            check_in=date(2027, 1, 2),
            check_out=date(2027, 1, 4),
            status="confirmed",
        )
    )
    assert lead_check.settle(db, t.id, booked.id) == "lead"
    contact_types.set_type(db, owner, told, "guest")
    assert told.lead_identified_at and told.lead_hold is None and _leads(db, t) == 2


def test_one_person_on_three_channels_is_one_lead(db):
    t = _on(db)
    phone = _phone()
    ig, _ = identity_service.resolve_gid(db, t.id, "instagram_user_id", "ig-77", source="instagram")
    caller = _person(db, t, phone=phone)
    _call(db, t, caller, status="no-answer", seconds=0)
    lead_check.settle(db, t.id, caller.id)
    identity_service.add_signal(
        db, t.id, ig, "phone", phone, source="message_text"
    )  # they type the same number on Instagram
    person = db.query(Guest).filter_by(id=ig).one()
    _person(db, t, source="whatsapp", phone=phone)
    assert person.lead_identified_at and person.lead_hold is None
    assert _leads(db, t) == 1


def test_switched_off_nothing_is_held_and_everybody_held_counts_again(db):
    t = _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    assert _person(db, t).lead_identified_at  # off: as before
    contact_kind.put_settings(db, t, owner, True)
    held = _person(db, t)
    assert held.lead_identified_at is None
    contact_kind.put_settings(db, t, owner, False)
    assert held.lead_identified_at and held.lead_hold is None


def test_recheck_is_a_dry_run_until_applied_and_can_be_undone(db):
    t, other = _tenant(db), _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    missed, guest, unreadable, foreign = _person(db, t), _person(db, t), _person(db, t), _person(db, other)
    _call(db, t, missed, status="no-answer", seconds=0)
    _call(db, t, guest, kind="guest")
    _call(db, t, unreadable, ago=40)
    _call(db, other, foreign, status="no-answer", seconds=0)
    before = missed.lead_identified_at
    since = _now() - timedelta(days=3)
    contact_kind.put_settings(db, t, owner, True)
    want = {"checked": 3, "stay": 1, "kept": 0, "missed": 1, "unclear": 1}
    assert lead_check.recheck(db, t.id, since, apply=False) == want and _leads(db, t) == 3
    assert lead_check.recheck(db, t.id, since, apply=True) == want
    db.flush()
    assert _leads(db, t) == 1 and foreign.lead_identified_at
    contact_kind.put_settings(db, t, owner, False)
    db.flush()
    assert lead_check._aware(missed.lead_identified_at) == lead_check._aware(before) and _leads(db, t) == 3


def test_the_cleanup_never_removes_somebody_it_cannot_judge(db):
    from app.models.inquiry import Inquiry, InquirySource
    from app.models.pipeline_stage import PipelineStage

    t = _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    unread, hello, moved, entry = (_person(db, t, source="whatsapp_personal") for _ in range(4))
    _wrote(db, t, unread, "Interested in caravan travel", {"source": "personal_bridge"})
    _wrote(db, t, hello, "Hi", {"source": "personal_bridge"})
    for c in db.query(Conversation).filter(Conversation.tenant_id == t.id):
        c.source = "personal_bridge"
    for guest, key, is_entry in ((moved, "active", False), (entry, "general_enquiry", True)):
        stage = PipelineStage(id=str(uuid.uuid4()), tenant_id=t.id, key=key, label=key, category="valid",
                              order=1, is_valid_lead_entry=is_entry)
        db.add(stage)
        db.add(Inquiry(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=guest.id, source=InquirySource.WA_DIRECT,
                       stage_id=stage.id))
    for m in db.query(Message).filter(Message.tenant_id == t.id):
        m.created_at = _now() - timedelta(days=2)  # past the 24 hours HAIP gives itself to read
    db.flush()
    contact_kind.put_settings(db, t, owner, True)
    out = lead_check.recheck(db, t.id, _now() - timedelta(days=3), apply=True)
    assert out == {"checked": 4, "stay": 2, "kept": 2, "missed": 0, "unclear": 2}
    assert unread.lead_identified_at and moved.lead_identified_at
    assert hello.lead_identified_at is None and entry.lead_identified_at is None


# ─── The screen and its endpoints ─────────────────────────────────────────────


def _month():
    from app.services.date_presets import IST

    return _now().astimezone(IST).strftime("%Y-%m")


def test_the_screen_adds_up_joins_channels_and_hides_private_words(client, db):
    t, other = _on(db), _on(db)
    owner = _user(db, t.id, UserRole.OWNER, "Owner")
    guest, missed, vague, friend = (_person(db, t) for _ in range(4))
    _call(db, t, guest, kind="guest", ago=0)
    _wrote(db, t, guest, "Is the villa free on the 26th?")
    _call(db, t, missed, status="no-answer", seconds=0, ago=0)
    _call(db, t, vague, kind="unclear", ago=0)
    c = _call(db, t, friend, ago=0)
    c.ai_insights = {"contact_kind": {"kind": "personal", "reason": "A family matter", "quote": "come home for dinner"}}
    contact_kind.record(
        db, t.id, guest_id=friend.id, inquiry_id=None, verdict=c.ai_insights["contact_kind"], source="call"
    )
    foreign = _person(db, other)
    _call(db, other, foreign, kind="guest", ago=0)
    for g in (guest, missed, vague, friend):
        lead_check.settle(db, t.id, g.id)
    lead_check.settle(db, other.id, foreign.id)
    db.commit()
    r = client.get(f"/api/v1/lead-check?month={_month()}", headers=_headers(owner)).json()
    assert (r["leads"], r["not_guests"], r["missed"], r["unclear"], r["people"]) == (1, 1, 1, 1, 4)
    assert r["contacts"] == 5 and r["joined"] == 1 and len(r["rows"]) == 4  # the guest called and wrote: one person
    assert {s["place"] for s in r["example"]["steps"]} == {"staff_phones", "official_whatsapp"}
    private = next(x for x in r["rows"] if x["state"] == "not_guest")
    assert private["private"] and private["quote"] is None and private["reason"] is None
    assert "dinner" not in str(r)
    only = client.get(f"/api/v1/lead-check?month={_month()}&show=missed", headers=_headers(owner)).json()
    assert only["total"] == 1 and only["rows"][0]["guest_id"] == missed.id


def test_endpoints_are_for_the_owner_and_the_recheck_is_audited(client, db):
    from app.models.audit_event import AuditEvent

    t = _tenant(db)
    owner, agent = _user(db, t.id, UserRole.OWNER, "Owner"), _user(db, t.id, UserRole.CONCIERGE)
    g = _person(db, t)
    _call(db, t, g, status="no-answer", seconds=0, ago=0)
    db.commit()
    body = {"month": _month(), "apply": False}
    assert client.get("/api/v1/lead-check", headers=_headers(agent)).status_code == 403
    assert client.post("/api/v1/lead-check/recheck", json=body, headers=_headers(agent)).status_code == 403
    assert (
        client.post("/api/v1/lead-check/recheck", json=body, headers=_headers(owner)).status_code == 409
    )  # switched off
    bad = client.put(
        "/api/v1/ai-guest-check/settings", json={"enabled": True, "places": {"fax": "read"}}, headers=_headers(owner)
    )
    assert bad.status_code == 422
    ok = client.put(
        "/api/v1/ai-guest-check/settings",
        json={"enabled": True, "places": {"office_line": "read"}},
        headers=_headers(owner),
    )
    assert ok.json()["places"]["office_line"] == "read" and ok.json()["places"]["staff_phones"] == "read"
    dry = client.post("/api/v1/lead-check/recheck", json=body, headers=_headers(owner)).json()
    assert dry["missed"] == 1 and dry["applied"] is False
    db.expire_all()
    assert db.get(Guest, g.id).lead_identified_at is not None
    client.post("/api/v1/lead-check/recheck", json={**body, "apply": True}, headers=_headers(owner))
    db.expire_all()
    assert db.get(Guest, g.id).lead_hold == "missed"
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="lead_check.rechecked").count() == 1


# ─── Through the real call intake ─────────────────────────────────────────────


def test_ingest_holds_a_staff_phone_call_and_counts_an_answered_office_call(db, ingest):  # noqa: F811
    t = _on(db)
    db.commit()
    ingest(t.id, _payload("inbound", "+919811100001", provider="vobiz"))
    just_now = _payload("inbound", "+919811100002", provider="mobile_app")
    just_now.started_at = just_now.ended_at = _now().isoformat()
    ingest(t.id, just_now)
    db.expire_all()
    held = {g.phone: g.lead_hold for g in db.query(Guest).filter_by(tenant_id=t.id)}
    assert held == {"+919811100001": None, "+919811100002": "reading"}
    assert db.query(Call).filter_by(tenant_id=t.id).count() == 2  # both calls stay on the Calls page


def test_a_held_person_is_in_no_lead_list_count_or_queue(client, db):
    from app.models.inquiry import Inquiry, InquirySource, InquiryStage
    from app.services import work_queue_service

    t = _on(db)
    owner = _user(db, t.id, UserRole.OWNER, "Owner")
    g = _person(db, t)
    db.add(
        Inquiry(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            guest_id=g.id,
            stage=InquiryStage.NEW,
            source=InquirySource.INBOUND_CALL,
        )
    )
    _call(db, t, g, status="no-answer", seconds=0, ago=0)
    lead_check.settle(db, t.id, g.id)
    db.commit()
    assert client.get("/api/v1/leads", headers=_headers(owner)).json()["total"] == 0
    assert (
        lead_metrics.enquiry_counts(db, t.id, _now() - timedelta(days=1), _now() + timedelta(minutes=5))["created"] == 0
    )
    kinds = [i["kind"] for i in work_queue_service.build(db, t, None)["items"]]
    assert kinds == ["callback"]  # still a missed call to return, never a new lead
