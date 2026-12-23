"""Replies a person typed in the Instagram app, read back from Meta into HAIP (13 Dec 2026).

Two entry points: `run` = the one-off catch-up script; `sync_waiting` = the automatic round every 10 minutes for chats in
"Needs you" and chats only the bot answered (Instagram never sends these replies by webhook: the Meta app offers no echo field and none ever arrived).

Until `message_echoes` was subscribed (meta_graph.WEBHOOK_FIELDS) Meta sent HAIP no echo for a reply typed in the
Instagram app, and it never re-sends the old ones. Ratha's owner answered ~200 waiting chats in the app; every chat stayed
in "Needs you". This reads each recent chat back from Meta (InstagramGraphAdapter.get_thread_with, the latest 20 messages)
and files every message the business sent that HAIP lacks through the SAME path as a live echo
(process_instagram_echo: the guest's existing thread, a person's reply, older AI drafts expire, nothing answers it).

Safe to run twice: a filed reply has its Meta id, so a second run skips it. Guards on top of the echo task's own id check:
  * only chats whose guest wrote in the last `days`, and only business messages from that window;
  * a business message whose words are already stored as an outbound message of that thread within 10 minutes (a bot
    or automation reply stored under another id) is counted, never filed again;
  * a business message with no text (a photo, a voice note, a shared post) is filed as "[attachment]", unless HAIP itself sent
    something in that chat within 10 minutes of it (then it is HAIP's own card).
Never prints or returns message text, names or Instagram ids: counts and HAIP conversation ids only.
Meta refusing for rate (codes 4/17/32/613, HTTP 429) stops the run; run again later, it carries on.
"""

from __future__ import annotations

import logging
import time
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from app.models.conversation import ChannelType, Conversation, Message, MessageDeliveryState, MessageDirection
from app.models.guest_identity import GuestIdentity
from app.models.integration import INSTAGRAM_INBOUND_STATUSES, Integration

logger = logging.getLogger(__name__)

TEXT_MATCH_WINDOW = timedelta(minutes=10)
RATE_LIMIT_CODES = {4, 17, 32, 613}


def _integration(db: Session, tenant_id: str) -> Integration | None:
    return (
        db.query(Integration)
        .filter(
            Integration.tenant_id == tenant_id,
            Integration.kind == "instagram",
            Integration.status.in_(INSTAGRAM_INBOUND_STATUSES),
        )
        .first()
    )


def chats(db: Session, tenant_id: str, since: datetime, limit: int) -> list[tuple[str, str]]:
    """(conversation id, guest's Instagram id) of open Instagram chats whose guest wrote since `since`, newest first."""
    last_in = (
        db.query(Message.conversation_id.label("conv_id"), func.max(Message.created_at).label("last_in"))
        .filter(
            Message.tenant_id == tenant_id,
            Message.direction == MessageDirection.INBOUND,
            Message.created_at >= since,
        )
        .group_by(Message.conversation_id)
        .subquery()
    )
    rows = (
        db.query(Conversation.id, GuestIdentity.identity_value)
        .join(last_in, last_in.c.conv_id == Conversation.id)
        .join(
            GuestIdentity,
            (GuestIdentity.tenant_id == tenant_id)
            & (GuestIdentity.guest_id == Conversation.guest_id)
            & (GuestIdentity.identity_type == "instagram_user_id"),
        )
        .filter(
            Conversation.tenant_id == tenant_id,
            Conversation.channel == ChannelType.INSTAGRAM,
            Conversation.is_open.is_(True),
        )
        .order_by(last_in.c.last_in.desc())
        .limit(limit)
        .all()
    )
    seen, out = set(), []
    for conv_id, ig_id in rows:
        if (conv_id, ig_id) not in seen:
            seen.add((conv_id, ig_id))
            out.append((conv_id, ig_id))
    return out


def _sent_at(value) -> datetime | None:
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%S%z") if value else None
    except (TypeError, ValueError):
        return None


