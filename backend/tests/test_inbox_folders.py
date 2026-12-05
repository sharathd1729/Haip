"""Inbox restructure (Dec 2026): the Needs you / AI handling / My WhatsApp / Done tabs, the row state badge, the
"Needs approval" filter, heat and stage filters (inbox_service.state_parts / apply_folder)."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.core.security import create_access_token
from app.models.conversation import ChannelType, Conversation, Message
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquiryStage
from app.models.pipeline_stage import PipelineStage
from app.models.tenant import Tenant
from app.models.user import User, UserRole

NOW = datetime.now(timezone.utc)


def _h(tu):
    return {"Authorization": f"Bearer {tu['access_token']}"}


def _conv(db, tenant_id, *, channel=ChannelType.WHATSAPP, source=None, is_open=True, ai_mode=None, snoozed_until=None,
          inquiry_id=None):
    g = Guest(id=str(uuid.uuid4()), tenant_id=tenant_id, name="Asha", phone=f"+9198{uuid.uuid4().int % 10**8:08d}")
    db.add(g)
    db.flush()
    c = Conversation(id=str(uuid.uuid4()), tenant_id=tenant_id, guest_id=g.id, channel=channel, source=source,
                     is_open=is_open, ai_mode=ai_mode, snoozed_until=snoozed_until, inquiry_id=inquiry_id,
                     last_message_at=NOW.isoformat())
    db.add(c)
    db.commit()
    return c


def _msg(db, c, direction, minutes_ago, **kw):
    db.add(Message(id=str(uuid.uuid4()), tenant_id=c.tenant_id, conversation_id=c.id, direction=direction,
                   channel="whatsapp", body=kw.pop("body", "hello"), created_at=NOW - timedelta(minutes=minutes_ago), **kw))
    db.commit()


def _bot_reply(db, c, minutes_ago, **kw):
    _msg(db, c, "outbound", minutes_ago, is_ai_generated=True, was_approved=True, sent_autonomously=True, **kw)


def _autonomous(db, tenant):
    tenant.wa_ai_mode_default = "autonomous"
    db.commit()


def _ids(client, tu, **params):
    r = client.get("/api/v1/conversations", params=params, headers=_h(tu))
    assert r.status_code == 200, r.text
    return {row["id"]: row for row in r.json()}


def test_guest_message_nobody_answered_needs_you(client, db, tenant_and_user):
    c = _conv(db, tenant_and_user["tenant"].id)
    _msg(db, c, "inbound", 10)
    rows = _ids(client, tenant_and_user, folder="needs_you")
    assert rows[c.id]["inbox_state"] == "needs_you"
    assert c.id not in _ids(client, tenant_and_user, folder="ai_handling")
    assert c.id not in _ids(client, tenant_and_user, folder="done")


def test_bot_replying_is_ai_handling_and_a_handover_needs_you(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _autonomous(db, tenant)
    bot = _conv(db, tenant.id)
    _msg(db, bot, "inbound", 10)
    _bot_reply(db, bot, 9)
    handed = _conv(db, tenant.id, ai_mode="off")          # guest asked for a person: AI off, only the bot's ack went out
    _msg(db, handed, "inbound", 10)
    _bot_reply(db, handed, 9, body="A person will call you")
    flagged = _conv(db, tenant.id)                         # the bot answered but said a person should follow up
    _msg(db, flagged, "inbound", 10)
    _bot_reply(db, flagged, 9, ai_needs_human_reason="custom quote")

    ai = _ids(client, tenant_and_user, folder="ai_handling")
    assert set(ai) == {bot.id} and ai[bot.id]["inbox_state"] == "ai"
    needs = _ids(client, tenant_and_user, folder="needs_you")
    assert {handed.id, flagged.id} <= set(needs) and bot.id not in needs

    # Take over = AI off + a person: the chat leaves AI handling and waits for that person's reply in Needs you.
    r = client.patch(f"/api/v1/conversations/{bot.id}", json={"ai_enabled": False, "assigned_to": tenant_and_user["user"].id},
                     headers=_h(tenant_and_user))
    assert r.status_code == 200
    assert client.get(f"/api/v1/conversations/{bot.id}", headers=_h(tenant_and_user)).json()["inbox_state"] == "needs_you"


def test_pending_ai_draft_is_needs_approval(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    held = _conv(db, tid)
    _msg(db, held, "inbound", 10)
    _msg(db, held, "outbound", 9, is_ai_generated=True, was_approved=None)
    plain = _conv(db, tid)
    _msg(db, plain, "inbound", 10)
    rows = _ids(client, tenant_and_user, folder="needs_you", needs_approval="true")
    assert set(rows) == {held.id} and rows[held.id]["has_ai_draft"] is True
    counts = client.get("/api/v1/conversations/counts", headers=_h(tenant_and_user)).json()
    assert counts["needs_you"] == 2 and counts["needs_approval"] == 1 and counts["ai_handling"] == 0
    assert "needs_reply" in counts      # the old chip counts stay for other callers


def test_done_holds_resolved_and_waiting_on_guest(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    replied = _conv(db, tid)                               # a person answered last: the guest's turn
    _msg(db, replied, "inbound", 30)
    _msg(db, replied, "outbound", 20)
    closed = _conv(db, tid, is_open=False)
    _msg(db, closed, "inbound", 30)
    snoozed = _conv(db, tid, snoozed_until=NOW + timedelta(hours=3))
    _msg(db, snoozed, "inbound", 5)
    done = _ids(client, tenant_and_user, folder="done")
    assert done[replied.id]["inbox_state"] == "waiting"
    assert done[closed.id]["inbox_state"] == "done"
    assert snoozed.id not in _ids(client, tenant_and_user, folder="needs_you")   # "Later" until the snooze ends


def test_my_whatsapp_is_the_personal_bridge_only(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    mine = _conv(db, tid, source="personal_bridge")
    _msg(db, mine, "inbound", 5)
    official = _conv(db, tid)
    _msg(db, official, "inbound", 5)
    assert set(_ids(client, tenant_and_user, folder="my_whatsapp")) == {mine.id}
    assert mine.id not in _ids(client, tenant_and_user, folder="needs_you")


def test_heat_and_stage_filters(client, db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    stage = PipelineStage(id=str(uuid.uuid4()), tenant_id=tid, key="site_visit", label="Site visit", order=3, category="valid")
    db.add(stage)
    db.flush()
    hot = _conv(db, tid)
    inq = Inquiry(id=str(uuid.uuid4()), tenant_id=tid, guest_id=hot.guest_id, stage=InquiryStage.RESPONDING, stage_id=stage.id)
    db.add(inq)
    hot.inquiry_id = inq.id
    db.commit()
    _msg(db, hot, "inbound", 60)
    cold = _conv(db, tid)
    _msg(db, cold, "inbound", 60 * 24 * 20)
    assert set(_ids(client, tenant_and_user, heat="hot")) == {hot.id}
    assert cold.id in _ids(client, tenant_and_user, heat="cold")
    assert set(_ids(client, tenant_and_user, stage_id=stage.id)) == {hot.id}


def test_unauthenticated_is_refused(client):
    assert client.get("/api/v1/conversations", params={"folder": "needs_you"}).status_code == 401
    assert client.get("/api/v1/conversations/counts").status_code == 401


def test_invalid_folder_is_rejected(client, tenant_and_user):
    assert client.get("/api/v1/conversations", params={"folder": "spam"}, headers=_h(tenant_and_user)).status_code == 422


def test_another_workspace_never_sees_these_chats(client, db, tenant_and_user):
    c = _conv(db, tenant_and_user["tenant"].id)
    _msg(db, c, "inbound", 5)
    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(other)
    db.flush()
    u = User(id=str(uuid.uuid4()), tenant_id=other.id, name="B", email=f"b-{uuid.uuid4().hex[:6]}@t.com",
             hashed_password="x", role=UserRole.OWNER, is_active=True)
    db.add(u)
    db.commit()
    tu = {"access_token": create_access_token({"sub": u.id, "tenant_id": other.id, "role": "owner"})}
    assert _ids(client, tu, folder="needs_you") == {}
    assert client.get("/api/v1/conversations/counts", headers=_h(tu)).json()["needs_you"] == 0
    assert client.get(f"/api/v1/conversations/{c.id}", headers=_h(tu)).status_code == 404
