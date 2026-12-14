"""Instagram sending safety (services/ig_send_guard.py, 13 Dec 2026): Instagram restricted two accounts after their
automations went live. Limits per hour / day (lower for a new or just-limited account), spacing of comment answers, the
automatic pause when Instagram says stop (no retries into it), varied public replies, and the pause on the screen."""

import uuid
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock, patch

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.orm.attributes import flag_modified

from app.adapters.instagram.meta_graph import InstagramGraphAdapter, InstagramSendPaused, limit_reason
from app.models.audit_event import AuditEvent
from app.models.conversation import ChannelType, Message, MessageDeliveryState
from app.models.ig_automation import IgAutomationEvent
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import ig_automation, ig_send_guard
from app.services.ig_quick_reply import dispatch_quick_reply
from tests.test_ig_automation_gaps import _headers
from tests.test_ig_automations import FakeIG, _guest, _kinds, _rule, _tenant


def _meta(status: int, body: dict | None = None) -> httpx.Response:
    return httpx.Response(status, json=body or {}, request=httpx.Request("POST", "https://graph.instagram.com/v20.0/x"))


def _err(code, message="error", subcode=None, status=400) -> httpx.Response:
    err = {"code": code, "message": message, **({"error_subcode": subcode} if subcode else {})}
    return _meta(status, {"error": err})


def _set_auto_pause(db, tenant_id, until=None, paused_at=None):
    t = db.query(Tenant).filter_by(id=tenant_id).first()
    bc = dict(t.brand_config or {})
    now = datetime.now(UTC)
    bc["ig_automations"] = {**(bc.get("ig_automations") or {}),
                            "auto_paused_until": (until or now + timedelta(hours=24)).isoformat(),
                            "auto_paused_at": (paused_at or now).isoformat(),
                            "auto_pause_reason": "Instagram limited this account (Meta code 368)"}
    t.brand_config = bc
    flag_modified(t, "brand_config")
    db.commit()


def _user(db, tenant_id, role):
    u = User(id=str(uuid.uuid4()), tenant_id=tenant_id, name=role.value, email=f"{uuid.uuid4().hex[:8]}@t.com",
             hashed_password="x", role=role, is_active=True)
    db.add(u)
    db.commit()
    return u


@pytest.fixture
def same_session(db, monkeypatch):
    """trip() writes in its own session in production; here it shares the test's. Returns the pushes sent."""
    @contextmanager
    def _same():
        yield db

    monkeypatch.setattr(ig_send_guard, "_session", _same)
    pushes = []
    monkeypatch.setattr("app.services.push_service.send_to_tenant", lambda _db, tid, **kw: pushes.append((tid, kw)))
    return pushes


@pytest.fixture
def ig(monkeypatch):
    fake = FakeIG()
    monkeypatch.setattr(ig_automation, "_adapter", lambda db, tenant_id: fake)
    return fake


# ── What counts as "Instagram said stop" ────────────────────────────────────

def test_limit_reason_knows_instagram_limits_from_ordinary_errors():
    assert "613" in limit_reason(_err(613, "Calls to this api have exceeded the rate limit."))
    assert "368" in limit_reason(_err(368, "The action attempted has been deemed abusive"))
    assert limit_reason(_meta(429))
    assert limit_reason(_err(10, "To protect our community, we limit how often you can do certain things"))
    assert limit_reason(_err(10, "(#10) This message is sent outside of allowed window", 2018278)) is None
    assert limit_reason(_err(100, "Param message[quick_replies] has too many elements")) is None
    assert limit_reason(_err(551, "This person isn't available right now.")) is None
    assert limit_reason(_meta(200, {"message_id": "m"})) is None


# ── The automatic pause ─────────────────────────────────────────────────────

def test_trip_pauses_once_audits_and_tells_owners_and_managers_only(db, same_session):
    t, other = _tenant(db), _tenant(db)
    owner, manager = _user(db, t.id, UserRole.OWNER), _user(db, t.id, UserRole.MANAGER)
    _user(db, t.id, UserRole.CONCIERGE)
    assert ig_send_guard.trip(t.id, "Instagram limited this account (Meta code 368)") is True
    paused = ig_send_guard.auto_pause(db, t.id)
    assert paused and "368" in paused["reason"]
    assert timedelta(hours=23) < paused["until"] - datetime.now(UTC) <= timedelta(hours=24)
    assert ig_send_guard.blocked_reason(db, t.id) == "instagram_limited"
    assert sorted(kw["user_id"] for _, kw in same_session) == sorted([owner.id, manager.id])
    assert ig_send_guard.trip(t.id, "again") is False                       # already paused: no second push
    assert len(same_session) == 2
    audit = db.query(AuditEvent).filter_by(tenant_id=t.id, action="ig_automation.auto_paused").one()
    assert audit.actor_user_id is None and audit.payload["actor"] == "system"
    assert ig_send_guard.auto_pause(db, other.id) is None                   # another workspace keeps sending


