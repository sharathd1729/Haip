"""Personal and business WhatsApp are two chats per guest (services/wa_threads.py, migration 245)."""
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.models.conversation import ChannelType, Conversation, Message
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquiryStage
from app.models.tenant import Tenant
from app.services import wa_booking_messages, wa_campaign_inbox, wa_threads
from app.services import whatsapp_personal_service as personal
from app.services.identity_resolution import _fold_open_conversations
from app.services.identity_service import add_signal
from scripts import split_personal_business_whatsapp as split
from tests.services.test_whatsapp_personal_service import _make_session

NOW = datetime.now(timezone.utc)


@pytest.fixture
def w(db, tenant_and_user):
    tenant, user = tenant_and_user["tenant"], tenant_and_user["user"]
    phone = "+9198" + str(uuid.uuid4().int)[:8]
    g = Guest(id=str(uuid.uuid4()), tenant_id=tenant.id, name="Asha Rao", phone=phone)
    db.add(g)
    db.flush()
    add_signal(db, tenant.id, g.id, "phone", phone, source="test")
    inq = Inquiry(id=str(uuid.uuid4()), tenant_id=tenant.id, guest_id=g.id, stage=InquiryStage.NEW)
    db.add(inq)
    db.commit()
    return SimpleNamespace(tenant=tenant, tid=tenant.id, uid=user.id, guest=g, phone=phone, inq=inq, jid=f"{phone[1:]}@s.whatsapp.net")


def _conv(db, w, source=None, **kw):
    c = Conversation(id=str(uuid.uuid4()), tenant_id=w.tid, guest_id=w.guest.id, channel=ChannelType.WHATSAPP, source=source,
                     is_open=kw.pop("is_open", True), last_message_at=NOW.isoformat(), **kw)
    db.add(c)
    db.commit()
    return c


def _msg(db, w, conv, body, source=None, direction="outbound", minutes=0, **kw):
    meta = {"source": source, "chat_jid": w.jid} if source else {"kind": "campaign"}
    m = Message(id=str(uuid.uuid4()), tenant_id=w.tid, conversation_id=conv.id, direction=direction, channel=ChannelType.WHATSAPP,
                body=body, channel_metadata=meta, created_at=NOW - timedelta(minutes=minutes), **kw)
    db.add(m)
    db.commit()
    return m


def _personal(db, w, **kw):
    return _conv(db, w, wa_threads.PERSONAL, inquiry_id=w.inq.id, assigned_to=w.uid, ai_mode="off", **kw)


def _official_in(db, w, body="Send itinerary"):
    from app.workers.tasks.whatsapp import _handle_inbound_message
    with patch("app.workers.tasks.concierge_draft.concierge_draft.apply_async"):
        _handle_inbound_message(db, w.tenant, {"id": f"wamid.{uuid.uuid4().hex}", "from": w.phone.lstrip("+"), "type": "text",
                                               "text": {"body": body}}, contacts=[])
    db.commit()


def _campaign(db, w):
    camp = SimpleNamespace(id="c1", name="New Year")
    tpl = SimpleNamespace(id="t1", name="ny", components=[{"type": "BODY", "text": "Hello"}])
    rec = SimpleNamespace(guest_id=w.guest.id, phone=w.phone, name="Asha Rao")
    return db.get(Message, wa_campaign_inbox.record_send(db, w.tid, camp, tpl, rec, [], {"messages": [{"id": f"wamid.{uuid.uuid4().hex}"}]}))


def test_a_broadcast_never_lands_in_the_personal_chat_and_keeps_the_lead(db, w):
    p = _personal(db, w)
    conv = db.get(Conversation, _campaign(db, w).conversation_id)
    assert conv.id != p.id and conv.source is None and conv.is_open
    assert (conv.inquiry_id, conv.assigned_to, conv.ai_mode) == (w.inq.id, w.uid, "off")
    assert db.get(Conversation, _campaign(db, w).conversation_id).id == conv.id      # the second one joins the same chat


def test_a_reply_to_the_business_number_opens_its_own_chat_and_no_second_lead(db, w):
    p = _personal(db, w)
    _official_in(db, w)
    db.refresh(p)
    conv = wa_threads.open_thread(db, w.tid, w.guest.id)
    assert p.is_personal_bridge and p.is_open and conv.id != p.id and conv.inquiry_id == w.inq.id
    assert [m.body for m in db.query(Message).filter_by(conversation_id=conv.id, direction="inbound")] == ["Send itinerary"]
    assert db.query(Inquiry).filter_by(tenant_id=w.tid, guest_id=w.guest.id).count() == 1