def _aware(dt: datetime | None) -> datetime | None:
    return dt.replace(tzinfo=UTC) if dt is not None and dt.tzinfo is None else dt


def _rate_limited(exc: Exception) -> bool:
    resp = getattr(exc, "response", None)
    if resp is None:
        return False
    if getattr(resp, "status_code", None) == 429:
        return True
    try:
        code = ((resp.json() or {}).get("error") or {}).get("code")
    except Exception:  # noqa: BLE001
        return False
    return code in RATE_LIMIT_CODES


def _stored_outbound(
    db: Session, tenant_id: str, conversation_id: str
) -> list[tuple[str | None, str, datetime | None]]:
    return [
        (mid, (body or "").strip(), _aware(at))
        for mid, body, at in db.query(Message.channel_message_id, Message.body, Message.created_at)
        .filter(
            Message.tenant_id == tenant_id,
            Message.conversation_id == conversation_id,
            Message.direction == MessageDirection.OUTBOUND,
        )
        .all()
    ]


def _counts() -> dict:
    return {
        "status": "ok",
        "chats_checked": 0,
        "chats_with_missing": 0,
        "missing": 0,
        "matched_by_id": 0,
        "matched_by_text": 0,
        "no_text": 0,
        "filed": 0,
        "file_failed": 0,
        "fetch_failed": 0,
        "conversation_ids": [],
    }


def _connection(db: Session, tenant_id: str, adapter):
    """(account id, adapter) of the workspace's Instagram, or (None, None) when it is not connected."""
    integration = _integration(db, tenant_id)
    account = ((integration.config or {}).get("instagram_business_account_id") or "") if integration else ""
    if not integration or not account:
        return None, None
    if adapter is None:
        from app.adapters.instagram.meta_graph import InstagramGraphAdapter
        from app.core.encryption import decrypt_credentials

        token = decrypt_credentials(integration.credentials_kms_blob).get("access_token", "")
        adapter = InstagramGraphAdapter(access_token=token, ig_account_id=account)
    return account, adapter


def _keep_read(adapter, ig_id: str, conv_id: str) -> None:
    """The team read this chat and answered it in the Instagram app, and it came back as unread there after HAIP read it
    (Jade, 23 Dec 2026; Meta documents no such effect). Their reply is the newest message, so nothing unread is hidden.
    Best effort."""
    try:
        adapter.mark_seen(ig_id)
    except Exception as exc:  # noqa: BLE001 -- only a read mark: the reply is filed either way
        logger.warning("instagram_app_replies mark_seen failed conversation=%s: %s", conv_id, type(exc).__name__)


