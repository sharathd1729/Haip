"""Instagram sending safety (13 Dec 2026). Instagram restricted Ratha's and Jade's accounts after their automations
went live: high volume, the same reply under many comments, bursts, and HAIP kept retrying after Instagram said stop.

This is the ONE place for:
  * how many automated Instagram messages a workspace may send: HOURLY_CAP / DAILY_CAP, lower (WARMUP_*) in the first
    WARMUP_DAYS after Instagram is connected and again for WARMUP_DAYS after an automatic pause;
  * the gap between automated answers to comments (reserve_delay: a random GAP_SECONDS per send, one queue per
    workspace, so a burst of comments or "send to existing comments" goes out one by one);
  * the automatic stop: when Instagram answers a send with a rate-limit or block error (meta_graph.limit_reason), every automated
    Instagram send stops for PAUSE_HOURS (brand_config.ig_automations.auto_paused_until + auto_pause_reason), owners and
    managers get a push, and the automations screen shows it with "Resume now".

Counted as automated: outbound Instagram messages HAIP sent on its own (sender_kind in AUTOMATED_KINDS, or
sent_autonomously) + automation public replies under comments (ig_automation_events "public_reply"). A person's own
sends are never stopped by the caps or the pause, and are not counted.
"""

from __future__ import annotations

import logging
import random
import time
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.adapters.instagram.meta_graph import LIMIT_CODES, LIMIT_PHRASES, limit_reason  # noqa: F401 -- shared here

logger = logging.getLogger(__name__)

HOURLY_CAP = 60
DAILY_CAP = 400
WARMUP_DAYS = 7
WARMUP_HOURLY_CAP = 20
WARMUP_DAILY_CAP = 150
GAP_SECONDS = (30, 120)
# Celery's Redis broker re-delivers a task whose countdown passes its visibility timeout (1 h): a comment that would
# wait longer than this is skipped ("workspace_busy") instead of queued.
MAX_WAIT_SECONDS = 50 * 60
PAUSE_HOURS = 24

AUTOMATED_KINDS = ("automation", "automation_away", "ai_auto", "ai_holding", "system", "playbook", "campaign")

_SLOT_KEY = "igguard:slot:{tenant}"
# One atomic step: the next free send time = max(now, last reserved) + gap, kept only when it is within the longest wait
# (a skipped comment must not push every later one further back).
_SLOT_LUA = """
local last = tonumber(redis.call('GET', KEYS[1]) or '0')
local now = tonumber(ARGV[1])
local slot = math.max(now, last) + tonumber(ARGV[2])
if slot - now <= tonumber(ARGV[3]) then
  redis.call('SET', KEYS[1], tostring(slot), 'EX', 86400)
end
return tostring(slot)
"""


def _now(now: datetime | None) -> datetime:
    return now or datetime.now(UTC)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _parse(value) -> datetime | None:
    try:
        return _aware(datetime.fromisoformat(value)) if value else None
    except (TypeError, ValueError):
        return None


def _cfg(db: Session, tenant_id: str) -> dict:
    from app.models.tenant import Tenant

    return (db.query(Tenant.brand_config).filter(Tenant.id == tenant_id).scalar() or {}).get("ig_automations") or {}


# ── The automatic pause ──────────────────────────────────────────────────────


def auto_pause(db: Session, tenant_id: str, now: datetime | None = None) -> dict | None:
    """{"until", "reason"} while the automatic pause lasts, else None."""
    cfg = _cfg(db, tenant_id)
    until = _parse(cfg.get("auto_paused_until"))
    if until and until > _now(now):
        return {"until": until, "reason": cfg.get("auto_pause_reason") or ""}
    return None


