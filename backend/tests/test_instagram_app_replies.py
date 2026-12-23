"""scripts/backfill_instagram_app_replies.py (services/instagram_app_replies.py): replies typed in the Instagram app before
HAIP subscribed to echoes are read back from Meta and filed like a live echo; a dry run writes nothing, a second run files
nothing twice, HAIP's own sends are never filed again, and one workspace never reads or writes another's chats."""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import httpx

from app.core.encryption import encrypt_credentials
from app.models.audit_event import AuditEvent
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.guest_identity import GuestIdentity
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.services import inbox_service, instagram_app_replies
from app.workers.tasks import process_instagram_dm as echo_mod

GUEST_IG = "igsid-guest-1"
REPLY = "Hi, the 3-night Kabini trip is open on those dates. Shall I hold it?"


class _NoClose:
    def __init__(self, db):
        self._db = db

    def __getattr__(self, name):
        return getattr(self._db, name)

    def close(self):
        pass


class _Meta:
    """get_thread_with answers like Meta (newest first) and records whose thread was read."""

    def __init__(self, threads=None, error=None):
        self.threads = threads or {}
        self.error = error
        self.read: list[str] = []
        self.seen: list[str] = []

    def mark_seen(self, user_id):
        self.seen.append(user_id)

    def get_thread_with(self, user_id, limit=20):
        self.read.append(user_id)
        if self.error is not None:
            raise self.error
        return self.threads.get(user_id, [])


def _iso(minutes_ago: int) -> str:
    return (datetime.now(UTC) - timedelta(minutes=minutes_ago)).strftime("%Y-%m-%dT%H:%M:%S+0000")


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


def _chat(db, tenant: Tenant, ig_id: str = GUEST_IG, wrote_minutes_ago: int = 60) -> Conversation:
    g = Guest(id=str(uuid.uuid4()), tenant_id=tenant.id, name="Guest")
    db.add(g)
    db.flush()
    db.add(
        GuestIdentity(
            id=str(uuid.uuid4()),
            tenant_id=tenant.id,
            guest_id=g.id,
            identity_type="instagram_user_id",
            identity_value=ig_id,
            source="instagram",
            confidence=0.70,
        )
    )
    conv = Conversation(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        guest_id=g.id,
        channel=ChannelType.INSTAGRAM,
        is_open=True,
        last_message_at=(datetime.now(UTC) - timedelta(minutes=wrote_minutes_ago)).isoformat(),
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
            body="Price per day",
            channel_message_id=f"in-{uuid.uuid4().hex}",
            created_at=datetime.now(UTC) - timedelta(minutes=wrote_minutes_ago),
        )
    )
    db.commit()
    return conv


def _thread(account: str, *business: tuple[str, str, int]) -> list[dict]:
    """The guest's message 60 min ago plus the business's (mid, text, minutes_ago), newest first like Meta."""
    rows = [{"id": "mid-guest", "message": "Price per day", "from": {"id": GUEST_IG}, "created_time": _iso(60)}]
    rows += [
        {"id": mid, "message": text, "from": {"id": account}, "created_time": _iso(ago)} for mid, text, ago in business
    ]
    return sorted(rows, key=lambda r: r["created_time"], reverse=True)


def _run(db, tenant, meta, **kw):
    with patch.object(echo_mod, "SessionLocal", return_value=_NoClose(db)):
        return instagram_app_replies.run(db, tenant.id, adapter=meta, pause_seconds=0, **kw)


def _needs_you(db, tenant) -> set:
    base = db.query(Conversation).filter(Conversation.tenant_id == tenant.id)
    return {c.id for c in inbox_service.apply_folder(db, base, tenant.id, folder="needs_you").all()}


def test_a_dry_run_counts_the_app_reply_and_writes_nothing(db):
    t = _workspace(db, "ig-biz-a")
    conv = _chat(db, t)
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})

    out = _run(db, t, meta)

    assert (out["status"], out["chats_checked"], out["missing"], out["conversation_ids"]) == ("ok", 1, 1, [conv.id])
    assert db.query(Message).filter_by(channel_message_id="mid-app-1").count() == 0
    assert REPLY not in str(out) and GUEST_IG not in str(out)  # counts and HAIP ids only


