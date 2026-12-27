"""Unified Lead origin attribution, merged channel summary, AI-vs-Human actor badges, and handling mode.

Reads ONLY existing tables (Inquiry, LeadAttribution, Conversation, Call, GuestIdentity) — zero new tables, zero LLM calls.
Canonical origin codes:
  organic_post | meta_ad | google_ad | ig_dm | ig_comment | whatsapp | website_chat |
  echo_call | creator_utm | referral | manual
"""
from __future__ import annotations

from typing import Any, Optional

ORIGIN_LABELS: dict[str, str] = {
    "organic_post": "Organic Post",
    "meta_ad": "Meta Ad",
    "google_ad": "Google Ad",
    "ig_dm": "Instagram DM",
    "ig_comment": "Instagram Comment",
    "whatsapp": "WhatsApp",
    "website_chat": "Website Chat",
    "echo_call": "Echo Call",
    "creator_utm": "Creator / Partner Link",
    "referral": "Referral",
    "manual": "Manual Entry",
}

_CHANNEL_LABELS: dict[str, str] = {
    "whatsapp": "WhatsApp",
    "instagram": "IG DM",
    "ig_comment": "IG Comment",
    "voice": "Echo Call",
    "call": "Echo Call",
    "website": "Website",
    "web_chat": "Website",
    "facebook": "Facebook",
}


def _val(x: Any) -> str:
    if x is None:
        return ""
    return str(getattr(x, "value", x)).lower()


def _source_ref_from_attr(attr: Any, custom: dict) -> Optional[str]:
    if attr is not None:
        for field in ("campaign_name", "ad_name", "ad_id", "source_url", "headline"):
            v = getattr(attr, field, None)
            if v:
                return str(v)[:140]
    utm = custom.get("utm") if isinstance(custom.get("utm"), dict) else {}
    for k in ("utm_campaign", "utm_source", "utm_content"):
        if utm.get(k):
            return str(utm[k])[:140]
    if custom.get("website_ref"):
        return str(custom["website_ref"])[:140]
    if custom.get("referrer"):
        return str(custom["referrer"])[:140]
    return None


def resolve_origin(
    inquiry: Any,
    attributions: list[Any] = (),
    convs: list[Any] = (),
    calls: list[Any] = (),
) -> dict[str, Any]:
    """Return canonical {code, label, source_ref, touchpoints} for a lead."""
    custom = inquiry.custom_fields if isinstance(getattr(inquiry, "custom_fields", None), dict) else {}
    utm = custom.get("utm") if isinstance(custom.get("utm"), dict) else {}
    utm_camp = str(utm.get("utm_campaign") or "").lower()
    utm_src = str(utm.get("utm_source") or "").lower()
    raw_src = _val(getattr(inquiry, "source", None))
    attr = attributions[0] if attributions else None
    attr_type = _val(getattr(attr, "source_type", None)) if attr else ""
    has_gclick = bool(custom.get("google_click")) or "google" in utm_src or utm_src == "gads"

    if utm_camp.startswith("cr-"):
        code = "creator_utm"
    elif has_gclick:
        code = "google_ad"
    elif attr_type == "ad" or raw_src in ("meta_ad", "ctwa", "facebook_ad", "ig_ad", "instagram_ad"):
        code = "meta_ad"
    elif attr_type == "post" or utm_camp.startswith("c-"):
        code = "organic_post"
    elif raw_src in ("ig_comment", "instagram_comment"):
        code = "ig_comment"
    elif raw_src in ("ig_dm", "instagram", "instagram_dm"):
        code = "ig_dm"
    elif raw_src in ("website", "web", "website_chat", "web_chat"):
        code = "website_chat"
    elif raw_src in ("call", "inbound_call", "echo_call", "ivr", "voice"):
        code = "echo_call"
    elif raw_src in ("referral", "guest_referral"):
        code = "referral"
    elif raw_src in ("whatsapp", "wa_direct", "wa"):
        code = "whatsapp"
    elif raw_src in ("manual", "walk_in", "agent_manual"):
        code = "manual"
    elif calls and not convs:
        code = "echo_call"
    elif convs:
        ch = _val(getattr(convs[0], "channel", None))
        code = "ig_dm" if ch == "instagram" else ("website_chat" if ch in ("web_chat", "website") else "whatsapp")
    else:
        code = "manual"

    ref = _source_ref_from_attr(attr, custom)
    if not ref and getattr(inquiry, "heard_about_note", None):
        ref = str(inquiry.heard_about_note)[:140]

    return {
        "code": code,
        "label": ORIGIN_LABELS.get(code, code.replace("_", " ").title()),
        "source_ref": ref,
        "touchpoints": len(convs) + len(calls),
    }


