"""Ad opening lines (17 Dec 2026): an Instagram chat that starts with an ad's ready-made message counts as an ad lead.

Instagram's "Send message" ad puts a fixed first message in the guest's box (Ratha: "please share JLR x Ratha - Exclusive
Caravan Itineraries"); a person writing on their own does not type that sentence. Meta's ad details often never reached
HAIP (read from the wrong place until 16 Dec, and lost for good on old chats), so the CLIENT lists their ads' opening lines
(``brand_config.reports.lead_source.ad_lines``, Reports > Lead source > Sources) and HAIP marks a chat whose FIRST typed
message from the guest contains one. Nothing is guessed: no list, no tagging; a line must be >= MIN_CHARS.

A match writes the normal ``lead_attribution`` row (source_type ad, no ad id, headline = the line, raw_referral
{"via": "opening_line", "line"}), so every paid / organic count (lead_paid, Marketing, this report) agrees. A comment / story
row is upgraded with its old values kept in raw_referral["before"]; a row with a real ad is never touched. Removing a line
takes its tags off again (``untag``). Past chats: ``tag_past`` runs when the lines are saved (last LOOKBACK_DAYS).
"""

from __future__ import annotations

import re
from collections import Counter
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.lead_attribution import LeadAttribution

MIN_CHARS = 10
MAX_LINES = 20
MAX_CHARS = 200
LOOKBACK_DAYS = 120
VIA = "opening_line"
_KEEP = ("source_type", "source_url", "headline", "media_type", "raw_referral")


def norm(text: str | None) -> str:
    """Case, dashes, quotes, emoji and spacing ignored: "JLR x Ratha – Exclusive" == "jlr x ratha exclusive"."""
    return " ".join(re.sub(r"[\W_]+", " ", (text or "").casefold()).split())


def clean_lines(lines) -> list[str]:
    out, seen = [], set()
    for raw in lines or []:
        line = " ".join(str(raw or "").split())[:MAX_CHARS]
        if len(norm(line)) >= MIN_CHARS and norm(line) not in seen:
            seen.add(norm(line))
            out.append(line)
    return out[:MAX_LINES]


def match(text: str | None, lines: list[str]) -> str | None:
    t = norm(text)
    return next((line for line in lines if len(norm(line)) >= MIN_CHARS and norm(line) in t), None)


def _first_texts(db: Session, tenant_id: str, *, conversation_id: str | None = None, since: datetime | None = None):
    """[(conversation_id, inquiry_id, guest_id, body, created_at)]: each Instagram chat's first typed guest message."""
    typed = and_(
        Message.tenant_id == tenant_id,
        Message.direction == MessageDirection.INBOUND,
        Message.is_internal.is_(False),
        Message.body.isnot(None),
        ~Message.body.like("[%"),  # [ig_reel], [image] ... are not typed text
    )
    convs = select(Conversation.id).where(
        Conversation.tenant_id == tenant_id, Conversation.channel == ChannelType.INSTAGRAM
    )
    if conversation_id:
        convs = convs.where(Conversation.id == conversation_id)
    if since:
        convs = convs.where(Conversation.created_at >= since)
    first = (
        db.query(Message.conversation_id.label("cid"), func.min(Message.created_at).label("at"))
        .filter(typed, Message.conversation_id.in_(convs))
        .group_by(Message.conversation_id)
        .subquery()
    )
    return (
        db.query(
            Message.conversation_id, Conversation.inquiry_id, Conversation.guest_id, Message.body, Message.created_at
        )
        .join(first, and_(first.c.cid == Message.conversation_id, first.c.at == Message.created_at))
        .join(Conversation, Conversation.id == Message.conversation_id)
        .filter(typed)
        .all()
    )


