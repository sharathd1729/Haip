"""Messages that need no person: the ONE rule behind My day (work_queue_service), the lead type a new chat starts with
(lead_auto_create) and the Inbox's "needs a reply" view.

  opted_out     a STOP / "Stop updates" (the campaign's own button): never a task, never a lead to chase
  business      another business writing to us: an auto-reply or advert (agent_escalation_rules.is_business_broadcast) or a
                WhatsApp template ("[template]": only a business account can send one). Not a guest lead.
  shared_media  only a reel / post / sticker / heart shared with no words: nothing to answer
  ack           "ok", "thanks", "maybe later", an emoji: the guest closed the turn

Rathaa, Dec 2026: My day held 151 items, 43 of them campaign replies such as "Stop updates", "Kk" and other businesses'
"Greetings from ..." auto-replies; "Not called yet" listed a clothing shop that sent a template.
"""

from __future__ import annotations

import re

from app.services import agent_escalation_rules as rules
from app.services.opt_out_detector import detect_opt_out

# Shared reels / posts / stickers / hearts only. Never a photo, video, voice note or document: a guest sends those on purpose
# (a screenshot of dates, a voice question).
_MEDIA_ONLY = re.compile(
    r"^\[(ig_reel|ig_post|ig_story|reel|share|story mention|story_mention|sticker|like_heart|animated_image|gif)\]$",
    re.IGNORECASE,
)
_LATER = {
    "maybe later",
    "later",
    "not now",
    "not interested",
    "no thanks",
    "no thank you",
    "will let you know",
    "will get back",
    "will get back to you",
    "will check and let you know",
}


def reason(text: str | None) -> str | None:
    """Why this message needs no person, or None when someone should look at it."""
    t = (text or "").strip()
    if not t:
        return None
    if detect_opt_out(t).direction == "opt_out":
        return "opted_out"
    if t.lower() == "[template]" or rules.is_business_broadcast(t):
        return "business"
    if _MEDIA_ONLY.match(t):
        return "shared_media"
    if rules.is_acknowledgement(t) or re.sub(r"[^a-z ]", "", t.lower()).strip() in _LATER:
        return "ack"
    return None


def is_business(text: str | None) -> bool:
    return reason(text) == "business"


# The same idea as an exact-text list the database can match (inbox_service "Needs reply"): a guest's last message that is
# only one of these does not put the conversation back on our turn. Every entry has a reason() (test_contact_noise).
NO_REPLY_BODIES = frozenset(
    {
        "ok",
        "okay",
        "okk",
        "okie",
        "ok.",
        "okay.",
        "k",
        "kk",
        "ok thanks",
        "okay thanks",
        "ok thank you",
        "okay thank you",
        "thanks",
        "thanks!",
        "thank you",
        "thank you!",
        "thank you so much",
        "thanks a lot",
        "thanku",
        "thankyou",
        "thx",
        "ty",
        "tq",
        "noted",
        "sure",
        "alright",
        "fine",
        "great",
        "cool",
        "done",
        "👍",
        "🙏",
        "👍🏻",
        "🙏🏻",
        "❤️",
        "maybe later",
        "not now",
        "not interested",
        "no thanks",
        "stop",
        "stop updates",
        "stop promotions",
        "unsubscribe",
        "[template]",
        "[ig_reel]",
        "[ig_post]",
        "[ig_story]",
        "[share]",
        "[sticker]",
        "[like_heart]",
        "[story mention]",
        "[reel]",
        "[animated_image]",
        "[gif]",
    }
)