def _read_back(
    db: Session,
    tenant_id: str,
    account: str,
    adapter,
    conv_id: str,
    ig_id: str,
    since: datetime,
    out: dict,
    apply: bool,
    mark_read: bool = False,
) -> str:
    """Read one chat back from Meta and (when `apply`) file the business's replies HAIP lacks. Adds to `out`; returns
    "ok", "failed" or "rate_limited". `mark_read`: when the newest message is that reply, tell Instagram it is read."""
    try:
        thread = adapter.get_thread_with(ig_id)
    except Exception as exc:  # noqa: BLE001
        if _rate_limited(exc):
            return "rate_limited"
        out["fetch_failed"] += 1
        logger.warning("instagram_app_replies fetch failed conversation=%s: %s", conv_id, type(exc).__name__)
        return "failed"
    out["chats_checked"] += 1
    stored = _stored_outbound(db, tenant_id, conv_id)
    ids = {mid for mid, _b, _a in stored if mid}
    missing = []
    for m in reversed(thread or []):  # Meta lists newest first: file oldest first
        if (m.get("from") or {}).get("id") != account or not m.get("id"):
            continue  # the guest's own messages arrive by webhook
        sent = _sent_at(m.get("created_time"))
        if sent is None or sent < since:
            continue
        if m["id"] in ids:
            out["matched_by_id"] += 1
            continue
        text = (m.get("message") or "").strip()
        if not text and any(at is not None and abs(at - sent) <= TEXT_MATCH_WINDOW for _mid, _body, at in stored):
            out["no_text"] += 1
            continue
        if any(body == text and at is not None and abs(at - sent) <= TEXT_MATCH_WINDOW for _mid, body, at in stored):
            out["matched_by_text"] += 1
            continue
        missing.append(
            {
                "ig_account_id": account,
                "recipient_id": ig_id,
                "message_id": m["id"],
                "text": text,
                "attachments": [] if text else [{"type": "attachment"}],
                "timestamp": int(sent.timestamp() * 1000),
            }
        )
    if not missing:
        return "ok"
    out["chats_with_missing"] += 1
    out["missing"] += len(missing)
    if len(out["conversation_ids"]) < 50:
        out["conversation_ids"].append(conv_id)
    if apply:
        if mark_read and thread[0].get("id") == missing[-1]["message_id"]:
            _keep_read(adapter, ig_id, conv_id)
        from app.workers.tasks.process_instagram_dm import process_instagram_echo

        for payload in missing:
            try:
                res = process_instagram_echo.run(payload)
            except Exception as exc:  # noqa: BLE001
                res = {"status": "failed"}
                logger.warning("instagram_app_replies file failed conversation=%s: %s", conv_id, type(exc).__name__)
            if res.get("status") == "ok":
                out["filed"] += 1
            elif res.get("status") != "duplicate":
                out["file_failed"] += 1
    return "ok"


def run(
    db: Session,
    tenant_id: str,
    *,
    days: int = 3,
    limit: int = 300,
    apply: bool = False,
    pause_seconds: float = 0.6,
    adapter=None,
) -> dict:
    """The one-off catch-up (scripts/backfill_instagram_app_replies.py). Dry run unless `apply`. Returns counts (see the
    module docstring); `conversation_ids` lists the chats that have a reply to file (at most 50)."""
    out = _counts()
    account, adapter = _connection(db, tenant_id, adapter)
    if not account:
        out["status"] = "not_connected"
        return out
    since = datetime.now(UTC) - timedelta(days=days)
    for n, (conv_id, ig_id) in enumerate(chats(db, tenant_id, since, limit)):
        if n and pause_seconds:
            time.sleep(pause_seconds)
        if _read_back(db, tenant_id, account, adapter, conv_id, ig_id, since, out, apply) == "rate_limited":
            out["status"] = "stopped_rate_limited"
            break

    if apply and out["filed"]:
        from app.core.audit import append_audit

        counts = {k: v for k, v in out.items() if k not in ("conversation_ids", "status")}
        append_audit(
            db,
            tenant_id=tenant_id,
            action="instagram.app_replies_backfilled",
            target_type="tenant",
            target_id=tenant_id,
            payload={"actor": "script:backfill_instagram_app_replies", "days": days, **counts},
        )
        db.commit()
    return out


# ── Automatic read-back of chats still waiting (beat `instagram_app_replies.sync_all_tenants`, every 10 min) ──────────
# Instagram does not send HAIP the replies typed in its app (Ratha's Meta app offers no echo field; none ever arrived), so
# every 10 minutes the chats no PERSON has answered yet are read back from Meta and any app reply is filed: "Needs you" first,
# then chats only the bot answered (until 23 Dec 2026 those were never read, so HAIP kept writing in chats the team had
# taken over). Capped per run; least recently read first, so a long backlog rotates; a rate-limit answer pauses the workspace
# for an hour.

MAX_CHATS_PER_RUN = 40
BOT_ANSWERED_PER_RUN = 10  # of those, kept for chats only the bot answered
BOT_ANSWERED_AFTER = timedelta(hours=2)
WAITING_LOOK_BACK = timedelta(days=7)  # = inbox_service.NEEDS_REPLY_MAX_AGE: older guest messages leave "Needs you"
RATE_LIMIT_PAUSE_SECONDS = 3600
_READ_KEY = "igsync:read:{tenant}"  # hash conversation id -> epoch seconds of the last read
_PAUSE_KEY = "igsync:pause:{tenant}"