def test_apply_files_it_like_a_live_echo_and_a_second_run_files_nothing(db):
    t = _workspace(db, "ig-biz-a")
    conv = _chat(db, t)
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    assert conv.id in _needs_you(db, t)

    out = _run(db, t, meta, apply=True)

    assert out["filed"] == 1 and out["file_failed"] == 0
    msg = db.query(Message).filter_by(tenant_id=t.id, channel_message_id="mid-app-1").one()
    assert msg.conversation_id == conv.id and msg.sender_kind == "human" and msg.sender_name == "Instagram app"
    assert conv.id not in _needs_you(db, t)
    audit = db.query(AuditEvent).filter_by(tenant_id=t.id, action="instagram.app_replies_backfilled").one()
    assert audit.payload["filed"] == 1 and REPLY not in str(audit.payload)

    again = _run(db, t, meta, apply=True)
    assert (again["missing"], again["matched_by_id"], again["filed"]) == (0, 1, 0)
    assert db.query(Message).filter_by(channel_message_id="mid-app-1").count() == 1


def test_haips_own_sends_and_old_or_textless_messages_are_left_alone(db):
    t = _workspace(db, "ig-biz-a")
    conv = _chat(db, t)
    bot_text = "Sharing our trip options below."
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            conversation_id=conv.id,
            channel=ChannelType.INSTAGRAM,
            direction=MessageDirection.OUTBOUND,
            body=bot_text,
            channel_message_id="send-api-id-1",  # stored under the Send API's id
            sender_kind="automation",
            created_at=datetime.now(UTC) - timedelta(minutes=55),
        )
    )
    db.commit()
    meta = _Meta(
        {
            GUEST_IG: _thread(
                "ig-biz-a",
                ("thread-id-1", bot_text, 54),  # the same bot reply under another id
                ("mid-card", "", 50),  # a card / shared post: no words
                ("mid-old", "From last month", 60 * 24 * 10),  # outside --days
            )
        }
    )

    out = _run(db, t, meta, apply=True)

    assert (out["matched_by_text"], out["no_text"], out["missing"], out["filed"]) == (1, 1, 0, 0)
    assert db.query(Message).filter_by(conversation_id=conv.id, direction=MessageDirection.OUTBOUND).count() == 1


def test_only_this_workspaces_chats_are_read_and_written(db):
    a = _workspace(db, "ig-biz-a")
    b = _workspace(db, "ig-biz-b")
    conv_a = _chat(db, a)
    conv_b = _chat(db, b, ig_id="igsid-of-b-only")
    meta = _Meta(
        {
            GUEST_IG: _thread("ig-biz-a", ("mid-a", REPLY, 30))
            + [{"id": "mid-from-b", "message": "Not ours", "from": {"id": "ig-biz-b"}, "created_time": _iso(20)}],
            "igsid-of-b-only": [
                {"id": "mid-b", "message": "B's reply", "from": {"id": "ig-biz-b"}, "created_time": _iso(10)}
            ],
        }
    )

    out = _run(db, a, meta, apply=True)

    assert meta.read == [GUEST_IG]  # B's chat is never read with A's token
    assert out["filed"] == 1  # a message from another account in the thread is not A's reply
    assert db.query(Message).filter_by(channel_message_id="mid-a").one().conversation_id == conv_a.id
    assert db.query(Message).filter_by(channel_message_id="mid-from-b").count() == 0
    assert db.query(Message).filter_by(conversation_id=conv_b.id, direction=MessageDirection.OUTBOUND).count() == 0


def test_a_rate_limit_answer_stops_the_run(db):
    t = _workspace(db, "ig-biz-a")
    _chat(db, t)
    _chat(db, t, ig_id="igsid-guest-2", wrote_minutes_ago=90)
    req = httpx.Request("GET", "https://graph.instagram.com/v20.0/x/conversations")
    meta = _Meta(error=httpx.HTTPStatusError("Instagram 429", request=req, response=httpx.Response(429, request=req)))

    out = _run(db, t, meta, apply=True)

    assert out["status"] == "stopped_rate_limited" and len(meta.read) == 1 and out["filed"] == 0


