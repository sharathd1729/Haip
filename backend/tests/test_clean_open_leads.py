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
