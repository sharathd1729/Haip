"""scripts/clean_open_leads.py: a missed call leaves the leads, a supplier the AI read is marked, an unread chat stays, the old
greeting stops being a reply, and a rollback (the dry run) leaves everything as it was."""

import uuid
from datetime import timedelta

from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource
from app.services import contact_kind
from scripts import clean_open_leads as script
from tests.test_lead_check import _call, _now, _person, _tenant, _user, _wrote


def _card(db, t, guest, **kw):
    i = Inquiry(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=guest.id, source=InquirySource.WA_DIRECT, **kw)
    db.add(i)
    db.flush()
    return i


def test_the_cleanup_and_its_dry_run(db):
    from app.models.user import UserRole

    t = _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    missed, supplier, unread = (
        _person(db, t, source=s) for s in ("ivr_call", "whatsapp_personal", "whatsapp_personal")
    )
    for g in (missed, supplier, unread):
        _card(db, t, g)
    _call(db, t, missed, status="no-answer", seconds=0)
    for g in (supplier, unread):
        _wrote(db, t, g, "Interested in caravan travel", {"source": "personal_bridge"})
    card = db.query(Inquiry).filter_by(guest_id=supplier.id).one()
    card.ai_analysis = {"contact_kind": {"kind": "vendor", "reason": "Sells tyres", "quote": "tyres"}}
    conv = db.query(Conversation).filter_by(tenant_id=t.id, guest_id=unread.id).one()
    greeting = Message(
        id=str(uuid.uuid4()),
        tenant_id=t.id,
        conversation_id=conv.id,
        direction=MessageDirection.OUTBOUND,
        channel=ChannelType.WHATSAPP,
        sender_kind="bridge_live",
        body="Thank you for contacting us! Please let us know how we can help.",
    )
    db.add(greeting)
    db.flush()
    for c in db.query(Conversation).filter_by(tenant_id=t.id):
        c.source = "personal_bridge"
    for m in db.query(Message).filter_by(tenant_id=t.id):
        m.created_at = _now() - timedelta(days=2) + timedelta(seconds=5 if m.id == greeting.id else 0)
    contact_kind.put_settings(db, t, owner, True)
    db.commit()

    want = {
        "greetings": 1,
        "marked_not_a_guest": {"vendor": 1},
        "checked": 2,
        "stay": 1,
        "kept": 1,
        "missed": 1,
        "unclear": 0,
    }
    assert [i.guest_id for i in script.unread(db, t.id)] == [unread.id]
    dry = db.begin_nested()  # the script's dry run is a rollback; in a test that has to be a savepoint
    assert script.clean(db, t.id) == want
    dry.rollback()
    db.expire_all()
    assert db.get(Guest, missed.id).lead_identified_at and db.get(Guest, supplier.id).contact_type is None
    assert script.clean(db, t.id) == want
    db.commit()
    assert db.get(Guest, missed.id).lead_hold == "missed" and db.get(Guest, supplier.id).contact_type == "vendor"
    assert [i.guest_id for i in script.open_leads(db, t.id) if i.guest_id == unread.id]


def _ai(monkeypatch, answer):
    asked = []

    class Fake:
        async def complete(self, **kw):
            asked.append(kw)
            return {"content": "", "tool_use": answer}

    monkeypatch.setattr("app.adapters.llm.get_llm", lambda *a, **k: Fake())
    return asked


def test_reading_asks_about_each_unjudged_chat_and_stores_the_answer(db, monkeypatch):
    t = _tenant(db)
    g = _person(db, t, source="whatsapp_personal")
    _card(db, t, g)
    _wrote(db, t, g, "We supply tyres for your caravans", {"source": "personal_bridge"})
    asked = _ai(monkeypatch, {"kind": "vendor", "reason": "Sells tyres", "quote": "We supply tyres"})

    assert script.read_chats(db, t.id) == (1, 1)
    assert "tyres" in asked[0]["user_message"]
    assert asked[0]["tools"][0]["input_schema"]["required"] == ["kind"]
    assert db.query(Inquiry).filter_by(guest_id=g.id).one().ai_analysis["contact_kind"]["kind"] == "vendor"
    assert script.read_chats(db, t.id) == (0, 0)  # judged once, never asked (or paid for) again


def test_an_unusable_answer_or_a_failed_call_judges_nobody(monkeypatch):
    _ai(monkeypatch, None)
    assert contact_kind.read(["hello"]) is None
    assert contact_kind.read([]) is None
    monkeypatch.setattr("app.adapters.llm.get_llm", lambda *a, **k: 1 / 0)
    assert contact_kind.read(["hello"]) is None


def test_the_summary_asks_again_when_its_reply_has_no_verdict(db, monkeypatch):
    from tests.test_ai_guest_check import _person as _lead, _summary_run, _tenant as _guest_tenant

    t = _guest_tenant(db)
    _, inq = _lead(db, t.id)
    asked = []
    monkeypatch.setattr(
        "app.workers.tasks.generate_ai_summary._ask_who",
        lambda texts: asked.append(texts) or {"kind": "guest", "reason": "Asks about a stay", "quote": None},
    )

    _summary_run(db, t.id, inq.id, None)  # the summary's reply leaves contact_kind out, as the live model does

    assert len(asked) == 1
    assert db.query(Inquiry).filter_by(id=inq.id).one().ai_analysis["contact_kind"]["kind"] == "guest"