@contextmanager
def _session():
    """Its own session, so the pause is kept even when the caller rolls back its work after the failed send."""
    from app.core.database import SessionLocal

    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def trip(tenant_id: str, reason: str, now: datetime | None = None) -> bool:
    """Start the automatic pause (once: a pause already running is left as it is). Audited, owners and managers get a
    push. Never raises: the caller is in the middle of a failed send."""
    from sqlalchemy.orm.attributes import flag_modified

    from app.core.audit import append_audit
    from app.core.database import set_tenant_context
    from app.models.tenant import Tenant

    now = _now(now)
    try:
        with _session() as db:
            set_tenant_context(db, tenant_id)
            tenant = db.query(Tenant).filter_by(id=tenant_id).first()
            if tenant is None:
                return False
            bc = dict(tenant.brand_config or {})
            cfg = dict(bc.get("ig_automations") or {})
            current = _parse(cfg.get("auto_paused_until"))
            if current and current > now:
                return False
            until = now + timedelta(hours=PAUSE_HOURS)
            cfg.update(
                auto_paused_until=until.isoformat(),
                auto_paused_at=now.isoformat(),
                auto_pause_reason=(reason or "Instagram limited this account")[:300],
            )
            bc["ig_automations"] = cfg
            tenant.brand_config = bc
            flag_modified(tenant, "brand_config")
            append_audit(
                db,
                tenant_id=tenant_id,
                action="ig_automation.auto_paused",
                target_type="tenant",
                target_id=tenant_id,
                payload={"actor": "system", "until": until.isoformat(), "reason": cfg["auto_pause_reason"]},
            )
            db.commit()
            logger.warning("ig_send_guard_auto_paused tenant=%s until=%s", tenant_id, until.isoformat())
            _alert(db, tenant_id, until)
            return True
    except Exception:  # noqa: BLE001
        logger.exception("ig_send_guard_trip_failed tenant=%s", tenant_id)
        return False


def _alert(db: Session, tenant_id: str, until: datetime) -> None:
    from zoneinfo import ZoneInfo

    from app.models.user import User, UserRole
    from app.services.push_service import send_to_tenant

    when = until.astimezone(ZoneInfo("Asia/Kolkata")).strftime("%d %b, %I:%M %p").replace(" 0", " ")
    people = (
        db.query(User.id)
        .filter(
            User.tenant_id == tenant_id,
            User.is_active.is_(True),
            User.is_deleted.isnot(True),
            User.role.in_([UserRole.OWNER, UserRole.MANAGER]),
        )
        .all()
    )
    for (user_id,) in people:
        send_to_tenant(
            db,
            tenant_id,
            title="Instagram automations paused",
            body=f"Instagram limited your account, so HAIP stopped automatic Instagram messages until "
            f"{when}. Messages you send yourself still go.",
            url="/dashboard/instagram-automations",
            tag="haip-ig-limit",
            user_id=user_id,
        )


def resume(cfg: dict) -> dict:
    """The ig_automations settings with the automatic pause cleared (the owner's "Resume now"). auto_paused_at is
    kept, so the slower warm-up limits still apply for WARMUP_DAYS."""
    return {**cfg, "auto_paused_until": None, "auto_pause_reason": None}


def adapter_for(tenant_id: str, access_token: str, ig_account_id: str, db: Session | None = None):
    """The Instagram adapter for sending, wired to start the automatic pause when Instagram says stop. With `db` (the
    automations), every message send is also refused while the pause lasts (InstagramSendPaused, no call to Meta);
    without it (a person's send from the Inbox) it always goes."""
    from app.adapters.instagram.meta_graph import InstagramGraphAdapter

    adapter = InstagramGraphAdapter(access_token=access_token, ig_account_id=ig_account_id)
    adapter.on_limit = lambda reason: trip(tenant_id, reason)
    if db is not None:

        def _paused() -> str | None:
            paused = auto_pause(db, tenant_id)
            if not paused:
                return None
            return paused["reason"] or "Instagram limited this account"

        adapter.paused = _paused
    return adapter


# ── Limits ───────────────────────────────────────────────────────────────────


def caps(db: Session, tenant_id: str, now: datetime | None = None) -> tuple[int, int]:
    """(hourly, daily) for this workspace now: the warm-up limits while Instagram was connected or automatically paused
    in the last WARMUP_DAYS, else the normal ones."""
    from app.models.integration import Integration

    now = _now(now)
    recent = now - timedelta(days=WARMUP_DAYS)
    connected = _aware(
        db.query(func.max(Integration.created_at))
        .filter(Integration.tenant_id == tenant_id, Integration.kind == "instagram")
        .scalar()
    )
    paused_at = _parse(_cfg(db, tenant_id).get("auto_paused_at"))
    if (connected and connected > recent) or (paused_at and paused_at > recent):
        return WARMUP_HOURLY_CAP, WARMUP_DAILY_CAP
    return HOURLY_CAP, DAILY_CAP