def test_a_workspace_without_instagram_reads_nothing(db):
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"t-{uuid.uuid4().hex[:8]}", plan="growth")
    db.add(t)
    db.commit()
    meta = _Meta()
    assert _run(db, t, meta)["status"] == "not_connected" and meta.read == []


# ── The automatic round every 10 minutes (sync_waiting, beat instagram_app_replies.sync_all_tenants) ──────────────────


class _Redis:
    def __init__(self, broken=False):
        self.kv, self.hashes, self.broken = {}, {}, broken

    def _check(self):
        if self.broken:
            raise ConnectionError("redis down")

    def get(self, k):
        self._check()
        return self.kv.get(k)

    def set(self, k, v, ex=None):
        self._check()
        self.kv[k] = v

    def hgetall(self, k):
        self._check()
        return dict(self.hashes.get(k, {}))

    def hset(self, k, mapping):
        self._check()
        self.hashes.setdefault(k, {}).update({a: str(b) for a, b in mapping.items()})

    def hdel(self, k, *fields):
        for f in fields:
            self.hashes.get(k, {}).pop(f, None)

    def expire(self, k, seconds):
        pass


def _sync(db, tenant, meta, redis, **kw):
    with patch.object(echo_mod, "SessionLocal", return_value=_NoClose(db)):
        return instagram_app_replies.sync_waiting(
            db, tenant.id, adapter=meta, redis_client=redis, pause_seconds=0, **kw
        )


def test_a_waiting_chat_gets_the_app_reply_and_leaves_needs_you(db):
    t = _workspace(db, "ig-biz-a")
    conv = _chat(db, t)
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    redis = _Redis()

    out = _sync(db, t, meta, redis)

    assert out["status"] == "ok" and out["filed"] == 1 and "conversation_ids" not in out
    assert db.query(Message).filter_by(channel_message_id="mid-app-1").one().conversation_id == conv.id
    assert conv.id not in _needs_you(db, t)
    assert conv.id in redis.hashes[f"igsync:read:{t.id}"]

    meta.read.clear()
    assert _sync(db, t, meta, redis)["chats_checked"] == 0 and meta.read == []  # answered: not read again


def test_only_chats_in_needs_you_are_read(db):
    t = _workspace(db, "ig-biz-a")
    answered = _chat(db, t, ig_id="igsid-answered")
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            conversation_id=answered.id,
            channel=ChannelType.INSTAGRAM,
            direction=MessageDirection.OUTBOUND,
            body="Sure, sharing now",
            channel_message_id="mid-person",
            sender_kind="human",
            created_at=datetime.now(UTC) - timedelta(minutes=30),
        )
    )
    closed = _chat(db, t, ig_id="igsid-closed")
    closed.is_open = False
    _chat(db, t, ig_id="igsid-waiting")
    db.commit()
    meta = _Meta()

    _sync(db, t, meta, _Redis())

    assert meta.read == ["igsid-waiting"]


def test_a_long_backlog_is_capped_and_rotates(db):
    t = _workspace(db, "ig-biz-a")
    for ig, ago in (("igsid-new", 10), ("igsid-mid", 20), ("igsid-old", 30)):
        _chat(db, t, ig_id=ig, wrote_minutes_ago=ago)
    meta, redis = _Meta(), _Redis()

    _sync(db, t, meta, redis, max_chats=2)
    assert meta.read == ["igsid-new", "igsid-mid"]  # newest first

    meta.read.clear()
    _sync(db, t, meta, redis, max_chats=2)
    assert meta.read[0] == "igsid-old"  # never read goes before read ones