def waiting_chats(db: Session, tenant_id: str) -> list[tuple[str, str, str | None, bool]]:
    """(conversation id, guest's Instagram id, last message time, in "Needs you") of open Instagram chats no person has
    answered: the Inbox's "Needs you" (inbox_service.state_parts, the tab's own rule) and chats whose guest wrote in the last
    7 days and only the bot answered. Newest first."""
    from app.services import inbox_service

    sq, state = inbox_service.state_parts(db, tenant_id)
    bot_answered = and_(
        state.in_(("ai", "waiting")),
        sq.c.last_in >= datetime.now(UTC) - WAITING_LOOK_BACK,
        or_(sq.c.last_human_out.is_(None), sq.c.last_in > sq.c.last_human_out),
    )
    rows = (
        db.query(Conversation.id, Conversation.guest_id, Conversation.last_message_at, state == "needs_you")
        .outerjoin(sq, sq.c.conv_id == Conversation.id)
        .filter(
            Conversation.tenant_id == tenant_id,
            Conversation.channel == ChannelType.INSTAGRAM,
            Conversation.is_open.is_(True),
            or_(state == "needs_you", bot_answered),
        )
        .all()
    )
    if not rows:
        return []
    ig_ids: dict[str, str] = {}
    for guest_id, value in db.query(GuestIdentity.guest_id, GuestIdentity.identity_value).filter(
        GuestIdentity.tenant_id == tenant_id,
        GuestIdentity.identity_type == "instagram_user_id",
        GuestIdentity.guest_id.in_({g for _c, g, _t, _n in rows}),
    ):
        ig_ids.setdefault(guest_id, value)
    out = [(conv_id, ig_ids[g], last, bool(needs)) for conv_id, g, last, needs in rows if g in ig_ids]
    return sorted(out, key=lambda r: str(r[2] or ""), reverse=True)


def _due_once(last_message_at: str | None, read_at: float) -> bool:
    """A chat only the bot answered is read ONCE per new message, two hours after it: a read can turn it unread in the
    Instagram app, so never over and over."""
    try:
        due = _aware(datetime.fromisoformat(str(last_message_at))) + BOT_ANSWERED_AFTER
    except (TypeError, ValueError):
        return False
    return datetime.now(UTC) >= due and read_at < due.timestamp()


def _redis():
    try:
        import redis

        from app.core.config import settings

        return redis.Redis.from_url(settings.REDIS_URL, socket_timeout=3, decode_responses=True)
    except Exception:  # noqa: BLE001
        return None