def sent_count(db: Session, tenant_id: str, since: datetime) -> int:
    """Automated Instagram sends since `since` (see the module docstring)."""
    from app.models.conversation import ChannelType, Message, MessageDeliveryState, MessageDirection
    from app.models.ig_automation import IgAutomationEvent

    messages = (
        db.query(func.count(Message.id))
        .filter(
            Message.tenant_id == tenant_id,
            Message.channel == ChannelType.INSTAGRAM,
            Message.direction == MessageDirection.OUTBOUND,
            Message.created_at >= since,
            or_(Message.delivery_state.is_(None), Message.delivery_state != MessageDeliveryState.FAILED),
            or_(Message.sender_kind.in_(AUTOMATED_KINDS), Message.sent_autonomously.is_(True)),
        )
        .scalar()
        or 0
    )
    public = (
        db.query(func.count(IgAutomationEvent.id))
        .filter(
            IgAutomationEvent.tenant_id == tenant_id,
            IgAutomationEvent.kind == "public_reply",
            IgAutomationEvent.created_at >= since,
        )
        .scalar()
        or 0
    )
    return int(messages) + int(public)


def blocked_reason(db: Session, tenant_id: str, now: datetime | None = None) -> str | None:
    """Why no automated Instagram message may go out now ("instagram_limited", "workspace_hourly_cap",
    "workspace_daily_cap"), or None."""
    now = _now(now)
    if auto_pause(db, tenant_id, now):
        return "instagram_limited"
    hourly, daily = caps(db, tenant_id, now)
    if sent_count(db, tenant_id, now - timedelta(hours=1)) >= hourly:
        return "workspace_hourly_cap"
    if sent_count(db, tenant_id, now - timedelta(days=1)) >= daily:
        return "workspace_daily_cap"
    return None


def status(db: Session, tenant_id: str, now: datetime | None = None) -> dict:
    """What the automations screen shows: the pause, the limits and what was sent."""
    now = _now(now)
    paused = auto_pause(db, tenant_id, now)
    hourly, daily = caps(db, tenant_id, now)
    return {
        "auto_paused_until": paused["until"].isoformat() if paused else None,
        "auto_pause_reason": paused["reason"] if paused else None,
        "hourly_cap": hourly,
        "daily_cap": daily,
        "warm_up": (hourly, daily) == (WARMUP_HOURLY_CAP, WARMUP_DAILY_CAP),
        "sent_last_hour": sent_count(db, tenant_id, now - timedelta(hours=1)),
        "sent_today": sent_count(db, tenant_id, now - timedelta(days=1)),
    }


# ── Spacing ──────────────────────────────────────────────────────────────────

SPACING = True  # tests switch it off (conftest) so a comment answer runs at once


def comment_delay(tenant_id: str) -> int | None:
    """Seconds an automated comment answer waits (reserve_delay), 0 when spacing is off, None = skip it."""
    return reserve_delay(tenant_id) if SPACING else 0


def reserve_delay(tenant_id: str, *, now: float | None = None, client=None, rng=random) -> int | None:
    """Seconds this automated comment answer should wait: the workspace's next free slot plus a random GAP_SECONDS.
    None = the queue is longer than MAX_WAIT_SECONDS (skip it). Without Redis: just the random gap."""
    gap = rng.randint(*GAP_SECONDS)
    now_ts = time.time() if now is None else now
    if client is None:
        from app.core import cache

        client = cache._client()
    if client is None:
        return gap
    try:
        slot = float(client.eval(_SLOT_LUA, 1, _SLOT_KEY.format(tenant=tenant_id), now_ts, gap, MAX_WAIT_SECONDS))
    except Exception as exc:  # noqa: BLE001 -- Redis trouble must not stop the answer
        logger.warning("ig_send_guard_slot_failed tenant=%s: %s", tenant_id, exc)
        return gap
    wait = max(int(round(slot - now_ts)), 0)
    return None if wait > MAX_WAIT_SECONDS else wait
