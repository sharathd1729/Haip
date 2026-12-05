"""Inbox Calls tab (Dec 2026): To call back with Called back / Not yet (a connected call with the same guest within 24 h,
either direction), Needs wrap-up, the tab badges, and the call fields on the conversation thread's call card."""
import uuid
from datetime import datetime, timedelta, timezone

from app.core.security import create_access_token
from app.models.call import Call, CallDirection, CallDisposition
from app.models.conversation import ChannelType, Conversation
from app.models.guest import Guest
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import call_callback_service
from app.services.conversation_timeline_service import get_conversation_timeline

NOW = datetime.now(timezone.utc)


def _h(tu):
    return {"Authorization": f"Bearer {tu['access_token']}"}


def _guest(db, tid, phone):
    g = Guest(id=str(uuid.uuid4()), tenant_id=tid, name="Ravi", phone=phone)
    db.add(g)
    db.commit()
    return g


def _call(db, tid, guest, *, direction="inbound", minutes_ago=60, duration=0, **kw):
    inbound = direction == "inbound"
    c = Call(id=str(uuid.uuid4()), tenant_id=tid, guest_id=guest.id if guest else None, ivr_provider="vobiz",
             ivr_call_id=f"v-{uuid.uuid4().hex[:10]}", direction=CallDirection(direction),
             from_number=(guest.phone if guest else kw.pop("number", "+919000000000")) if inbound else "+918000000000",
             to_number="+918000000000" if inbound else guest.phone, duration_seconds=duration,
             created_at=NOW - timedelta(minutes=minutes_ago), **kw)
    db.add(c)
    db.commit()
    return c


def _items(client, tu, **params):
    r = client.get("/api/v1/calls", params={"limit": 50, **params}, headers=_h(tu))
    assert r.status_code == 200, r.text
    return {i["id"]: i for i in r.json()["items"]}


def test_called_back_by_a_connected_call_in_either_direction(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    a, b, c, d = (_guest(db, tid, f"+91990000000{i}") for i in range(4))
    missed_a = _call(db, tid, a, minutes_ago=300)
    _call(db, tid, a, direction="outbound", minutes_ago=200, duration=95, ivr_dial_status="completed")   # we reached them
    missed_b = _call(db, tid, b, minutes_ago=300)
    _call(db, tid, b, minutes_ago=100, duration=60, human_disposition=CallDisposition.QUOTED)            # they called, we answered
    missed_c = _call(db, tid, c, minutes_ago=300)
    _call(db, tid, c, direction="outbound", minutes_ago=200, duration=0, ivr_dial_status="no-answer")    # not picked up
    asked_d = _call(db, tid, d, minutes_ago=90, duration=120, ai_disposition=CallDisposition.CALLBACK)   # "call me back"

    rows = _items(client, tenant_and_user, view="to_call_back")
    assert rows[missed_a.id]["called_back"] is True and rows[missed_a.id]["called_back_at"]
    assert rows[missed_b.id]["called_back"] is True
    assert rows[missed_c.id]["called_back"] is False
    assert rows[asked_d.id]["asked_callback"] is True and rows[asked_d.id]["called_back"] is False

    not_yet = _items(client, tenant_and_user, view="to_call_back", callback_state="not_yet")
    assert set(not_yet) == {missed_c.id, asked_d.id}
    assert set(_items(client, tenant_and_user, view="to_call_back", callback_state="called_back")) == {missed_a.id, missed_b.id}

    counts = client.get("/api/v1/calls/inbox-counts", headers=_h(tenant_and_user)).json()
    assert counts["to_call_back"] == 2 and counts["days"] == 7


def test_a_call_after_24_hours_is_not_a_callback(db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    g = _guest(db, tid, "+919911111111")
    missed = _call(db, tid, g, minutes_ago=60 * 30)
    _call(db, tid, g, direction="outbound", minutes_ago=60, duration=80, ivr_dial_status="completed")    # 29 h later
    assert call_callback_service.called_back_at(db, tid, [missed]) == {missed.id: None}


def test_needs_wrap_up_lists_answered_calls_nobody_wrapped_up(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    g = _guest(db, tid, "+919922222222")
    open_wrap = _call(db, tid, g, duration=200, ai_score_status="done", ai_disposition=CallDisposition.HOT)
    _call(db, tid, g, duration=200, ai_score_status="done", ai_disposition=CallDisposition.HOT, disposition_set_by="u1")
    _call(db, tid, g, duration=0, ai_score_status="done")                                               # missed
    rows = _items(client, tenant_and_user, view="needs_wrap_up")
    assert set(rows) == {open_wrap.id} and rows[open_wrap.id]["needs_wrap_up"] is True
    assert client.get("/api/v1/calls/inbox-counts", headers=_h(tenant_and_user)).json()["needs_wrap_up"] == 1


def test_thread_call_card_says_connected_and_outcome(db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    g = _guest(db, tid, "+919933333333")
    conv = Conversation(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, channel=ChannelType.WHATSAPP, is_open=True)
    db.add(conv)
    db.commit()
    _call(db, tid, g, minutes_ago=30)
    _call(db, tid, g, minutes_ago=10, duration=150, ai_score_status="done", ai_disposition=CallDisposition.QUOTED,
          ai_summary="Wants the Coorg trip for 4.")
    calls = [i["call"] for i in get_conversation_timeline(db, tid, conv.id)["items"] if i["type"] == "call"]
    missed, answered = calls
    assert missed["connected"] is False and missed["outcome"] is None
    assert answered["connected"] is True and answered["outcome"] == "quoted" and answered["needs_wrap_up"] is True


def test_unauthenticated_and_bad_view_are_refused(client, tenant_and_user):
    assert client.get("/api/v1/calls", params={"view": "to_call_back"}).status_code == 401
    assert client.get("/api/v1/calls/inbox-counts").status_code == 401
    assert client.get("/api/v1/calls", params={"view": "everything"}, headers=_h(tenant_and_user)).status_code == 422


def test_another_workspace_sees_none_of_these_calls(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    _call(db, tid, _guest(db, tid, "+919944444444"))
    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(other)
    db.flush()
    u = User(id=str(uuid.uuid4()), tenant_id=other.id, name="B", email=f"b-{uuid.uuid4().hex[:6]}@t.com",
             hashed_password="x", role=UserRole.OWNER, is_active=True)
    db.add(u)
    db.commit()
    tu = {"access_token": create_access_token({"sub": u.id, "tenant_id": other.id, "role": "owner"})}
    assert _items(client, tu, view="to_call_back") == {}
    assert client.get("/api/v1/calls/inbox-counts", headers=_h(tu)).json() == {"to_call_back": 0, "needs_wrap_up": 0, "days": 7}
