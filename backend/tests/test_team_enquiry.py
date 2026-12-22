"""A teammate's enquiry post (marked group, or forwarded) becomes a lead for the number in it, never for the teammate."""

from datetime import UTC, datetime, timedelta

from app.models.conversation import Conversation
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource
from app.services import team_enquiry, team_numbers
from app.services import whatsapp_personal_service as svc
from scripts import leads_from_team_posts as script
from tests.services.test_whatsapp_personal_service import _make_agent, _make_session, _make_tenant

TUE = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
MATE = "+919811100001"
POST = "98111 00077 asha\nthis friday to sunday\nhampi\n7 to 8 guests\nCaravan enquiry\n\n@919800000000"
REPOST = "@919800000000 — Asha (9811100077), caravan enquiry, this friday to sunday, 7 to 8 guests. Please connect!"


def _setup(db):
    t = _make_tenant(db)
    return t, _make_session(db, t.id, _make_agent(db, t.id).id)


def _say(db, session, mid, body, *, phone=MATE, group=False, direction="inbound"):
    return svc.ingest_chat_message(
        db,
        session,
        bridge_message_id=mid,
        direction=direction,
        body=body,
        occurred_at=datetime.now(UTC) - timedelta(minutes=1),
        from_phone=phone,
        chat_jid="120363000@g.us" if group else f"{phone[1:]}@s.whatsapp.net",
        chat_type="group" if group else "individual",
        chat_name="Enquiries team" if group else None,
    )


def _leads(db, t):
    return db.query(Inquiry).filter_by(tenant_id=t.id).all()


def test_the_post_is_read(db):
    t, _ = _setup(db)
    for text in (POST, REPOST):
        facts = team_enquiry.read(db, t.id, text, TUE)
        assert facts["phone"] == "+919811100077" and facts["name"].lower() == "asha"
        assert (facts["check_in"], facts["check_out"], facts["adults"]) == ("2026-12-25", "2026-12-27", 8)
    assert "9811100077" not in facts["note"] and "@" not in facts["note"]
    other = team_enquiry.read(db, t.id, "+91 98111 00077 ,Ravi, / 26th-28th dec, 10 pax, / enquiry", TUE)
    assert (other["name"], other["check_in"], other["check_out"], other["adults"]) == (
        "Ravi",
        "2026-12-26",
        "2026-12-28",
        10,
    )
    assert team_enquiry.read(db, t.id, "call the driver on 9811100077", TUE) == {}  # no enquiry words
    assert team_enquiry.read(db, t.id, "enquiry: 9811100077 or 9822200088?", TUE) == {}  # whose?


def test_a_marked_group_makes_one_lead_and_an_unmarked_one_none(db):
    t, session = _setup(db)
    first = _say(db, session, "g1", "hello all", group=True)
    _say(db, session, "g2", POST, group=True)
    assert _leads(db, t) == []  # not marked yet

    db.get(Conversation, first.conversation_id).labels = ["Enquiries"]
    db.commit()
    _say(db, session, "g3", POST, group=True)
    _say(db, session, "g4", REPOST, group=True, direction="outbound")
    (lead,) = _leads(db, t)
    guest = db.get(Guest, lead.guest_id)
    assert guest.name.lower() == "asha" and guest.lead_identified_at is not None
    assert lead.source == InquirySource.PHONE and lead.adults == 8 and lead.special_requests.startswith("Team note:")


def test_a_teammates_forward_is_a_lead_for_the_guest_not_the_teammate(db):
    t, session = _setup(db)
    team_numbers.add(db, t, MATE, "colleague", None)
    db.commit()
    message = _say(db, session, "f1", POST)
    (lead,) = _leads(db, t)
    assert lead.guest_id != message.conversation.guest_id
    assert db.get(Guest, message.conversation.guest_id).lead_identified_at is None


def test_catching_up_is_dry_until_apply(db):
    t, session = _setup(db)
    first = _say(db, session, "c1", POST, group=True)
    _say(db, session, "c2", REPOST, group=True)
    db.get(Conversation, first.conversation_id).labels = ["Enquiries"]
    db.commit()
    dry = script.run(db, t.id, 30, apply=False)
    assert (dry["enquiry_posts"], dry["new_leads"]) == (2, 1) and _leads(db, t) == []
    assert script.run(db, t.id, 30, apply=True)["new_leads"] == 1 and len(_leads(db, t)) == 1
    assert script.run(db, t.id, 30, apply=True)["new_leads"] == 0
