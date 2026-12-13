"""A reply typed in the Instagram app shows in HAIP (echo webhook, process_instagram_echo).

Ratha, 13 Dec 2026: the owner answered ~200 waiting chats from the Instagram app and none of it reached HAIP. Every chat
stayed in "Needs you" and zero "Instagram app" messages existed in any thread. The account had never been subscribed to the
`message_echoes` webhook field (Instagram Login lists it apart from `messages`), so Meta sent no echoes at all. These tests
pin what happens once echoes arrive: the reply lands in the guest's existing thread as a person's reply, the chat counts
as answered, older AI drafts expire, nothing answers it back, HAIP's own sends are not filed twice, and one workspace's
echo never touches another workspace.
"""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from app.core.encryption import encrypt_credentials
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.guest_identity import GuestIdentity
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.services import inbox_service
from app.workers.tasks import process_instagram_dm as mod

GUEST_IG = "igsid-guest-1"


class _NoClose:
    def __init__(self, db):
        self._db = db

    def __getattr__(self, name):
        return getattr(self._db, name)

    def close(self):
        pass


def _workspace(db, account: str) -> Tenant:
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"t-{uuid.uuid4().hex[:8]}", plan="growth")
    db.add(t)
    db.flush()
    db.add(
        Integration(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            kind="instagram",
            status="active",
            credentials_kms_blob=encrypt_credentials({"access_token": "IGtok"}),
            config={"instagram_business_account_id": account},
        )
    )
    db.flush()
    return t


def _guest_with_thread(db, tenant: Tenant, *, is_open=True, wrote_minutes_ago=30) -> tuple[Guest, Conversation]:
    g = Guest(id=str(uuid.uuid4()), tenant_id=tenant.id, name="Guest")
    db.add(g)
    db.flush()
    db.add(
        GuestIdentity(
            id=str(uuid.uuid4()),
            tenant_id=tenant.id,
            guest_id=g.id,
            identity_type="instagram_user_id",
            identity_value=GUEST_IG,
            source="instagram",
            confidence=0.70,
        )
    )
    conv = Conversation(
        id=str(uuid.uuid4()), tenant_id=tenant.id, guest_id=g.id, channel=ChannelType.INSTAGRAM, is_open=is_open
    )
    db.add(conv)
    db.flush()
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=tenant.id,
            conversation_id=conv.id,
            channel=ChannelType.INSTAGRAM,
            direction=MessageDirection.INBOUND,
            body="Details please",
            channel_message_id=f"in-{uuid.uuid4().hex}",
            created_at=datetime.now(UTC) - timedelta(minutes=wrote_minutes_ago),
        )
    )
    db.commit()
    return g, conv


def _echo(account: str, mid: str = "mid-app-1", text: str = "Hi, sharing the trip details here") -> dict:
    return {
        "ig_account_id": account,
        "recipient_id": GUEST_IG,
        "message_id": mid,
        "text": text,
        "attachments": [],
        "timestamp": int(datetime.now(UTC).timestamp() * 1000),
    }


def _run(db, payload: dict) -> dict:
    with patch.object(mod, "SessionLocal", return_value=_NoClose(db)):
        return mod.process_instagram_echo.run(payload)


def _needs_you_ids(db, tenant: Tenant) -> set:
    base = db.query(Conversation).filter(Conversation.tenant_id == tenant.id)
    return {c.id for c in inbox_service.apply_folder(db, base, tenant.id, folder="needs_you").all()}


def test_an_app_reply_lands_in_the_guests_thread_and_takes_it_out_of_needs_you(db):
    t = _workspace(db, "ig-biz-a")
    _guest, conv = _guest_with_thread(db, t)
    assert conv.id in _needs_you_ids(db, t)

    assert _run(db, _echo("ig-biz-a"))["status"] == "ok"

    msg = db.query(Message).filter_by(tenant_id=t.id, channel_message_id="mid-app-1").one()
    assert msg.conversation_id == conv.id
    assert msg.direction == MessageDirection.OUTBOUND and msg.sender_name == "Instagram app"
    assert msg.sender_kind == "human" and not msg.sent_autonomously and not msg.is_ai_generated
    assert db.query(Conversation).filter_by(tenant_id=t.id).count() == 1  # no second thread
    assert conv.id not in _needs_you_ids(db, t)


def test_it_counts_as_a_person_contacting_the_guest(db):
    from app.services.work_queue_signals import contact_message_filters

    t = _workspace(db, "ig-biz-a")
    _g, conv = _guest_with_thread(db, t)
    _run(db, _echo("ig-biz-a"))
    hit = db.query(Message.id).filter(Message.conversation_id == conv.id, *contact_message_filters()).all()
    assert len(hit) == 1


def test_it_never_starts_an_ai_reply_or_an_automation(db):
    t = _workspace(db, "ig-biz-a")
    _guest_with_thread(db, t)

    def boom(*a, **k):
        raise AssertionError("an echo must never be answered")

    with (
        patch("app.workers.tasks.concierge_draft.concierge_draft.apply_async", side_effect=boom),
        patch("app.workers.tasks.concierge_draft.concierge_draft.delay", side_effect=boom),
        patch("app.services.ig_keyword_match.find_matching_rule", side_effect=boom),
        patch("app.services.ig_automation.handle_payload", side_effect=boom),
        patch("app.services.ig_dm_form.handle_inbound", side_effect=boom),
    ):
        assert _run(db, _echo("ig-biz-a"))["status"] == "ok"


