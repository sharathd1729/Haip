"""contact_noise: what needs no person, and the lead type a fresh chat starts with (Rathaa, Dec 2026 samples, synthetic copies)."""

import pytest

from app.services import contact_noise as n
from app.services.lead_auto_create import lead_type_for_message


@pytest.mark.parametrize(
    "text,why",
    [
        ("Stop updates", "opted_out"),
        ("STOP", "opted_out"),
        ("[template]", "business"),
        ("Hello! Welcome to Travelhomes - India's Trusted Caravan Rental Platform! Please select an option below.", "business"),
        ("Thanks for messaging us. We try to be as responsive as possible. For urgent please Call / Whatsapp +910000000000",
         "business"),
        (
            "Greetings from Jade Hospitality! Thank you for contacting us. Our team will get back to you shortly.",
            "business",
        ),
        ("Hi! Welcome to Travelhomes. Thanks for your message, for bookings call us on 90000 00000.", "business"),
        ("[ig_reel]", "shared_media"),
        ("[ig_post]", "shared_media"),
        ("Kk", "ack"),
        ("Okay", "ack"),
        ("Maybe later", "ack"),
        ("🙏", "ack"),
    ],
)
def test_needs_no_person(text, why):
    assert n.reason(text) == why


@pytest.mark.parametrize(
    "text",
    [
        "Price",
        "Send itinerary",
        "26, 27, 28 & 29 (4 days)",
        "Kabini",
        "[photo]",
        "[audio]",
        "ok but is the 26th free?",
        "Hello Ratha! I'd like to enquire about a caravan journey.",
    ],
)
def test_someone_should_look(text):
    assert n.reason(text) is None


def test_every_inbox_no_reply_body_is_noise_by_the_same_rule():
    assert [b for b in n.NO_REPLY_BODIES if n.reason(b) is None] == []


@pytest.mark.parametrize(
    "text,lead_type",
    [
        ("[template]", "vendor"),
        (
            "Greetings from Spa11 Luxury Spa! Thanks for your message. For bookings call us on 98450 00000, limited slots.",
            "vendor",
        ),
        ("We are a travel agency planning a group trip for clients", "b2b"),
        ("Hi, I'm a content creator, open to a collaboration?", "partner"),
        (
            "My partner and I want a weekend trip, any content on Coorg?",
            "guest",
        ),  # broad collab words made guests b2b before
        ("Is the caravan free on 19 Dec for 4 of us?", "guest"),
    ],
)
def test_lead_type_of_a_new_chat(text, lead_type):
    assert lead_type_for_message(text) == lead_type
