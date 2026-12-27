"""Deterministic structured auto-tagging for leads (Phase 2).

Zero LLM calls, instant execution — safe to run inside Celery tasks or read-time fallback.
Extracts:
  * dates              — check-in/check-out or date mentions
  * guest_count        — adults+children or parsed guest/couple/family mentions
  * property_interest  — matched active property names
  * channel_intent     — merged channels on the profile
  * intent_level       — high_intent | warm | browsing
"""
from __future__ import annotations

import re
from typing import Any, Optional

from sqlalchemy.orm import Session

_GUEST_COUNT_RE = re.compile(
    r"\b(\d{1,2})\s*(?:guests?|people|pax|adults?|persons?|members?)\b|\b(family of \d{1,2})\b|\b(\d{1,2}\s*couples?)\b",
    re.I,
)
_DATE_RE = re.compile(
    r"\b(\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?|\d{4}-\d{2}-\d{2})\b",
    re.I,
)
_HIGH_INTENT_RE = re.compile(
    r"\b(price|tariff|rate|quote|book|booking|reserve|available|availability|cost|total|advance|deposit|payment|weekend|check[- ]?in)\b",
    re.I,
)
_WARM_RE = re.compile(r"\b(photos?|pictures?|video|location|distance|amenities|pool|food|meals?|pet|family|couple)\b", re.I)


def extract_auto_tags(
    inquiry: Any,
    *,
    messages: list[Any] = (),
    calls: list[Any] = (),
    property_names: list[str] = (),
    channels: list[str] = (),
) -> dict[str, Any]:
    """Return structured auto-tags dict for a lead."""
    corpus_parts: list[str] = []
    for m in messages:
        body = getattr(m, "body", None)
        if body:
            corpus_parts.append(str(body))
    for c in calls:
        s = getattr(c, "ai_summary", None) or getattr(c, "disposition_note", None)
        if s:
            corpus_parts.append(str(s))
    corpus = " \n ".join(corpus_parts)
    corpus_low = corpus.lower()

    # Dates
    dates: list[str] = []
    ci = getattr(inquiry, "check_in", None)
    co = getattr(inquiry, "check_out", None)
    if ci:
        dates.append(str(ci)[:10])
    if co:
        dates.append(str(co)[:10])
    if not dates and corpus:
        for m in _DATE_RE.findall(corpus):
            val = m.strip()
            if val and val not in dates:
                dates.append(val)
            if len(dates) >= 2:
                break

    # Guest count
    guest_count: Optional[str] = None
    adults = int(getattr(inquiry, "adults", None) or 0)
    children = int(getattr(inquiry, "children", None) or 0)
    if adults + children > 0:
        total = adults + children
        guest_count = f"{total} guest{'s' if total != 1 else ''}"
    elif corpus:
        gm = _GUEST_COUNT_RE.search(corpus)
        if gm:
            raw = gm.group(0).strip()
            guest_count = raw

    # Property interest
    matched_props: list[str] = []
    existing_pi = getattr(inquiry, "property_interest", None)
    if isinstance(existing_pi, list):
        for p in existing_pi:
            if p and str(p) not in matched_props:
                matched_props.append(str(p))
    for name in property_names:
        if name and name.lower() in corpus_low and name not in matched_props:
            matched_props.append(name)

    # Intent scoring (deterministic)
    has_high_kw = bool(_HIGH_INTENT_RE.search(corpus))
    has_warm_kw = bool(_WARM_RE.search(corpus))
    if (dates and (guest_count or has_high_kw)) or (has_high_kw and guest_count):
        intent_level = "high_intent"
    elif dates or guest_count or has_high_kw or has_warm_kw or matched_props:
        intent_level = "warm"
    else:
        intent_level = "browsing"

    return {
        "dates": dates,
        "guest_count": guest_count,
        "property_interest": matched_props[:4],
        "channel_intent": list(channels)[:4],
        "intent_level": intent_level,
    }


def sync_auto_tags(db: Session, tenant_id: str, inquiry_id: str) -> Optional[dict[str, Any]]:
    """Recompute and persist structured auto_tags inside inquiry.custom_fields['auto_tags']."""
    from sqlalchemy.orm.attributes import flag_modified

    from app.models.call import Call
    from app.models.conversation import Conversation, Message
    from app.models.inquiry import Inquiry
    from app.models.property import Property
    from app.services import lead_attribution_summary as attr_sum

    inq = db.query(Inquiry).filter_by(id=inquiry_id, tenant_id=tenant_id).first()
    if not inq:
        return None
    convs = db.query(Conversation).filter_by(tenant_id=tenant_id, guest_id=inq.guest_id).all()
    conv_ids = [c.id for c in convs]
    messages = (
        db.query(Message)
        .filter(Message.tenant_id == tenant_id, Message.conversation_id.in_(conv_ids), Message.is_internal.is_(False))
        .order_by(Message.created_at.desc())
        .limit(40)
        .all()
        if conv_ids
        else []
    )
    calls = (
        db.query(Call)
        .filter_by(tenant_id=tenant_id, guest_id=inq.guest_id)
        .order_by(Call.created_at.desc())
        .limit(10)
        .all()
    )
    prop_names = [
        name for (name,) in db.query(Property.name).filter_by(tenant_id=tenant_id, is_active=True).limit(50).all()
    ]
    channels = attr_sum.linked_channels(convs=convs, calls=calls)
    tags = extract_auto_tags(inq, messages=messages, calls=calls, property_names=prop_names, channels=channels)

    cf = dict(inq.custom_fields or {}) if isinstance(inq.custom_fields, dict) else {}
    cf["auto_tags"] = tags
    inq.custom_fields = cf
    flag_modified(inq, "custom_fields")
    return tags
