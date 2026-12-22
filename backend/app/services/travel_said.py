"""A rough travel time in the guest's own words ("mid January", "26th of Dec", "this weekend", "New Year"): owner, 22 Dec 2026,
"mid January is a date". The valid-lead rule (lead_validity) counts it like a travel date when no exact check-in date is on file.

Read from the guest's messages when the rule is evaluated: nothing is stored, no AI, so it also works for leads already there and
for chats HAIP does not read with AI. A month alone needs a word around it ("in March", "mid Jan", "26 May"), so "may I know the
price" or "march past" is not a date. A greeting ("Happy New Year") is not a date either.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.conversation import Conversation, Message, MessageDirection

_MONTH = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?"
    r"|nov(?:ember)?|dec(?:ember)?)\b"
)
_BEFORE = (
    r"(?:early|mid(?:dle)?(?:\s+of)?|end(?:\s+of)?|late|(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+week(?:\s+of)?"
    r"|in|during|next|coming|this|around|by)"
)
_DAY = r"(?:[12]\d|3[01]|0?[1-9])(?:st|nd|rd|th)?"
_PATTERNS = [
    rf"\b{_DAY}(?:\s*(?:-|to|and|&)\s*{_DAY})?\s*(?:of\s+)?{_MONTH}",  # 26 Jan, 20-22 Dec
    rf"\b{_MONTH}\s*{_DAY}\b(?!\d)",  # Jan 26
    rf"\b{_BEFORE}[\s-]+{_MONTH}",  # mid January, in March
    rf"\b{_MONTH}[\s-]+(?:end|mid|first week|second week|last week|month|20\d\d)\b",  # January end
    r"\b(?:this|next|coming|long)\s+weekend\b",
    r"\bnext\s+(?:week|month)\b",
    r"\b(?:first|second|third|fourth|1st|2nd|3rd|4th)\s+week\b(?:\s+of\s+(?:the|this|next)\s+month)?",  # 2nd week
    r"\blast\s+week\s+of\s+(?:the|this|next)\s+month\b",  # "last week" alone is usually the past, so it needs a month
    r"\bmonth[\s-]end\b|\bend\s+of\s+(?:the|this|next)\s+month\b",
    r"(?<!happy )(?<!merry )\b(?:new\s+year(?:'?s)?(?:\s+eve)?|christmas|xmas|diwali|dussehra|dasara|sankranti|pongal|ugadi|holi)\b",
]
_RE = re.compile("|".join(f"(?:{p})" for p in _PATTERNS), re.IGNORECASE)
# "I'll call you next week" is about the call, not the trip.
_CONTACT = re.compile(
    r"\b(?:call|talk|speak|confirm|revert|reply|ping|message|discuss|get back|let you know)\b[^.?!\n]{0,25}$",
    re.IGNORECASE,
)
# SQL pre-filter only (the pattern above decides).
_HINTS = (
    "jan",
    "feb",
    "mar",
    "apr",
    "may",
    "jun",
    "jul",
    "aug",
    "sep",
    "oct",
    "nov",
    "dec",
    "week",
    "month",
    "new year",
    "christmas",
    "xmas",
    "diwali",
    "dussehra",
    "dasara",
    "sankranti",
    "pongal",
    "ugadi",
    "holi",
)


def phrase(text: str | None) -> str | None:
    """The rough travel time in this message, as the guest wrote it, else None."""
    text = text or ""
    for m in _RE.finditer(text):
        if not _CONTACT.search(text[: m.start()]):
            return " ".join(m.group(0).split())
    return None


def for_inquiries(db: Session, tenant_id: str, inquiries: list) -> dict[str, str]:
    """{inquiry_id: the latest rough travel time the guest wrote since that enquiry began}."""
    wanted: dict[str, list] = {}
    for i in inquiries:
        if i.guest_id:
            wanted.setdefault(i.guest_id, []).append(i)
    if not wanted:
        return {}
    ids = list(wanted)
    said: dict[str, list[tuple[datetime, str]]] = {}
    body = func.lower(Message.body)
    for n in range(0, len(ids), 900):
        for guest_id, text, at in (
            db.query(Conversation.guest_id, Message.body, Message.created_at)
            .join(Message, Message.conversation_id == Conversation.id)
            .filter(
                Conversation.tenant_id == tenant_id,
                Message.tenant_id == tenant_id,
                Conversation.guest_id.in_(ids[n : n + 900]),
                Message.direction == MessageDirection.INBOUND,
                or_(*[body.like(f"%{h}%") for h in _HINTS]),
            )
            .order_by(Message.created_at.asc())
        ):
            found = phrase(text)
            if found and at is not None:
                said.setdefault(guest_id, []).append((at.replace(tzinfo=None), found))
    out = {}
    for guest_id, hits in said.items():
        for i in wanted[guest_id]:
            # words from an earlier trip must not date a newer enquiry
            since = i.created_at.replace(tzinfo=None) - timedelta(days=2) if i.created_at else None
            mine = [p for at, p in hits if since is None or at >= since]
            if mine:
                out[i.id] = mine[-1]
    return out
