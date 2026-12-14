"""Is this a lead? New numbers whose calls all went unanswered (owner, 14 Dec 2026; services/call_lead_check.py).

Pinned: a new number whose only calls went unanswered (ours not picked up, or theirs not answered) is asked about, and still
counts as a lead meanwhile; a call somebody answered (the transcript and AI read decide), a person who wrote, a number known
from another channel, a booked person and anyone whose contact type a person set are not asked; "Yes, a lead" stores guest
(so the question stops and the AI guest check leaves them alone), "Not a lead" hides them from the leads; an agent sees the
calls they made or took and unowned missed calls, not a colleague's; another workspace never shows.
"""

import uuid
from datetime import UTC, datetime, timedelta

from app.models.call import Call, CallDirection
from app.models.conversation import ChannelType, Conversation, Message
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.models.property import Property, Stay
from app.models.user import UserRole
from app.services import call_lead_check
from tests.api.test_reports_leads import _headers, _tenant, _user


def _now():
    return datetime.now(UTC)


def _number(db, tid, name="+919812345678", via="call", owner=None):
    """A person whose number reached HAIP through a call (call_ingest), with the enquiry the call made."""
    g = Guest(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        name=name,
        phone=f"+9197{uuid.uuid4().int % 10**8:08d}",
        lead_identified_at=_now() - timedelta(hours=2),
        lead_identified_via=via,
    )
    db.add(g)
    db.flush()
    inq = Inquiry(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        guest_id=g.id,
        stage=InquiryStage.NEW,
        source=InquirySource.OUTBOUND_CALL,
        assigned_to=owner.id if owner else None,
        created_at=_now() - timedelta(hours=2),
    )
    db.add(inq)
    db.flush()
    return g, inq


def _call(db, tid, g, inq, *, outbound=True, status="no-answer", duration=0, agent=None, hours_ago=1):
    db.add(
        Call(
            id=str(uuid.uuid4()),
            tenant_id=tid,
            guest_id=g.id,
            inquiry_id=inq.id,
            ivr_provider="mobile_app",
            ivr_call_id=f"m-{uuid.uuid4().hex[:8]}",
            agent_id=agent.id if agent else None,
            direction=CallDirection.OUTBOUND if outbound else CallDirection.INBOUND,
            from_number="+918000000000",
            to_number=g.phone,
            duration_seconds=duration,
            ivr_dial_status=status,
            created_at=_now() - timedelta(hours=hours_ago),
        )
    )
    db.flush()


def test_only_new_numbers_nobody_spoke_to_are_asked(db):
    t = _tenant(db)
    tried, i1 = _number(db, t.id, "Tried")
    _call(db, t.id, tried, i1)  # we called, no answer
    missed, i2 = _number(db, t.id, "+91 98765 43210")
    _call(db, t.id, missed, i2, outbound=False, hours_ago=3)  # they called, nobody answered
    spoke, i3 = _number(db, t.id, "Spoke")
    _call(db, t.id, spoke, i3, status="completed", duration=140)  # answered: the AI read decides
    wrote, i4 = _number(db, t.id, "Wrote")
    _call(db, t.id, wrote, i4)
    conv = Conversation(
        id=str(uuid.uuid4()), tenant_id=t.id, guest_id=wrote.id, channel=ChannelType.WHATSAPP, is_open=True
    )
    db.add(conv)
    db.flush()
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            conversation_id=conv.id,
            direction="inbound",
            channel=ChannelType.WHATSAPP,
            body="Hi, for Saturday",
            created_at=_now(),
        )
    )
    known, i5 = _number(db, t.id, "From WhatsApp", via="whatsapp")  # number came from a chat
    _call(db, t.id, known, i5)
    decided, i6 = _number(db, t.id, "Decided")
    decided.contact_type = "vendor"
    _call(db, t.id, decided, i6)
    booked, i7 = _number(db, t.id, "Booked")
    _call(db, t.id, booked, i7)
    prop = Property(id=str(uuid.uuid4()), tenant_id=t.id, name="Ratha 1", slug=f"r-{uuid.uuid4().hex[:6]}")
    db.add(prop)
    db.flush()
    db.add(
        Stay(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            guest_id=booked.id,
            property_id=prop.id,
            inquiry_id=i7.id,
            check_in=_now().date(),
            check_out=_now().date() + timedelta(days=2),
            status="confirmed",
        )
    )
    db.commit()

    rows = call_lead_check.pending(db, t.id)
    assert [r["name"] for r in rows] == ["Tried", None]  # newest call first; a phone number is no name
    assert rows[1]["direction"] == "inbound" and rows[1]["number_end"] and rows[0]["inquiry_id"] == i1.id
    # Until a person answers, they are still leads (nothing above changed them).
    assert all(g.lead_identified_at is not None for g in (tried, missed))


def test_yes_a_lead_stops_the_question_and_not_a_lead_hides_them(client, db):
    t = _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    yes, i1 = _number(db, t.id, "Yes person")
    _call(db, t.id, yes, i1, agent=owner)
    no, i2 = _number(db, t.id, "Supplier")
    _call(db, t.id, no, i2, agent=owner)
    db.commit()
    h = _headers(owner)

    body = client.get("/api/v1/work-queue/number-checks", headers=h).json()
    assert body["count"] == 2
    assert client.get(f"/api/v1/leads/{i1.id}", headers=h).json()["number_check"]["direction"] == "outbound"

    assert (
        client.put(f"/api/v1/leads/{i1.id}/contact-type", json={"contact_type": "guest"}, headers=h).status_code == 200
    )
    db.refresh(yes)
    assert yes.contact_type == "guest"  # stored: the question stops, the AI leaves them alone
    assert client.get(f"/api/v1/leads/{i1.id}", headers=h).json()["number_check"] is None

    assert (
        client.put(f"/api/v1/leads/{i2.id}/contact-type", json={"contact_type": "vendor"}, headers=h).status_code == 200
    )
    assert client.get("/api/v1/work-queue/number-checks", headers=h).json()["count"] == 0
    listed = {c["inquiry_id"] for c in client.get("/api/v1/leads", headers=h).json()["leads"]}
    assert i1.id in listed and i2.id not in listed  # not a lead: off the Leads list


def test_an_agent_sees_their_own_calls_and_unowned_missed_calls_only(client, db):
    t = _tenant(db)
    agent = _user(db, t.id, UserRole.CONCIERGE)
    peer = _user(db, t.id, UserRole.CONCIERGE)
    mine, i1 = _number(db, t.id, "Mine")
    _call(db, t.id, mine, i1, agent=agent)
    theirs, i2 = _number(db, t.id, "Theirs")
    _call(db, t.id, theirs, i2, agent=peer)
    office, i3 = _number(db, t.id, "Office line")
    _call(db, t.id, office, i3, outbound=False)  # missed, nobody's yet
    db.commit()
    names = {r["name"] for r in client.get("/api/v1/work-queue/number-checks", headers=_headers(agent)).json()["items"]}
    assert names == {"Mine", "Office line"}


def test_another_workspace_never_shows(client, db):
    t, other = _tenant(db), _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    g, inq = _number(db, other.id, "Elsewhere")
    _call(db, other.id, g, inq)
    db.commit()
    assert client.get("/api/v1/work-queue/number-checks", headers=_headers(owner)).json() == {"count": 0, "items": []}
    assert call_lead_check.pending(db, t.id) == []


def test_needs_sign_in(client):
    assert client.get("/api/v1/work-queue/number-checks").status_code == 401