def test_a_rate_limit_answer_pauses_the_workspace_for_an_hour(db):
    t = _workspace(db, "ig-biz-a")
    _chat(db, t)
    req = httpx.Request("GET", "https://graph.instagram.com/v20.0/x/conversations")
    meta = _Meta(error=httpx.HTTPStatusError("Instagram 429", request=req, response=httpx.Response(429, request=req)))
    redis = _Redis()

    assert _sync(db, t, meta, redis)["status"] == "paused_rate_limited"
    assert redis.kv.get(f"igsync:pause:{t.id}")
    meta.read.clear()
    assert _sync(db, t, meta, redis)["status"] == "paused_rate_limited" and meta.read == []


def test_no_reply_check_while_instagram_limits_the_account_then_it_catches_up(db):
    limited = _workspace(db, "ig-biz-a")
    other = _workspace(db, "ig-biz-b")
    conv = _chat(db, limited)
    _chat(db, other, ig_id="igsid-of-b-only")
    limited.brand_config = {
        "ig_automations": {"auto_paused_until": (datetime.now(UTC) + timedelta(hours=20)).isoformat()}
    }
    db.commit()
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    redis = _Redis()

    out = _sync(db, limited, meta, redis)
    assert out["status"] == "paused_instagram_limited" and out["filed"] == 0 and meta.read == []
    assert conv.id in _needs_you(db, limited)
    assert _sync(db, other, meta, redis)["status"] == "ok" and meta.read == ["igsid-of-b-only"]  # only that workspace

    limited.brand_config = {
        "ig_automations": {"auto_paused_until": (datetime.now(UTC) - timedelta(minutes=1)).isoformat()}
    }
    db.commit()
    assert _sync(db, limited, meta, redis)["filed"] == 1  # the reply typed in the app during the pause is filed now
    assert conv.id not in _needs_you(db, limited)


def _bot_reply(db, tenant, conv, minutes_ago=59):
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=tenant.id,
            conversation_id=conv.id,
            channel=ChannelType.INSTAGRAM,
            direction=MessageDirection.OUTBOUND,
            body="When are you planning to come?",
            channel_message_id=f"bot-{uuid.uuid4().hex}",
            sender_kind="automation",
            sent_autonomously=True,
            created_at=datetime.now(UTC) - timedelta(minutes=minutes_ago),
        )
    )
    db.commit()


def test_a_chat_only_the_bot_answered_is_read_once_two_hours_later(db):
    t = _workspace(db, "ig-biz-a")
    conv = _chat(db, t, wrote_minutes_ago=60)
    _bot_reply(db, t, conv)
    assert conv.id not in _needs_you(db, t)  # the bot answered: it was never read before
    meta, redis = _Meta({GUEST_IG: _thread("ig-biz-a")}), _Redis()

    assert _sync(db, t, meta, redis)["chats_checked"] == 0  # too soon
    conv.last_message_at = (datetime.now(UTC) - timedelta(hours=3)).isoformat()
    db.commit()
    assert _sync(db, t, meta, redis)["chats_checked"] == 1
    assert _sync(db, t, meta, redis)["chats_checked"] == 0  # once per new message, never over and over


def test_a_chat_answered_in_the_app_is_kept_read_on_instagram(db):
    """HAIP's read-back brought it back as unread there (Jade, 23 Dec 2026)."""
    t = _workspace(db, "ig-biz-a")
    _chat(db, t)
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    assert _sync(db, t, meta, _Redis())["filed"] == 1
    assert meta.seen == [GUEST_IG]