def test_adapter_refuses_sends_while_paused_and_reports_limits():
    a = InstagramGraphAdapter("IGQtoken", "acc-1")
    a.paused = lambda: "Instagram limited this account"
    with patch("httpx.post") as post:
        with pytest.raises(InstagramSendPaused):
            a.send_text("u-1", "hi")
        with pytest.raises(InstagramSendPaused):
            a.reply_to_comment("c-1", "Sent you a DM.")
        post.assert_not_called()
    with patch("httpx.post", return_value=_meta(200, {})) as post:
        a.mark_seen("u-1")                                                    # not a message: still allowed
        assert post.call_count == 1
    a.paused, seen = None, []
    a.on_limit = seen.append
    with patch("httpx.post", return_value=_err(613, "rate limit")):
        with pytest.raises(httpx.HTTPStatusError):
            a.send_text("u-1", "hi")
    assert len(seen) == 1 and "613" in seen[0]
    with patch("httpx.post", return_value=_err(10, "outside of allowed window", 2018278)):
        with pytest.raises(httpx.HTTPStatusError):
            a.send_text("u-1", "hi")
    assert len(seen) == 1                                                     # not a limit: no pause


# ── Limits ──────────────────────────────────────────────────────────────────

def test_hourly_limit_counts_automatic_sends_and_public_replies_not_a_persons(db):
    t = _tenant(db)
    g, c = _guest(db, t.id)
    assert ig_send_guard.caps(db, t.id) == (ig_send_guard.HOURLY_CAP, ig_send_guard.DAILY_CAP)
    rows = [Message(tenant_id=t.id, conversation_id=c.id, direction="outbound", channel=ChannelType.INSTAGRAM,
                    body="auto", sender_kind="automation") for _ in range(ig_send_guard.HOURLY_CAP - 1)]
    rows += [Message(tenant_id=t.id, conversation_id=c.id, direction="outbound", channel=ChannelType.INSTAGRAM,
                     body="typed", sender_kind="human") for _ in range(5)]
    rows += [Message(tenant_id=t.id, conversation_id=c.id, direction="outbound", channel=ChannelType.INSTAGRAM,
                     body="failed", sender_kind="ai_auto", delivery_state=MessageDeliveryState.FAILED)]
    db.add_all(rows)
    db.commit()
    assert ig_send_guard.blocked_reason(db, t.id) is None
    db.add(IgAutomationEvent(tenant_id=t.id, rule_id=str(uuid.uuid4()), kind="public_reply"))
    db.commit()
    assert ig_send_guard.blocked_reason(db, t.id) == "workspace_hourly_cap"
    assert ig_send_guard.blocked_reason(db, _tenant(db).id) is None


def test_a_new_or_just_limited_account_gets_the_lower_limits(db):
    t = _tenant(db)
    db.add(Integration(id=str(uuid.uuid4()), tenant_id=t.id, kind="instagram", status="active", config={}))
    db.commit()
    assert ig_send_guard.caps(db, t.id) == (ig_send_guard.WARMUP_HOURLY_CAP, ig_send_guard.WARMUP_DAILY_CAP)
    assert ig_send_guard.status(db, t.id)["warm_up"] is True

    old = _tenant(db)
    db.add(Integration(id=str(uuid.uuid4()), tenant_id=old.id, kind="instagram", status="active", config={},
                       created_at=datetime.now(UTC) - timedelta(days=60)))
    db.commit()
    assert ig_send_guard.caps(db, old.id) == (ig_send_guard.HOURLY_CAP, ig_send_guard.DAILY_CAP)
    now = datetime.now(UTC)
    _set_auto_pause(db, old.id, until=now - timedelta(days=1), paused_at=now - timedelta(days=2))
    assert ig_send_guard.auto_pause(db, old.id) is None                       # over, but a week of lower limits
    assert ig_send_guard.caps(db, old.id) == (ig_send_guard.WARMUP_HOURLY_CAP, ig_send_guard.WARMUP_DAILY_CAP)
    _set_auto_pause(db, old.id, until=now - timedelta(days=9), paused_at=now - timedelta(days=10))
    assert ig_send_guard.caps(db, old.id) == (ig_send_guard.HOURLY_CAP, ig_send_guard.DAILY_CAP)


# ── Varied public replies ───────────────────────────────────────────────────

