"""One person = one card (owner, 13 Dec 2026, Rathaa). A guest who called and also wrote on Instagram before HAIP knew they
were one person showed as two cards in the Leads list once the Instagram chat shared the number and the two records were
merged. The merge now folds the duplicate open card into the person's main card (identity_resolution._fold_open_inquiries),
and undoing the merge puts it back.
"""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest

from app.models.call import Call, CallDirection
from app.models.conversation import ChannelType, Conversation
from app.models.guest import Guest
from app.models.guest_merge_event import GuestMergeEvent
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.models.pipeline_stage import PipelineStage
from app.models.property import Property, Stay
from app.models.task import Task
from app.models.tenant import Tenant
from app.services import identity_resolution, identity_service, lead_qualification_service
from tests.conftest import seed_capabilities

pytestmark = pytest.mark.usefixtures("capabilities_seeded")

PHONE = "+919845612345"
NOW = datetime.now(UTC)


def _tenant(db):
    t = Tenant(
        id=str(uuid.uuid4()), name="T", slug=f"fold-{uuid.uuid4().hex[:6]}", plan="growth", timezone="Asia/Kolkata"
    )
    db.add(t)
    db.commit()
    seed_capabilities(db, t.id)
    return t


def _stages(db, tid):
    out = {}
    for key, cat, order, lost in (
        ("rnr", "invalid", 1, False),
        ("active", "valid", 4, False),
        ("lost", "valid", 6, True),
    ):
        st = PipelineStage(
            id=str(uuid.uuid4()), tenant_id=tid, key=key, label=key, category=cat, order=order, is_closed_lost=lost
        )
        db.add(st)
        out[key] = st
    db.flush()
    return out


def _guest(db, tid, value, itype):
    gid, _ = identity_service.resolve_gid(db, tid, itype, value, source="test", guest_fields={"name": "G"})
    return db.query(Guest).filter_by(id=gid).one()


def _card(db, tid, guest, stage, *, minutes_ago=10, source=InquirySource.META_IG, **kw):
    q = Inquiry(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        guest_id=guest.id,
        stage=InquiryStage.NEW,
        stage_id=stage.id,
        source=source,
        created_at=NOW - timedelta(minutes=minutes_ago),
        **kw,
    )
    db.add(q)
    db.flush()
    return q


def _visible(db, tid):
    return {
        i.id for i in db.query(Inquiry).filter(Inquiry.tenant_id == tid, Inquiry.qualification_status != "unqualified")
    }


def _caller_and_instagram(db, tid, st, **ig_card):
    """The live case: a call card (RNR, missed call) and an Instagram card (Active) for one person, not yet linked."""
    caller = _guest(db, tid, PHONE, "phone")
    call_card = _card(db, tid, caller, st["rnr"], minutes_ago=5, source=InquirySource.ORGANIC_CALL)
    call = Call(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        guest_id=caller.id,
        inquiry_id=call_card.id,
        ivr_provider="mobile_app",
        ivr_call_id=f"c-{uuid.uuid4().hex[:8]}",
        direction=CallDirection.INBOUND,
        from_number=PHONE,
        to_number="+918000000000",
        duration_seconds=0,
    )
    task = Task(id=str(uuid.uuid4()), tenant_id=tid, guest_id=caller.id, inquiry_id=call_card.id, title="Call back")
    voice = Conversation(
        id=str(uuid.uuid4()), tenant_id=tid, guest_id=caller.id, inquiry_id=call_card.id, channel=ChannelType.VOICE
    )
    ig = _guest(db, tid, "ig-555", "instagram_user_id")
    ig_card_row = _card(db, tid, ig, st["active"], minutes_ago=7, **ig_card)
    db.add_all([call, task, voice])
    db.commit()
    return caller, call_card, call, task, voice, ig, ig_card_row


def test_sharing_the_number_on_instagram_leaves_one_card_with_everything_on_it(db):
    t = _tenant(db)
    st = _stages(db, t.id)
    caller, call_card, call, task, voice, ig, ig_card = _caller_and_instagram(db, t.id, st, check_in="2026-12-28")
    call_card.adults = 4
    db.commit()
    assert _visible(db, t.id) == {call_card.id, ig_card.id}  # two cards for one person (the bug)

    identity_service.add_signal(db, t.id, ig.id, "phone", "98456 12345", source="message_text")
    db.commit()
    db.expire_all()
    assert _visible(db, t.id) == {ig_card.id}  # the Active card is the person's one card
    folded = db.get(Inquiry, call_card.id)
    assert folded.folded_into_id == ig_card.id and folded.stage == InquiryStage.GHOSTED
    assert (db.get(Call, call.id).inquiry_id, db.get(Task, task.id).inquiry_id) == (ig_card.id, ig_card.id)
    assert db.get(Conversation, voice.id).inquiry_id == ig_card.id
    assert db.get(Inquiry, ig_card.id).adults == 4  # a detail only the call card had
    assert db.get(Inquiry, ig_card.id).check_in == "2026-12-28"  # the main card's own details stay

    # nothing re-shows it, and a new call from the person goes to the main card
    lead_qualification_service.refresh_qualification_status(db, t.id, folded)
    assert folded.qualification_status == "unqualified"
    from app.services.inquiry_service import get_or_create_from_call

    survivor = db.get(Inquiry, ig_card.id).guest_id
    assert get_or_create_from_call(db, t.id, survivor, direction="inbound", answered=True).id == ig_card.id


