"""A website's "Enquire on WhatsApp" message fills the lead's date, guests and occasion, and marks it as from the Website."""

import uuid
from datetime import UTC, date, datetime, timedelta

from app.models.inquiry import Inquiry, InquirySource
from app.services import enquiry_form, lead_sources
from scripts import fill_from_enquiry_form as script
from tests.services.test_whatsapp_personal_service import _make_agent, _make_session, _make_tenant
from tests.test_lead_check import _person, _tenant, _wrote

FORM = """Hello! I'd like to enquire about a caravan journey.

Name: Asha
Phone: 98000 00000
Travel date: 25 Dec 2026
Guests: 3
Occasion: Weekend Getaway"""
SENT = date(2026, 12, 12)


def test_the_form_is_read():
    assert enquiry_form.read(FORM, SENT) == {
        "check_in": "2026-12-25",
        "adults": 3,
        "occasion": "Weekend Getaway",
        "website": True,
    }
    other = "*Check-in:* 5/1/2027\n*Check-out:* 2027-01-07\n*Guests:* 4 adults"
    assert enquiry_form.read(other, SENT) == {"check_in": "2027-01-05", "check_out": "2027-01-07", "adults": 4, "website": False}
    assert enquiry_form.read("Date: 25 Dec", SENT) == {}  # one line proves nothing
    assert enquiry_form.read("can we come on 25 Dec, 3 of us?", SENT) == {}
    assert enquiry_form.read("Travel date: not sure\nGuests: a few", SENT) == {}


def _card(db, t, guest, **kw):
    i = Inquiry(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=guest.id, source=InquirySource.WA_DIRECT, **kw)
    db.add(i)
    db.flush()
    return i


def test_a_personal_whatsapp_form_fills_the_lead_as_it_arrives(db):
    from app.services import whatsapp_personal_service as svc

    t = _make_tenant(db)
    session = _make_session(db, t.id, _make_agent(db, t.id).id)
    message = svc.ingest_chat_message(
        db,
        session,
        bridge_message_id="f1",
        direction="inbound",
        body=FORM,
        occurred_at=datetime.now(UTC) - timedelta(minutes=1),
        from_phone="+919811100022",
        chat_jid="919811100022@s.whatsapp.net",
    )
    lead = db.query(Inquiry).filter_by(id=message.conversation.inquiry_id).one()
    assert (str(lead.check_in), lead.adults, lead.occasion) == ("2026-12-25", 3, "Weekend Getaway")
    assert lead.source == InquirySource.WEBSITE
    website = next(s for s in lead_sources.DEFAULT_SOURCES if s["key"] == "website")
    assert lead.source.value in lead_sources._BY_SOURCE[website["rules"][0]]


def test_the_one_time_fill_only_fills_what_is_empty(db):
    t = _tenant(db)
    fresh = _person(db, t, source="whatsapp_personal")
    typed = _person(db, t, source="whatsapp_personal")
    _card(db, t, fresh)
    _card(db, t, typed, adults=6)
    for g in (fresh, typed):
        _wrote(db, t, g, FORM, {"source": "personal_bridge"})

    leads, fields = script.fill(db, t.id)

    assert leads == 2 and fields["check_in"] == 2 and fields["adults"] == 1
    assert db.query(Inquiry).filter_by(guest_id=typed.id).one().adults == 6
    assert script.fill(db, t.id)[0] == 0  # a second run changes nothing
