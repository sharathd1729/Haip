"""The phone's automatic greeting on a personal WhatsApp is not somebody answering (Ratha, 22 Dec 2026)."""

from datetime import UTC, datetime, timedelta

from app.services.whatsapp_personal_service import is_auto_reply

GREETING = "Thank you for contacting us! Please let us know how we can help you."
NOW = datetime(2026, 12, 22, 9, 25, tzinfo=UTC)


def test_a_long_message_seconds_after_the_guest_is_automatic():
    assert is_auto_reply(GREETING, NOW + timedelta(seconds=4), NOW)
    assert is_auto_reply(GREETING, NOW, NOW.replace(tzinfo=None))


def test_a_person_is_not():
    assert not is_auto_reply(GREETING, NOW + timedelta(minutes=2), NOW)  # they took their time
    assert not is_auto_reply("Yes, it is free", NOW + timedelta(seconds=8), NOW)  # short: a person can type that
    assert not is_auto_reply(GREETING, NOW, None)  # nobody wrote first
    assert not is_auto_reply(GREETING, NOW - timedelta(seconds=30), NOW)  # sent before the guest wrote


def test_the_greeting_leaves_the_guest_new_and_waiting(db):
    from app.services import whatsapp_personal_service as svc
    from app.services import work_queue_signals
    from tests.services.test_whatsapp_personal_service import _make_agent, _make_session, _make_tenant

    t = _make_tenant(db)
    session = _make_session(db, t.id, _make_agent(db, t.id).id)
    at = datetime.now(UTC) - timedelta(minutes=3)
    kw = {"from_phone": "+919811100011", "chat_jid": "919811100011@s.whatsapp.net"}
    asked = svc.ingest_chat_message(
        db,
        session,
        bridge_message_id="g1",
        direction="inbound",
        body="interested in caravan travel",
        occurred_at=at,
        **kw,
    )
    greeting = svc.ingest_chat_message(
        db,
        session,
        bridge_message_id="g2",
        direction="outbound",
        body=GREETING,
        occurred_at=at + timedelta(seconds=4),
        **kw,
    )
    assert greeting.sender_kind == "automation_away"
    guest_id = asked.conversation.guest_id
    assert work_queue_signals.touch_rows(db, t.id, {guest_id: at - timedelta(minutes=1)}) == []
    person = svc.ingest_chat_message(
        db,
        session,
        bridge_message_id="g3",
        direction="outbound",
        body="Yes, which dates?",
        occurred_at=at + timedelta(minutes=2),
        **kw,
    )
    assert person.sender_kind == "bridge_live"
    assert len(work_queue_signals.touch_rows(db, t.id, {guest_id: at - timedelta(minutes=1)})) == 1