def test_undoing_the_merge_brings_the_card_back_as_it_was(db):
    t = _tenant(db)
    st = _stages(db, t.id)
    caller, call_card, call, task, voice, ig, ig_card = _caller_and_instagram(db, t.id, st)
    call_card.adults = 4
    db.commit()
    identity_service.add_signal(db, t.id, ig.id, "phone", PHONE, source="message_text")
    db.commit()
    event = db.query(GuestMergeEvent).filter_by(tenant_id=t.id).one()
    assert event.moved["folded_inquiries"][0]["folded"] == call_card.id

    identity_resolution.unmerge_guests(db, t.id, event.id, actor_user_id=None)
    db.expire_all()
    assert _visible(db, t.id) == {call_card.id, ig_card.id}
    back = db.get(Inquiry, call_card.id)
    assert back.folded_into_id is None and back.stage == InquiryStage.NEW and back.guest_id == caller.id
    assert (db.get(Call, call.id).inquiry_id, db.get(Task, task.id).inquiry_id) == (call_card.id, call_card.id)
    assert db.get(Inquiry, ig_card.id).adults is None  # what it took from the call card goes back


def test_another_trip_keeps_its_own_card(db):
    t = _tenant(db)
    st = _stages(db, t.id)
    caller, call_card, *_rest, ig, ig_card = _caller_and_instagram(db, t.id, st, check_in="2026-12-28")
    call_card.check_in = "2027-02-14"
    db.commit()
    identity_service.add_signal(db, t.id, ig.id, "phone", PHONE, source="message_text")
    db.commit()
    assert _visible(db, t.id) == {call_card.id, ig_card.id}


def test_cards_with_money_or_a_closed_stage_are_never_folded(db):
    t = _tenant(db)
    st = _stages(db, t.id)
    caller, call_card, *_rest, ig, ig_card = _caller_and_instagram(db, t.id, st)
    prop = Property(
        id=str(uuid.uuid4()), tenant_id=t.id, name="Ratha 1", slug=f"r-{uuid.uuid4().hex[:6]}", type="caravan"
    )
    db.add(prop)
    db.flush()
    for g, card in ((caller, call_card), (ig, ig_card)):  # both have a booking
        db.add(
            Stay(
                id=str(uuid.uuid4()),
                tenant_id=t.id,
                guest_id=g.id,
                property_id=prop.id,
                inquiry_id=card.id,
                check_in=date.today(),
                check_out=date.today() + timedelta(days=1),
                status="confirmed",
            )
        )
    db.commit()
    identity_service.add_signal(db, t.id, ig.id, "phone", PHONE, source="message_text")
    db.commit()
    assert _visible(db, t.id) == {call_card.id, ig_card.id}

    t2 = _tenant(db)
    st2 = _stages(db, t2.id)
    caller2 = _guest(db, t2.id, PHONE, "phone")
    lost = _card(db, t2.id, caller2, st2["lost"])
    ig2 = _guest(db, t2.id, "ig-777", "instagram_user_id")
    open_card = _card(db, t2.id, ig2, st2["active"])
    db.commit()
    identity_service.add_signal(db, t2.id, ig2.id, "phone", PHONE, source="message_text")
    db.commit()
    assert _visible(db, t2.id) == {lost.id, open_card.id}  # a Lost card is history, not a duplicate


def test_a_persons_own_earlier_cards_are_left_alone(db):
    t = _tenant(db)
    st = _stages(db, t.id)
    ig = _guest(db, t.id, "ig-888", "instagram_user_id")
    first = _card(db, t.id, ig, st["active"], minutes_ago=60)
    second = _card(db, t.id, ig, st["active"], minutes_ago=30)  # e.g. a new trip a person started by hand
    _guest(db, t.id, PHONE, "phone")  # a caller with no card at all
    db.commit()
    identity_service.add_signal(db, t.id, ig.id, "phone", PHONE, source="message_text")
    db.commit()
    assert _visible(db, t.id) == {first.id, second.id}


def test_folded_cards_are_not_counted_as_spam_and_other_workspaces_are_untouched(db):
    from app.services import business_overview_service  # noqa: F401 -- the spam count's filter lives there

    t, other = _tenant(db), _tenant(db)
    st, st_other = _stages(db, t.id), _stages(db, other.id)
    _caller, call_card, *_rest, ig, ig_card = _caller_and_instagram(db, t.id, st)
    elsewhere = _card(db, other.id, _guest(db, other.id, PHONE, "phone"), st_other["rnr"])
    db.commit()
    identity_service.add_signal(db, t.id, ig.id, "phone", PHONE, source="message_text")
    db.commit()
    spam = (
        db.query(Inquiry)
        .filter(
            Inquiry.tenant_id == t.id, Inquiry.qualification_status == "unqualified", Inquiry.folded_into_id.is_(None)
        )
        .count()
    )
    assert spam == 0 and db.get(Inquiry, call_card.id).folded_into_id == ig_card.id
    assert db.get(Inquiry, elsewhere.id).folded_into_id is None and elsewhere.id in _visible(db, other.id)


def test_the_lead_page_links_a_folded_card_to_the_main_one(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    st = _stages(db, tid)
    _caller, call_card, *_rest, ig, ig_card = _caller_and_instagram(db, tid, st)
    identity_service.add_signal(db, tid, ig.id, "phone", PHONE, source="message_text")
    db.commit()
    hdr = {"Authorization": f"Bearer {tenant_and_user['access_token']}"}
    assert client.get(f"/api/v1/leads/{call_card.id}", headers=hdr).json()["folded_into_id"] == ig_card.id
    assert client.get(f"/api/v1/leads/{ig_card.id}", headers=hdr).json()["folded_into_id"] is None