def test_a_staff_phone_message_stays_out_of_the_business_chat_and_makes_no_lead(db, w):
    w.inq.stage = InquiryStage.BOOKED                      # a booked guest writing on the staff phone is not a new enquiry
    official = _conv(db, w, inquiry_id=w.inq.id)
    m = personal.ingest_chat_message(db, _make_session(db, w.tid, w.uid), bridge_message_id="b1", from_phone=w.phone, from_name="Asha",
                                     body="Hi, one more question", chat_jid=w.jid)
    conv = db.get(Conversation, m.conversation_id)
    assert conv.id != official.id and conv.is_personal_bridge and conv.inquiry_id == w.inq.id
    assert db.query(Inquiry).filter_by(tenant_id=w.tid, guest_id=w.guest.id).count() == 1


def test_a_booking_message_uses_the_business_chat(db, w):
    p = _personal(db, w)
    assert wa_booking_messages._open_conversation(db, w.tenant, w.guest.id).id != p.id


def test_only_on_staff_phone_ends_when_the_guest_writes_to_the_business_number(db, w):
    assert not wa_threads.only_on_staff_phone(db, w.tid, w.guest.id)
    _personal(db, w)
    _campaign(db, w)                                       # our own broadcast is not the guest using the number
    assert wa_threads.only_on_staff_phone(db, w.tid, w.guest.id)
    _official_in(db, w)
    assert not wa_threads.only_on_staff_phone(db, w.tid, w.guest.id)


def test_another_workspace_never_sees_the_chat(db, w):
    _personal(db, w)
    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:8]}")
    db.add(other)
    db.commit()
    assert wa_threads.open_thread(db, other.id, w.guest.id, personal=True) is None
    assert not wa_threads.only_on_staff_phone(db, other.id, w.guest.id)
    assert sum(split.run(db, other.id).values()) == 0


def test_merging_two_guests_folds_like_with_like(db, w):
    keep_p, keep_b = _personal(db, w), _conv(db, w)
    dup = Guest(id=str(uuid.uuid4()), tenant_id=w.tid, name="Asha", phone="+919800000001")
    db.add(dup)
    db.flush()
    c = Conversation(id=str(uuid.uuid4()), tenant_id=w.tid, guest_id=dup.id, channel=ChannelType.WHATSAPP, source=wa_threads.PERSONAL, is_open=True)
    db.add(c)
    db.flush()
    m = _msg(db, w, c, "on the staff phone", "personal_bridge")
    folds = _fold_open_conversations(db, w.tid, dup.id, w.guest.id)
    db.refresh(m)
    assert m.conversation_id == keep_p.id != keep_b.id and folds[0]["closed"] == c.id


def test_clean_up_moves_both_ways_keeps_notes_and_finds_nothing_the_second_time(db, w):
    p = _personal(db, w)
    mine = _msg(db, w, p, "from the staff phone", "personal_bridge", minutes=30)
    note = _msg(db, w, p, "a note", minutes=20, is_internal=True)
    blast = _msg(db, w, p, "broadcast", minutes=10)
    out = split.run(db, w.tid)
    db.commit()
    db.expire_all()
    b = wa_threads.open_thread(db, w.tid, w.guest.id)
    assert blast.conversation_id == b.id and {mine.conversation_id, note.conversation_id} == {p.id}
    assert (b.inquiry_id, b.assigned_to, b.ai_mode, b.source) == (w.inq.id, w.uid, "off", None)
    assert out["to_business_messages"] == 1 and out["chats_opened"] == 1 and out["chats_closed_empty"] == 0
    assert datetime.fromisoformat(p.last_message_at) < datetime.fromisoformat(b.last_message_at)
    late = _msg(db, w, b, "typed on the phone", "personal_bridge", minutes=5)      # the other way round
    assert split.run(db, w.tid)["to_personal_messages"] == 1
    db.commit()
    db.expire_all()
    assert late.conversation_id == p.id
    assert sum(split.run(db, w.tid).values()) == 0


def test_clean_up_opens_a_personal_chat_that_later_phone_messages_find(db, w):
    b = _conv(db, w, inquiry_id=w.inq.id)
    _msg(db, w, b, "to the business number", direction="inbound", minutes=9)
    old = _msg(db, w, b, "to the staff phone", "personal_bridge", direction="inbound", minutes=5)
    split.run(db, w.tid)
    db.commit()
    db.expire_all()
    p = wa_threads.open_thread(db, w.tid, w.guest.id, personal=True)
    assert old.conversation_id == p.id != b.id and p.channel_conversation_id == w.jid
    m = personal.ingest_chat_message(db, _make_session(db, w.tid, w.uid), bridge_message_id="b2", from_phone=w.phone, body="More", chat_jid=w.jid)
    assert m.conversation_id == p.id