def test_a_chat_nobody_answered_or_with_a_newer_guest_message_stays_unread(db):
    t = _workspace(db, "ig-biz-a")
    _chat(db, t)
    assert _sync(db, t, _seen := _Meta({GUEST_IG: _thread("ig-biz-a")}), _Redis())["filed"] == 0 and _seen.seen == []
    newer = [{"id": "mid-new", "message": "And the price?", "from": {"id": GUEST_IG}, "created_time": _iso(5)}]
    meta = _Meta({GUEST_IG: newer + _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    assert _sync(db, t, meta, _Redis())["filed"] == 1 and meta.seen == []


def test_a_photo_sent_from_the_app_counts_as_a_reply(db):
    t = _workspace(db, "ig-biz-a")
    conv = _chat(db, t)
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-photo", "", 30))})
    assert _sync(db, t, meta, _Redis())["filed"] == 1
    assert db.query(Message).filter_by(channel_message_id="mid-photo").one().body == "[attachment]"
    assert conv.id not in _needs_you(db, t)


# ── Right before a late automatic message ────────────────────────────────────────────────────────────────────────────


def _answered(db, tenant, conv, meta, since_minutes=60, ig_id=GUEST_IG):
    with patch.object(echo_mod, "SessionLocal", return_value=_NoClose(db)):
        return instagram_app_replies.person_answered(
            db, tenant.id, conv.id, ig_id, datetime.now(UTC) - timedelta(minutes=since_minutes), adapter=meta
        )


def test_person_answered_reads_the_app_first(db):
    t = _workspace(db, "ig-biz-a")
    conv = _chat(db, t)
    _bot_reply(db, t, conv)
    assert _answered(db, t, conv, _Meta({GUEST_IG: _thread("ig-biz-a")})) is False  # only the bot wrote
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    assert _answered(db, t, conv, meta, since_minutes=10) is False  # that reply came before the question
    assert _answered(db, t, conv, meta) is True
    meta.read.clear()
    assert _answered(db, t, conv, meta) is True and meta.read == []  # HAIP knows now: Meta is not asked again


def test_person_answered_stays_in_its_workspace_and_survives_a_failed_read(db):
    a, b = _workspace(db, "ig-biz-a"), _workspace(db, "ig-biz-b")
    conv_a = _chat(db, a)
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    assert _answered(db, a, conv_a, meta) is True
    assert _answered(db, b, conv_a, _Meta()) is False  # B sees nothing of A's chat
    conv_2 = _chat(db, a, ig_id="igsid-2")
    assert _answered(db, a, conv_2, _Meta(error=RuntimeError("meta down")), ig_id="igsid-2") is False

def test_it_still_runs_capped_when_redis_is_down(db):
    t = _workspace(db, "ig-biz-a")
    _chat(db, t)
    meta = _Meta({GUEST_IG: _thread("ig-biz-a", ("mid-app-1", REPLY, 30))})
    assert _sync(db, t, meta, _Redis(broken=True))["filed"] == 1


def test_one_workspaces_round_reads_and_writes_only_its_own_chats(db):
    a = _workspace(db, "ig-biz-a")
    b = _workspace(db, "ig-biz-b")
    _chat(db, a)
    conv_b = _chat(db, b, ig_id="igsid-of-b-only")
    meta = _Meta(
        {
            GUEST_IG: _thread("ig-biz-a", ("mid-a", REPLY, 30)),
            "igsid-of-b-only": [
                {"id": "mid-b", "message": "B's reply", "from": {"id": "ig-biz-b"}, "created_time": _iso(10)}
            ],
        }
    )
    redis = _Redis()

    _sync(db, a, meta, redis)

    assert meta.read == [GUEST_IG]
    assert db.query(Message).filter_by(channel_message_id="mid-b").count() == 0
    assert conv_b.id in _needs_you(db, b)
    assert f"igsync:read:{b.id}" not in redis.hashes


def test_the_fan_out_queues_only_active_workspaces_with_instagram(db):
    from app.workers.tasks import instagram_app_replies as task_mod

    a = _workspace(db, "ig-biz-a")
    off = _workspace(db, "ig-biz-off")
    off.is_active = False
    gone = _workspace(db, "ig-biz-gone")
    db.query(Integration).filter_by(tenant_id=gone.id).update({"status": "disconnected"})
    no_ig = Tenant(id=str(uuid.uuid4()), name="T", slug=f"t-{uuid.uuid4().hex[:8]}", plan="growth")
    db.add(no_ig)
    db.commit()
    queued = []
    with (
        patch.object(task_mod, "SessionLocal", return_value=_NoClose(db)),
        patch.object(
            task_mod.sync_tenant, "apply_async", side_effect=lambda **kw: queued.append(kw["kwargs"]["tenant_id"])
        ),
    ):
        task_mod.sync_all_tenants()
    assert a.id in queued and off.id not in queued and gone.id not in queued and no_ig.id not in queued