def test_public_replies_are_topped_up_and_never_repeat_back_to_back(db):
    t = _tenant(db)
    r = _rule(db, t.id, ac={"public_ack_pool": ["Sent the details!"]})
    picks = []
    for _ in range(12):
        picks.append(ig_automation.pick_ack(db, t.id, r))
        ig_automation.log_event(db, t.id, r.id, "public_reply", None, "m1", picks[-1])
        db.commit()
    assert set(picks) <= {"Sent the details!", *ig_automation.DEFAULT_ACKS[:2]} and len(set(picks)) >= 2
    assert all(a != b for a, b in zip(picks, picks[1:], strict=False))
    assert all(ch.isascii() for p in picks for ch in p)                      # no emoji
    public_only = _rule(db, t.id, ac={"send_dm": False, "message": "", "public_ack_pool": []})
    assert ig_automation.pick_ack(db, t.id, public_only) in ig_automation.PUBLIC_ONLY_ACKS


# ── Spacing ─────────────────────────────────────────────────────────────────

def test_comment_answers_wait_for_their_slot_and_dm_answers_do_not(db, ig, monkeypatch):
    from app.workers.tasks import ig_automation_tasks

    queued = []
    monkeypatch.setattr(ig_automation_tasks.start_delayed, "apply_async",
                        lambda kwargs, countdown: queued.append((kwargs, countdown)))
    monkeypatch.setattr(ig_send_guard, "SPACING", True)
    monkeypatch.setattr(ig_send_guard, "reserve_delay", lambda tenant_id: 75)
    t = _tenant(db)
    g, c = _guest(db, t.id)
    r = _rule(db, t.id)
    assert dispatch_quick_reply(db, t.id, r, recipient_id="igsid", guest_id=g.id, conversation_id=c.id,
                                comment_id="cm1", media_id="m1") is True
    assert ig.names() == [] and queued[0][1] == 75 and queued[0][0]["comment_id"] == "cm1"

    monkeypatch.setattr(ig_send_guard, "reserve_delay", lambda tenant_id: None)    # queue longer than 50 minutes
    assert dispatch_quick_reply(db, t.id, r, recipient_id="igsid", guest_id=g.id, conversation_id=c.id,
                                comment_id="cm2", media_id="m1") is False
    assert len(queued) == 1 and "skipped" in _kinds(db, r)

    dm = _rule(db, t.id, trigger="ig_dm_received")
    g2, c2 = _guest(db, t.id, name="@kabir")
    assert dispatch_quick_reply(db, t.id, dm, recipient_id="igsid2", guest_id=g2.id, conversation_id=c2.id) is True
    assert ig.names() == ["text"] and len(queued) == 1                      # a DM is answered at once


def test_comments_are_not_queued_while_instagram_has_the_account_paused(db, ig, monkeypatch):
    from app.workers.tasks import ig_automation_tasks

    queued = []
    monkeypatch.setattr(ig_automation_tasks.start_delayed, "apply_async", lambda **kw: queued.append(kw))
    monkeypatch.setattr(ig_send_guard, "SPACING", True)
    t = _tenant(db)
    g, c = _guest(db, t.id)
    r = _rule(db, t.id)
    _set_auto_pause(db, t.id)
    assert dispatch_quick_reply(db, t.id, r, recipient_id="igsid", guest_id=g.id, conversation_id=c.id,
                                comment_id="cm1", media_id="m1") is False
    assert queued == [] and ig.names() == []
    skipped = db.query(IgAutomationEvent).filter_by(rule_id=r.id, kind="skipped").one()
    assert skipped.detail == "instagram_limited"


class _Slots:
    """The slot script's rule, for machines without Redis (the real script runs in the next test when Redis is up)."""

    def __init__(self):
        self.v = {}

    def eval(self, _script, _n, key, now, gap, max_wait):
        slot = max(float(now), float(self.v.get(key, 0))) + float(gap)
        if slot - float(now) <= float(max_wait):
            self.v[key] = slot
        return str(slot)


class _Gap:
    def randint(self, lo, hi):
        return 60


def test_reserve_delay_sends_comment_answers_one_after_another():
    slots, tid = _Slots(), str(uuid.uuid4())
    waits = [ig_send_guard.reserve_delay(tid, now=1000.0, client=slots, rng=_Gap()) for _ in range(3)]
    assert waits == [60, 120, 180]
    assert ig_send_guard.reserve_delay(tid, now=5000.0, client=slots, rng=_Gap()) == 60   # quiet again
    for _ in range(49):                                                       # fill 50 minutes
        ig_send_guard.reserve_delay(tid, now=5000.0, client=slots, rng=_Gap())
    before = dict(slots.v)
    assert ig_send_guard.reserve_delay(tid, now=5000.0, client=slots, rng=_Gap()) is None
    assert slots.v == before                                                  # a skipped one does not move the queue
    assert ig_send_guard.reserve_delay(str(uuid.uuid4()), now=5000.0, client=slots, rng=_Gap()) == 60  # per workspace