def test_a_broadcast_chat_joins_the_lead_the_guest_became_on_the_staff_phone(db, w):
    b = _conv(db, w)                                       # opened by a broadcast, no lead on it
    w.inq.stage = InquiryStage.BOOKED
    _personal(db, w)
    _official_in(db, w, "Can we add a day?")
    db.refresh(b)
    assert b.inquiry_id == w.inq.id and db.query(Inquiry).filter_by(guest_id=w.guest.id).count() == 1


def test_a_booked_guest_with_only_a_broadcast_chat_makes_no_lead_on_the_staff_phone(db, w):
    w.inq.stage = InquiryStage.BOOKED
    _conv(db, w)
    m = personal.ingest_chat_message(db, _make_session(db, w.tid, w.uid), bridge_message_id="b3", from_phone=w.phone, body="Hi", chat_jid=w.jid)
    assert db.get(Conversation, m.conversation_id).inquiry_id == w.inq.id
    assert db.query(Inquiry).filter_by(guest_id=w.guest.id).count() == 1


def test_a_staff_phone_chat_joins_a_lead_made_on_the_business_number(db, w):
    p = _conv(db, w, wa_threads.PERSONAL, channel_conversation_id=w.jid)
    _conv(db, w, inquiry_id=w.inq.id)
    personal.ingest_chat_message(db, _make_session(db, w.tid, w.uid), bridge_message_id="b4", from_phone=w.phone, body="Hi", chat_jid=w.jid)
    db.refresh(p)
    assert p.inquiry_id == w.inq.id


def test_clean_up_reopens_the_phones_own_chat_instead_of_a_second_one(db, w):
    p = _conv(db, w, wa_threads.PERSONAL, is_open=False, channel_conversation_id=w.jid)
    b = _conv(db, w, inquiry_id=w.inq.id)
    _msg(db, w, b, "business", direction="inbound", minutes=9)
    old = _msg(db, w, b, "phone", "personal_bridge", minutes=5)
    out = split.run(db, w.tid)
    db.commit()
    db.expire_all()
    assert old.conversation_id == p.id and p.is_open and p.inquiry_id == w.inq.id and out["chats_opened"] == 0


def test_an_answer_on_the_staff_phone_stops_a_drip(db, w):
    from app.services.flow_engine import _evaluate_condition
    b, p = _conv(db, w), _personal(db, w)
    _msg(db, w, b, "template", minutes=10)
    assert _evaluate_condition(db, w.tid, w.guest.id, b.id, {"condition": "not_replied"})
    _msg(db, w, p, "yes please", "personal_bridge", direction="inbound", minutes=5)
    assert not _evaluate_condition(db, w.tid, w.guest.id, b.id, {"condition": "not_replied"})


def test_a_chat_never_joins_a_lead_that_was_merged_away(db, w):
    gone = Inquiry(id=str(uuid.uuid4()), tenant_id=w.tid, guest_id=w.guest.id, stage=InquiryStage.NEW, folded_into_id=w.inq.id,
                   created_at=NOW + timedelta(minutes=1))
    db.add(gone)
    _conv(db, w)
    p = _conv(db, w, wa_threads.PERSONAL)
    wa_threads.link_lead(db, p)
    assert p.inquiry_id == w.inq.id


def test_a_closed_business_chat_does_not_end_the_staff_phone_hold(db, w):
    b = _conv(db, w, is_open=False)
    _msg(db, w, b, "long ago", direction="inbound", minutes=900)
    _personal(db, w)
    assert wa_threads.only_on_staff_phone(db, w.tid, w.guest.id)


def test_the_index_allows_one_open_chat_of_each_kind(db, w):
    if db.get_bind().dialect.name != "postgresql":
        pytest.skip("partial unique index: PostgreSQL only")
    if not db.execute(text("SELECT 1 FROM pg_indexes WHERE indexname = 'ix_conversations_one_open_per_guest_channel'")).first():
        db.execute(text("CREATE UNIQUE INDEX ix_conversations_one_open_per_guest_channel ON conversations "
                        "(tenant_id, guest_id, channel, (COALESCE(source, '') = 'personal_bridge')) WHERE is_open = true"))
        db.commit()
    _personal(db, w)
    _conv(db, w)
    for source in (None, wa_threads.PERSONAL):
        with pytest.raises(IntegrityError):
            _conv(db, w, source)
        db.rollback()
