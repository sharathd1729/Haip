"""Ad opening lines (ad_opening_lines, 17 Dec 2026). Pinned: a chat whose FIRST typed guest message carries a listed line is
an ad lead (case / dash / spacing ignored), a later message never counts, other workspaces untouched, a comment source is
upgraded and comes back when the line is removed, a real ad is never touched, new DMs are tagged at once, repeated openers
are suggested, short lines refused; the Lead source report moves those leads to Campaign under the line's name."""

import uuid
from datetime import UTC, date, datetime, timedelta

from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.inquiry import InquirySource
from app.models.lead_attribution import LeadAttribution
from app.services import ad_opening_lines as aol
from app.services import lead_paid
from app.services import lead_source_daily as lsd
from app.services import lead_sources
from tests.api.test_reports_leads import _lead, _tenant
from tests.test_lead_source_daily import _real

LINE = "JLR x Ratha - Exclusive Caravan Itineraries"
AD_TEXT = "please share JLR x Ratha – Exclusive Caravan Itineraries"
NOW = datetime(2026, 12, 17, 6, 0, tzinfo=UTC)


def _chat(db, inq, *texts, at=None):
    at = at or datetime(2026, 12, 3, 6, 0, tzinfo=UTC)
    conv = Conversation(
        id=str(uuid.uuid4()),
        tenant_id=inq.tenant_id,
        guest_id=inq.guest_id,
        inquiry_id=inq.id,
        channel=ChannelType.INSTAGRAM,
        created_at=at,
    )
    db.add(conv)
    db.flush()
    for n, text in enumerate(texts):
        db.add(
            Message(
                id=str(uuid.uuid4()),
                tenant_id=inq.tenant_id,
                conversation_id=conv.id,
                channel=ChannelType.INSTAGRAM,
                direction=MessageDirection.INBOUND,
                body=text,
                created_at=at + timedelta(seconds=n),
            )
        )
    db.flush()
    return conv


def _ig_lead(db, tenant_id, phone):
    return _real(
        db,
        _lead(
            db, tenant_id, phone=phone, source=InquirySource.META_IG, created_at=datetime(2026, 12, 3, 6, 0, tzinfo=UTC)
        ),
    )


def test_match_ignores_case_dashes_and_spacing_and_needs_a_real_line():
    assert aol.match(AD_TEXT, [LINE]) == LINE
    assert aol.match("hi, how much for coorg?", [LINE]) is None
    assert aol.clean_lines(["  hi there ", LINE, LINE.upper()]) == [LINE]  # too short + duplicate dropped
    assert lead_sources.check({"ad_lines": ["hi"]})
    assert lead_sources.check({"ad_lines": [LINE]}) is None


def test_saving_a_line_marks_past_chats_and_the_report_moves_them_to_campaign(db):
    t, other = _tenant(db), _tenant(db)
    ad = _ig_lead(db, t.id, "+919845100001")
    _chat(db, ad, "[ig_reel]", AD_TEXT)  # first TYPED message is the ad's text
    later = _ig_lead(db, t.id, "+919845100002")
    _chat(db, later, "how much for 2 days?", AD_TEXT)  # the line comes later: not an ad lead
    away = _ig_lead(db, other.id, "+919845100003")
    _chat(db, away, AD_TEXT)  # another workspace

    out = lead_sources.put_settings(db, t, None, {"ad_lines": [LINE]})
    assert out["chats_tagged"] == 1 and out["ad_lines"] == [LINE]
    assert lead_paid.classify(db, t.id, [ad, later]) == {ad.id: lead_paid.PAID, later.id: lead_paid.ORGANIC}
    assert db.query(LeadAttribution).filter_by(tenant_id=other.id).count() == 0

    rep = lsd.build(db, t, date(2026, 12, 1), date(2026, 12, 17))
    day3 = rep["days"][2]["cells"]
    assert day3["campaign"]["valid"] + day3["campaign"]["invalid"] == 1
    assert day3["social_media"]["valid"] + day3["social_media"]["invalid"] == 1
    assert [a["ad"] for a in rep["by_ad"]] == [LINE]

    assert lead_sources.put_settings(db, t, None, {"ad_lines": [LINE]})["chats_tagged"] == 0  # unchanged: nothing re-run
    removed = lead_sources.put_settings(db, t, None, {"ad_lines": []})
    assert removed["chats_untagged"] == 1
    assert lead_paid.classify(db, t.id, [ad])[ad.id] == lead_paid.ORGANIC


def test_a_comment_source_is_upgraded_and_restored_and_a_real_ad_is_never_touched(db):
    t = _tenant(db)
    commented = _ig_lead(db, t.id, "+919845100011")
    c1 = _chat(db, commented, AD_TEXT)
    db.add(
        LeadAttribution(
            tenant_id=t.id,
            conversation_id=c1.id,
            guest_id=commented.guest_id,
            destination_channel="instagram",
            source_type="comment",
            source_url="https://ig/p/1",
            first_message_at=c1.created_at,
        )
    )
    real = _ig_lead(db, t.id, "+919845100012")
    c2 = _chat(db, real, AD_TEXT)
    db.add(
        LeadAttribution(
            tenant_id=t.id,
            conversation_id=c2.id,
            guest_id=real.guest_id,
            destination_channel="instagram",
            source_type="ad",
            ad_id="ad-9",
            headline="Real ad",
            first_message_at=c2.created_at,
        )
    )
    db.flush()

    assert aol.tag_past(db, t.id, [LINE], now=NOW) == 1
    row = db.query(LeadAttribution).filter_by(conversation_id=c1.id).one()
    assert (row.source_type, row.headline) == ("ad", LINE)
    assert db.query(LeadAttribution).filter_by(conversation_id=c2.id).one().headline == "Real ad"

    assert aol.untag(db, t.id, []) == 1
    row = db.query(LeadAttribution).filter_by(conversation_id=c1.id).one()
    assert (row.source_type, row.source_url) == ("comment", "https://ig/p/1")


def test_a_new_dm_is_tagged_at_once_and_repeated_openers_are_suggested(db):
    t = _tenant(db)
    fresh = _ig_lead(db, t.id, "+919845100021")
    conv = _chat(db, fresh, AD_TEXT, at=NOW - timedelta(hours=1))
    assert aol.tag_conversation(db, t.id, conv.id, [LINE]) is True
    assert aol.tag_conversation(db, t.id, conv.id, [LINE]) is False  # once
    assert aol.tag_conversation(db, t.id, conv.id, []) is False

    for n in range(3):
        _chat(
            db,
            _ig_lead(db, t.id, f"+91984510003{n}"),
            "Can I know more about the Coorg trip?",
            at=NOW - timedelta(days=2),
        )
    _chat(db, _ig_lead(db, t.id, "+919845100039"), "hi", at=NOW - timedelta(days=2))
    sug = aol.suggestions(db, t.id, [LINE], now=NOW)
    assert sug == [{"text": "Can I know more about the Coorg trip?", "chats": 3}]
