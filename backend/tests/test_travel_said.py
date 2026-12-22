"""A rough travel time in the guest's words counts as a travel date for the valid-lead rule (owner, 22 Dec 2026)."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.inquiry import InquirySource
from app.services import lead_validity, travel_said
from tests.api.test_reports_leads import _lead, _tenant


@pytest.mark.parametrize(
    "text,expected",
    [
        ("This will be mid january", "mid january"),
        ("thinking of 26th of Jan", "26th of Jan"),
        ("20-22 Dec for us", "20-22 Dec"),
        ("Jan 26 onwards", "Jan 26"),
        ("sometime in March", "in March"),
        ("January end works", "January end"),
        ("Is it free this weekend?", "this weekend"),
        ("Price for New Year?", "New Year"),
        ("2nd week", "2nd week"),
        ("second week of January", "second week of January"),
        ("last week of January", "last week of January"),
        ("last week of this month", "last week of this month"),
        ("next week maybe", "next week"),
        ("around month end", "month end"),
        ("I saw your ad last week", None),
        ("I will call you next week", None),
        ("may I know the price", None),
        ("Happy New Year!", None),
        ("we are 4 adults", None),
        ("I want to market my brand", None),
    ],
)
def test_phrase(text, expected):
    assert travel_said.phrase(text) == expected


def _say(db, inq, text, at, direction=MessageDirection.INBOUND):
    conv = Conversation(
        id=str(uuid.uuid4()), tenant_id=inq.tenant_id, guest_id=inq.guest_id, channel=ChannelType.INSTAGRAM
    )
    db.add(conv)
    db.flush()
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=inq.tenant_id,
            conversation_id=conv.id,
            direction=direction,
            channel=ChannelType.INSTAGRAM,
            body=text,
            created_at=at,
        )
    )
    db.flush()


def test_rough_date_makes_the_lead_valid_and_only_the_guests_own_recent_words_count(db):
    t, other = _tenant(db), _tenant(db)
    now = datetime.now(UTC)
    said, ours, old, elsewhere = (
        _lead(db, x.id, phone=p, source=InquirySource.WA_DIRECT, created_at=now)
        for x, p in ((t, "+919845200001"), (t, "+919845200002"), (t, "+919845200003"), (other, "+919845200004"))
    )
    _say(db, said, "This will be mid january", now)
    _say(db, ours, "Shall we book mid january?", now, MessageDirection.OUTBOUND)  # we asked; they have not said
    _say(db, old, "we come in March", now - timedelta(days=200))  # an earlier trip
    _say(db, elsewhere, "mid january", now)
    views = lead_validity.classify_many(db, t.id, [said, ours, old])
    assert views[said.id]["status"] == "valid" and views[said.id]["travel_said"] == "mid january"
    assert views[said.id]["notes"] == ["Travel: mid january"]
    assert views[ours.id]["status"] == views[old.id]["status"] == "invalid"
    assert travel_said.for_inquiries(db, t.id, [elsewhere]) == {}
    assert lead_validity.valid_inquiry_ids(db, t.id, [said.id, ours.id]) == {said.id}