def linked_channels(convs: list[Any] = (), calls: list[Any] = (), signals: set[str] | None = None) -> list[str]:
    """Ordered unique human labels for every channel merged onto this unified Lead Profile."""
    out: list[str] = []
    seen: set[str] = set()

    def add(lbl: str) -> None:
        if lbl and lbl not in seen:
            seen.add(lbl)
            out.append(lbl)

    for c in convs:
        ch = _val(getattr(c, "channel", None))
        if ch in _CHANNEL_LABELS:
            add(_CHANNEL_LABELS[ch])
    if calls:
        add("Echo Call")
    if signals:
        if "whatsapp_number" in signals:
            add("WhatsApp")
        if "instagram_user_id" in signals:
            add("IG DM")
    return out


def handling_mode(convs: list[Any] = ()) -> str:
    """Return 'ai' when any active conversation has autonomous/draft AI enabled, else 'human'."""
    active = [c for c in convs if _val(getattr(c, "channel", None)) in ("whatsapp", "instagram", "web_chat", "website")]
    if not active:
        return "human"
    for c in active:
        mode = _val(getattr(c, "ai_mode", None))
        if mode and mode != "off":
            return "ai"
    return "human"


_AI_ACTORS = frozenset({"system", "ai", "autopilot", "echo", "ai_sales_agent", "haip", "playbook"})


def stage_actor_badge(changed_by: Optional[str], names: dict[str, str]) -> tuple[str, str, str]:
    """Return (actor_kind, actor_label, moved_by) for a stage log row."""
    raw = (changed_by or "system").strip()
    low = raw.lower()
    if low in _AI_ACTORS or low.startswith("ai:") or low.startswith("ai_"):
        return ("ai", "AI (HAIP / Echo)", "ai")
    staff_name = names.get(raw) or (raw[6:] if raw.startswith("human:") else None)
    label = f"Human ({staff_name})" if staff_name else "Human (Team)"
    return ("human", label, f"human:{raw}")


def message_actor_badge(
    *,
    outbound: bool,
    is_ai: bool,
    sender_kind: Optional[str],
    sender_name: Optional[str],
) -> tuple[str, str]:
    """Return (actor_kind, actor_label) for a message bubble."""
    if not outbound:
        return ("guest", sender_name or "Guest")
    sk = (sender_kind or "").lower()
    if is_ai or sk in ("automation", "automation_away", "ai_auto", "ai_holding", "playbook", "system", "campaign"):
        return ("ai", "AI (HAIP / Echo)")
    name = (sender_name or "").strip()
    return ("human", f"Human ({name})" if name else "Human (Team)")


def call_actor_badge(call: Any, names: dict[str, str]) -> tuple[str, str]:
    """Return (actor_kind, actor_label) for a call card (Echo voice AI vs human staff)."""
    provider = _val(getattr(call, "ivr_provider", None))
    agent_id = getattr(call, "agent_id", None)
    if not agent_id and provider in ("vobiz", "mcube", "echo", "voice_twin"):
        return ("ai", "AI (HAIP / Echo)")
    staff_name = names.get(agent_id) if agent_id else None
    if staff_name:
        return ("human", f"Human ({staff_name})")
    if provider == "manual":
        return ("human", "Human (Team)")
    return ("ai", "AI (HAIP / Echo)")