def test_reserve_delay_real_redis_script():
    from app.core import cache

    r = cache._client()
    if r is None:
        pytest.skip("Redis not reachable")
    tid = f"test-{uuid.uuid4().hex}"
    try:
        assert ig_send_guard.reserve_delay(tid, now=1000.0, client=r, rng=_Gap()) == 60
        assert ig_send_guard.reserve_delay(tid, now=1000.0, client=r, rng=_Gap()) == 120
    finally:
        r.delete(f"igguard:slot:{tid}")


# ── The send task ───────────────────────────────────────────────────────────

def _dm_setup(db, tenant_id, **msg):
    from tests.workers.test_send_instagram_dm import _make_conversation_with_pending_message, _make_integration

    if not db.query(Integration).filter_by(tenant_id=tenant_id, kind="instagram").first():
        _make_integration(db, tenant_id)
    _, _, m = _make_conversation_with_pending_message(db, tenant_id, igsid=f"ig-{uuid.uuid4().hex[:8]}")
    for k, v in msg.items():
        setattr(m, k, v)
    db.commit()
    return m.id


def _state(db, message_id):
    row = db.execute(text("SELECT delivery_state, delivery_error FROM messages WHERE id = :id"), {"id": message_id}).first()
    return str(row[0]), row[1] or ""


def test_send_task_holds_automatic_replies_while_paused_but_sends_a_persons(db, tenant_and_user):
    from app.workers.tasks.send_instagram_dm import send_instagram_dm

    tid = tenant_and_user["tenant"].id if not isinstance(tenant_and_user["tenant"], dict) else tenant_and_user["tenant"]["id"]
    _set_auto_pause(db, tid)
    auto_id = _dm_setup(db, tid, sender_kind="ai_auto", sent_autonomously=True)
    with patch("app.workers.tasks.send_instagram_dm.SessionLocal", return_value=db), patch("httpx.post") as post:
        result = send_instagram_dm.run(message_id=auto_id, tenant_id=tid)
    assert result["reason"] == "instagram_limited" and post.call_count == 0
    state, error = _state(db, auto_id)
    assert "FAILED" in state.upper() and "Instagram limited this account" in error

    person_id = _dm_setup(db, tid, sender_kind="human")
    ok = MagicMock(status_code=200)
    ok.json.return_value = {"message_id": "mid.1"}
    with patch("app.workers.tasks.send_instagram_dm.SessionLocal", return_value=db), \
            patch("app.workers.tasks.send_instagram_dm.instagram_mark_seen"), patch("httpx.post", return_value=ok):
        assert send_instagram_dm.run(message_id=person_id, tenant_id=tid)["status"] == "sent"


def test_send_task_does_not_retry_into_a_limit_and_starts_the_pause(db, tenant_and_user, same_session):
    from app.workers.tasks.send_instagram_dm import send_instagram_dm

    tid = tenant_and_user["tenant"].id if not isinstance(tenant_and_user["tenant"], dict) else tenant_and_user["tenant"]["id"]
    msg_id = _dm_setup(db, tid, sender_kind="human")
    with patch("app.workers.tasks.send_instagram_dm.SessionLocal", return_value=db), \
            patch("httpx.post", return_value=_err(368, "temporarily blocked")), \
            patch.object(send_instagram_dm, "retry") as retry:
        result = send_instagram_dm.run(message_id=msg_id, tenant_id=tid)
    assert result["reason"] == "instagram_limited" and not retry.called
    state, error = _state(db, msg_id)
    assert "FAILED" in state.upper() and "368" in error
    assert ig_send_guard.auto_pause(db, tid) is not None


# ── The screen ──────────────────────────────────────────────────────────────

def test_pause_endpoint_shows_and_ends_the_automatic_pause(client, db):
    t, other = _tenant(db), _tenant(db)
    _set_auto_pause(db, t.id)
    url = "/api/v1/instagram/automations/pause"
    owner = _headers(db, t.id, UserRole.OWNER)
    body = client.get(url, headers=owner).json()
    assert body["auto_paused_until"] and "368" in body["auto_pause_reason"] and body["hourly_cap"] > 0
    assert client.get(url, headers=_headers(db, other.id, UserRole.OWNER)).json()["auto_paused_until"] is None
    assert client.put(url, json={"hours": None}, headers=_headers(db, t.id, UserRole.CONCIERGE)).status_code == 403
    assert ig_send_guard.auto_pause(db, t.id) is not None
    after = client.put(url, json={"hours": None}, headers=owner).json()
    assert after["auto_paused_until"] is None and after["warm_up"] is True    # a week of lower limits stays
    db.expire_all()
    assert ig_send_guard.auto_pause(db, t.id) is None
    audit = db.query(AuditEvent).filter_by(tenant_id=t.id, action="ig_automation.resumed").one()
    assert audit.payload["ended_auto_pause"] is True