def _apply(db: Session, tenant_id: str, row_data, line: str, existing: LeadAttribution | None) -> bool:
    cid, inquiry_id, guest_id, _body, at = row_data
    if existing is not None:
        if existing.source_type == "ad" or existing.ad_id:
            return False  # a real ad (or an earlier match) stays as it is
        before = {k: getattr(existing, k) for k in _KEEP}
        existing.source_type, existing.headline, existing.raw_referral = (
            "ad",
            line,
            {"via": VIA, "line": line, "before": before},
        )
        existing.inquiry_id = existing.inquiry_id or inquiry_id
        db.flush()
        return True
    from app.services.attribution_service import record_referral_attribution

    record_referral_attribution(
        db,
        tenant_id,
        conversation_id=cid,
        guest_id=guest_id,
        destination_channel="instagram",
        inquiry_id=inquiry_id,
        source_type="ad",
        headline=line,
        raw_referral={"via": VIA, "line": line},
        first_message_at=at,
    )
    return True


def tag_conversation(db: Session, tenant_id: str, conversation_id: str, lines: list[str]) -> bool:
    """New DM: mark the chat when its first typed message carries an ad line. True when a row was written."""
    if not lines:
        return False
    existing = db.query(LeadAttribution).filter_by(tenant_id=tenant_id, conversation_id=conversation_id).first()
    if existing is not None and (existing.source_type == "ad" or existing.ad_id):
        return False
    rows = _first_texts(db, tenant_id, conversation_id=conversation_id)
    line = match(rows[0][3], lines) if rows else None
    return bool(line) and _apply(db, tenant_id, rows[0], line, existing)


def untag(db: Session, tenant_id: str, lines: list[str]) -> int:
    """Take off the opening-line tags whose line is no longer listed (the old comment / story source comes back)."""
    keep = {norm(line) for line in lines}
    n = 0
    for row in (
        db.query(LeadAttribution)
        .filter(
            LeadAttribution.tenant_id == tenant_id, LeadAttribution.source_type == "ad", LeadAttribution.ad_id.is_(None)
        )
        .all()
    ):
        ref = row.raw_referral if isinstance(row.raw_referral, dict) else {}
        if ref.get("via") != VIA or norm(ref.get("line")) in keep:
            continue
        if ref.get("before"):
            for k, v in ref["before"].items():
                setattr(row, k, v)
        else:
            db.delete(row)
        n += 1
    db.flush()
    return n


def tag_past(db: Session, tenant_id: str, lines: list[str], now: datetime | None = None) -> int:
    """Mark the last LOOKBACK_DAYS of Instagram chats that opened with a listed line. Safe to run again."""
    if not lines:
        return 0
    since = (now or datetime.now(UTC)) - timedelta(days=LOOKBACK_DAYS)
    rows = [(r, line) for r in _first_texts(db, tenant_id, since=since) if (line := match(r[3], lines))]
    if not rows:
        return 0
    existing = {
        a.conversation_id: a
        for a in db.query(LeadAttribution)
        .filter(LeadAttribution.tenant_id == tenant_id, LeadAttribution.conversation_id.in_([r[0] for r, _ in rows]))
        .all()
    }
    return sum(_apply(db, tenant_id, r, line, existing.get(r[0])) for r, line in rows)


def suggestions(
    db: Session, tenant_id: str, lines: list[str], now: datetime | None = None, limit: int = 8
) -> list[dict]:
    """First messages that several Instagram chats in the last 60 days opened with: likely an ad's ready-made text.
    Only a hint for the owner; nothing counts until they add it."""
    since = (now or datetime.now(UTC)) - timedelta(days=60)
    listed = {norm(line) for line in lines}
    counts: Counter = Counter()
    shown: dict[str, str] = {}
    for r in _first_texts(db, tenant_id, since=since):
        key = norm(r[3])
        if len(key) >= MIN_CHARS and key not in listed and not match(r[3], lines):
            counts[key] += 1
            shown.setdefault(key, " ".join(r[3].split())[:MAX_CHARS])
    return [{"text": shown[k], "chats": n} for k, n in counts.most_common(limit) if n >= 3]