def sync_waiting(
    db: Session,
    tenant_id: str,
    *,
    adapter=None,
    redis_client=None,
    max_chats: int = MAX_CHATS_PER_RUN,
    pause_seconds: float = 0.6,
) -> dict:
    """One automatic round for one workspace: read back up to `max_chats` waiting chats (never read first, then the least
    recently read; newest guest message breaks a tie) and file the app replies found. Never raises for Redis trouble:
    without Redis it reads the newest chats, still capped."""
    out = _counts()
    r = redis_client if redis_client is not None else _redis()
    try:
        if r is not None and r.get(_PAUSE_KEY.format(tenant=tenant_id)):
            out["status"] = "paused_rate_limited"
            out.pop("conversation_ids")
            return out
    except Exception:  # noqa: BLE001
        r = None
    from app.services import ig_send_guard

    if ig_send_guard.auto_pause(db, tenant_id):
        # Instagram limited the account (owner, 15 Dec 2026): no read-backs either until the pause ends. Nothing is lost:
        # the first round after it reads each waiting chat back over WAITING_LOOK_BACK and files what was typed meanwhile.
        out["status"] = "paused_instagram_limited"
        out.pop("conversation_ids")
        return out
    account, adapter = _connection(db, tenant_id, adapter)
    if not account:
        out["status"] = "not_connected"
        out.pop("conversation_ids")
        return out
    todo = waiting_chats(db, tenant_id)
    if not todo:
        out.pop("conversation_ids")
        return out
    read_at: dict = {}
    key = _READ_KEY.format(tenant=tenant_id)
    if r is not None:
        try:
            read_at = r.hgetall(key) or {}
        except Exception:  # noqa: BLE001
            r = None
    order = {row[0]: n for n, row in enumerate(todo)}  # newest first
    todo.sort(key=lambda row: (float(read_at.get(row[0]) or 0), order[row[0]]))
    needs = [r for r in todo if r[3]]
    bot = [r for r in todo if not r[3] and _due_once(r[2], float(read_at.get(r[0]) or 0))]
    picked = needs[: max_chats - min(BOT_ANSWERED_PER_RUN, max_chats // 4, len(bot))]
    picked += bot[: max_chats - len(picked)]
    since = datetime.now(UTC) - WAITING_LOOK_BACK
    done: dict[str, float] = {}
    for n, (conv_id, ig_id, _t, _needs) in enumerate(picked):
        if n and pause_seconds:
            time.sleep(pause_seconds)
        result = _read_back(db, tenant_id, account, adapter, conv_id, ig_id, since, out, apply=True, mark_read=True)
        if result == "rate_limited":
            out["status"] = "paused_rate_limited"
            if r is not None:
                try:
                    r.set(_PAUSE_KEY.format(tenant=tenant_id), "1", ex=RATE_LIMIT_PAUSE_SECONDS)
                except Exception:  # noqa: BLE001
                    pass
            break
        done[conv_id] = time.time()
    out.pop("conversation_ids")
    if r is not None:
        try:
            if done:
                r.hset(key, mapping=done)
            stale = [c for c in read_at if c not in order]  # chats a person has answered
            if stale:
                r.hdel(key, *stale)
            r.expire(key, int(WAITING_LOOK_BACK.total_seconds()))
        except Exception:  # noqa: BLE001
            pass
    if out["filed"]:
        logger.info(
            "instagram_app_replies filed=%s chats=%s tenant=%s", out["filed"], out["chats_with_missing"], tenant_id
        )
    return out


# ── Right before HAIP sends something late ───────────────────────────────────────────────────────────────────────────


def _person_out(db: Session, tenant_id: str, conversation_id: str, since: datetime) -> bool:
    from app.services.work_queue_signals import contact_message_filters

    return (
        db.query(Message.id)
        .filter(
            Message.tenant_id == tenant_id,
            Message.conversation_id == conversation_id,
            Message.created_at > since,
            or_(Message.delivery_state.is_(None), Message.delivery_state != MessageDeliveryState.FAILED),
            *contact_message_filters(),
        )
        .first()
        is not None
    )


def person_answered(
    db: Session, tenant_id: str, conversation_id: str | None, ig_id: str | None, since: datetime, *, adapter=None
) -> bool:
    """Has a person replied in this chat since `since`, from HAIP or in the Instagram app? Asked right before a message HAIP
    sends LATE (form reminder, follow-ups, a late AI reply): one sent after the team answered lands on top of their reply and
    turns the chat unread again in the Instagram app (Jade, 23 Dec 2026). Reads the chat back first and files what it finds;
    a read that fails answers from what HAIP already has. Call it with nothing uncommitted: filing uses its own session."""
    from app.services import ig_send_guard

    if not conversation_id:
        return False
    since = _aware(since)
    if _person_out(db, tenant_id, conversation_id, since):
        return True
    account, adapter = _connection(db, tenant_id, adapter) if ig_id else (None, None)
    if not account or ig_send_guard.auto_pause(db, tenant_id):  # limited: no reads, and nothing automatic goes out anyway
        return False
    oldest = max(since, datetime.now(UTC) - WAITING_LOOK_BACK)
    _read_back(db, tenant_id, account, adapter, conversation_id, ig_id, oldest, _counts(), apply=True, mark_read=True)
    return _person_out(db, tenant_id, conversation_id, since)