def test_a_pending_ai_draft_written_before_the_reply_expires(db):
    from app.services.ai_draft_expiry import is_expired

    t = _workspace(db, "ig-biz-a")
    _g, conv = _guest_with_thread(db, t)
    draft = Message(
        id=str(uuid.uuid4()),
        tenant_id=t.id,
        conversation_id=conv.id,
        channel=ChannelType.INSTAGRAM,
        direction=MessageDirection.OUTBOUND,
        body="AI draft",
        is_ai_generated=True,
        created_at=datetime.now(UTC) - timedelta(minutes=20),
    )
    db.add(draft)
    db.commit()

    _run(db, _echo("ig-biz-a"))
    db.refresh(draft)
    assert is_expired(draft)


def test_haips_own_send_echoing_back_is_not_filed_again(db):
    t = _workspace(db, "ig-biz-a")
    _g, conv = _guest_with_thread(db, t)
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            conversation_id=conv.id,
            channel=ChannelType.INSTAGRAM,
            direction=MessageDirection.OUTBOUND,
            body="Bot reply",
            channel_message_id="mid-haip-1",
            sender_kind="automation",
        )
    )
    db.commit()

    assert _run(db, _echo("ig-biz-a", mid="mid-haip-1", text="Bot reply"))["status"] == "duplicate"
    assert db.query(Message).filter_by(tenant_id=t.id, channel_message_id="mid-haip-1").count() == 1


def test_a_person_haip_has_never_seen_is_skipped_not_invented(db):
    t = _workspace(db, "ig-biz-a")
    guests_before = db.query(Guest).filter_by(tenant_id=t.id).count()
    out = _run(db, _echo("ig-biz-a"))
    assert out == {"status": "skipped", "reason": "unknown recipient"}
    assert db.query(Guest).filter_by(tenant_id=t.id).count() == guests_before
    assert db.query(GuestIdentity).filter_by(tenant_id=t.id, identity_value=GUEST_IG).count() == 0


def test_a_closed_thread_gets_the_reply_and_stays_closed(db):
    t = _workspace(db, "ig-biz-a")
    _g, conv = _guest_with_thread(db, t, is_open=False)
    _run(db, _echo("ig-biz-a"))
    db.refresh(conv)
    assert db.query(Message).filter_by(channel_message_id="mid-app-1").one().conversation_id == conv.id
    assert conv.is_open is False and db.query(Conversation).filter_by(tenant_id=t.id).count() == 1


def test_one_workspaces_echo_never_reaches_another_workspace(db):
    a = _workspace(db, "ig-biz-a")
    b = _workspace(db, "ig-biz-b")
    _gb, conv_b = _guest_with_thread(db, b)  # the same Instagram person is a guest of B only

    out = _run(db, _echo("ig-biz-a"))  # A's account messaged them: A has no such guest
    assert out["reason"] == "unknown recipient"
    assert db.query(Message).filter_by(channel_message_id="mid-app-1").count() == 0
    assert db.query(Guest).filter_by(tenant_id=a.id).count() == 0

    _ga, conv_a = _guest_with_thread(db, a)
    _run(db, _echo("ig-biz-a", mid="mid-app-2"))
    msg = db.query(Message).filter_by(channel_message_id="mid-app-2").one()
    assert msg.tenant_id == a.id and msg.conversation_id == conv_a.id
    assert db.query(Message).filter_by(conversation_id=conv_b.id, direction=MessageDirection.OUTBOUND).count() == 0


def test_an_echo_for_an_account_no_workspace_owns_is_dropped(db):
    t = _workspace(db, "ig-biz-a")
    _guest_with_thread(db, t)
    assert _run(db, _echo("ig-biz-nobody"))["reason"] == "no integration"
    assert db.query(Message).filter_by(channel_message_id="mid-app-1").count() == 0


def test_the_webhook_waits_before_filing_so_haips_own_send_is_stored_first():
    from app.api.v1.endpoints import webhooks_instagram as hooks

    event = {
        "sender": {"id": "ig-biz-a"},
        "recipient": {"id": GUEST_IG},
        "timestamp": 1796380998000,
        "message": {"mid": "mid-app-9", "text": "On my way", "is_echo": True},
    }
    with patch.object(mod.process_instagram_echo, "apply_async") as queued:
        hooks._handle_messaging_event("ig-biz-a", event)
    kwargs = queued.call_args.kwargs
    assert kwargs["countdown"] == mod.ECHO_DELAY_SECONDS >= 30
    payload = kwargs["args"][0]
    assert (
        payload["recipient_id"] == GUEST_IG
        and payload["message_id"] == "mid-app-9"
        and payload["ig_account_id"] == "ig-biz-a"
    )


def test_echoes_are_among_the_fields_every_account_is_subscribed_to():
    from app.adapters.instagram import meta_graph

    assert "message_echoes" in meta_graph.WEBHOOK_FIELDS.split(",")
