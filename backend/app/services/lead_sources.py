"""Lead sources (owner, 22 Dec 2026, canvas board "Your lead sources"): the CLIENT's own list of where leads come from.

``brand_config.reports.lead_source.sources`` = an ordered list of {key, name, rules}. A lead goes to the FIRST source one of
whose rules fits, so nobody is counted twice; a lead that fits none is "Not sorted" and always shown. Changing the list
changes every report, past days too (nothing is stored per lead).

A rule is one of RULES, or ``tag:<word>`` = the website link was tagged ``utm_source=<word>`` (so a client can add any
channel of their own). ``ad_lines`` (ad_opening_lines) live in the same section.
"""

from __future__ import annotations

import re

from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

SECTION, KEY = "reports", "lead_source"
OTHER = "_other"
OTHER_NAME = "Not sorted"
MAX_SOURCES, MAX_RULES, MAX_NAME, MAX_TAG = 20, 6, 40, 40

# rule -> (what the editor says, the short words under a source's name)
RULES = {
    "ad": (
        "An Instagram or Facebook ad was clicked, or they sent one of your ad messages",
        "Instagram and Facebook ads",
    ),
    "lead_form": ("A lead form was filled on Instagram or Facebook", "Instagram or Facebook form"),
    "google_click": ("The website link carried a Google ad click", "Came from a Google ad"),
    "google_cpc": ("The link tag says google and cpc", "Came from a Google ad"),
    "call": ("The first contact was a phone call", "Office line and staff phones"),
    "social": ("An Instagram or Facebook message, comment or story reply", "Instagram or Facebook, no ad"),
    "whatsapp": ("Wrote to your WhatsApp number", "Wrote to our number"),
    "website": ("A form or chat on your website", "Website form or chat"),
    "google_search": ("Found you on Google", "Google"),
    "email": ("Sent an email", "Email"),
    "airbnb": ("Came from Airbnb", "Airbnb"),
    "booking_com": ("Came from Booking.com", "Booking.com"),
    "other_portal": ("Came from another booking site", "Other booking sites"),
    "travel_agent": ("A travel agent sent them", "Travel agents"),
    "referral": ("Recommended by a past guest or a friend", "Past guests and friends"),
    "walk_in": ("Walked in", "Walk-in"),
}
# inquiries.source values that satisfy a rule
_BY_SOURCE = {
    "call": {"inbound_call", "outbound_call", "organic_call", "phone"},
    "social": {"meta_ig", "meta_fb"},
    "whatsapp": {"wa_direct", "click_to_wa"},
    "website": {"website", "web_chat"},
    "google_search": {"google"},
    "email": {"email"},
    "airbnb": {"ota_airbnb"},
    "booking_com": {"ota_booking"},
    "other_portal": {"ota_vrbo", "ota_mmt", "ota_goibibo", "channel_manager"},
    "travel_agent": {"travel_agent"},
    "referral": {"referral"},
    "walk_in": {"walk_in"},
}

DEFAULT_SOURCES = [
    {"key": "campaign", "name": "Campaign", "rules": ["ad"]},
    {"key": "meta_lead_form", "name": "Meta lead form", "rules": ["lead_form"]},
    {"key": "google_ads", "name": "Google Ads", "rules": ["google_click", "google_cpc"]},
    {"key": "calls", "name": "Calls", "rules": ["call"]},
    {"key": "social_media", "name": "Social media", "rules": ["social"]},
    {"key": "whatsapp", "name": "WhatsApp", "rules": ["whatsapp"]},
    {"key": "website", "name": "Website", "rules": ["website"]},
]


def _raw(tenant) -> dict:
    return dict((((getattr(tenant, "brand_config", None) or {}).get(SECTION) or {}).get(KEY)) or {})


def valid_rule(rule: str) -> bool:
    return rule in RULES or (rule.startswith("tag:") and 0 < len(rule[4:].strip()) <= MAX_TAG)


def _slug(name: str, taken: set) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:30] or "source"
    key, n = base, 2
    while key in taken or key == OTHER:
        key, n = f"{base}_{n}", n + 1
    return key


def clean(sources) -> list[dict]:
    """The list as stored: names trimmed, keys unique (kept when given), unknown rules dropped, empty entries gone."""
    out, taken = [], set()
    for s in sources or []:
        name = str(s.get("name") or "").strip()[:MAX_NAME]
        rules = []
        for r in s.get("rules") or []:
            r = str(r).strip()
            if r.startswith("tag:"):
                r = "tag:" + r[4:].strip().lower()
            if valid_rule(r) and r not in rules:
                rules.append(r)
        if not name or not rules:
            continue
        key = str(s.get("key") or "")
        if not key or key in taken or key == OTHER:
            key = _slug(name, taken)
        taken.add(key)
        out.append({"key": key, "name": name, "rules": rules[:MAX_RULES]})
    return out[:MAX_SOURCES]


def settings_of(tenant) -> dict:
    from app.services import ad_opening_lines

    raw = _raw(tenant)
    return {
        "sources": clean(raw.get("sources")) or [dict(s) for s in DEFAULT_SOURCES],
        "ad_lines": ad_opening_lines.clean_lines(raw.get("ad_lines")),
    }


def check(body: dict) -> str | None:
    """A problem in plain words, else None."""
    sources = body.get("sources")
    if sources is not None:
        if not sources:
            return "Keep at least one source."
        if len(sources) > MAX_SOURCES:
            return f"At most {MAX_SOURCES} sources."
        names = set()
        for s in sources:
            name = str(s.get("name") or "").strip()
            if not name:
                return "Every source needs a name."
            if len(name) > MAX_NAME:
                return f"A name can be at most {MAX_NAME} letters."
            if name.lower() in names or name.lower() == OTHER_NAME.lower():
                return f"Two sources can't both be called {name}."
            names.add(name.lower())
            rules = s.get("rules") or []
            if not rules:
                return f"Say when a lead belongs to {name}."
            if len(rules) > MAX_RULES:
                return f"At most {MAX_RULES} rules for {name}."
            bad = next((r for r in rules if not valid_rule(str(r).strip())), None)
            if bad is not None:
                return f"{name} has a rule HAIP does not know."
    from app.services import ad_opening_lines as aol

    lines = body.get("ad_lines")
    if lines is not None:
        if len(lines) > aol.MAX_LINES:
            return f"At most {aol.MAX_LINES} opening lines."
        for line in lines:
            if len(aol.norm(line)) < aol.MIN_CHARS:
                return f"An opening line needs at least {aol.MIN_CHARS} letters: {line!r} is too short to tell apart."
    return None


def put_settings(db: Session, tenant, user, body: dict) -> dict:
    from app.core.audit import append_audit
    from app.services import ad_opening_lines

    before = settings_of(tenant)
    raw = _raw(tenant)
    if body.get("sources") is not None:
        raw["sources"] = clean(body["sources"])
    if body.get("ad_lines") is not None:
        raw["ad_lines"] = ad_opening_lines.clean_lines(body["ad_lines"])
    cfg = dict(tenant.brand_config or {})
    section = dict(cfg.get(SECTION) or {})
    section[KEY] = {k: raw[k] for k in ("sources", "ad_lines") if k in raw}
    cfg[SECTION] = section
    tenant.brand_config = cfg
    flag_modified(tenant, "brand_config")
    after = settings_of(tenant)
    tagged = untagged = 0
    if after["ad_lines"] != before["ad_lines"]:
        untagged = ad_opening_lines.untag(db, tenant.id, after["ad_lines"])
        tagged = ad_opening_lines.tag_past(db, tenant.id, after["ad_lines"])
    append_audit(
        db,
        tenant_id=tenant.id,
        action="reports.lead_source_changed",
        actor_user_id=getattr(user, "id", None),
        target_type="tenant",
        target_id=tenant.id,
        payload={
            "sources": [[s["name"] for s in before["sources"]], [s["name"] for s in after["sources"]]],
            "ad_lines": [len(before["ad_lines"]), len(after["ad_lines"])],
            "chats_tagged": tagged,
            "chats_untagged": untagged,
        },
    )
    return {**after, "chats_tagged": tagged, "chats_untagged": untagged}


def hint(source: dict) -> str:
    words = []
    for r in source["rules"]:
        w = RULES[r][1] if r in RULES else f"Link tagged {r[4:]}"
        if w not in words:
            words.append(w)
    return ", ".join(words)


def facts(db: Session, tenant_id: str, inquiries: list) -> dict[str, dict]:
    """{inquiry_id: what the rules look at}. Three reads for the whole list."""
    from app.models.meta_form_lead import MetaFormLead
    from app.services import lead_paid

    ids = [i.id for i in inquiries]
    paid = lead_paid.classify(db, tenant_id, inquiries)
    forms = set()
    for n in range(0, len(ids), 900):
        forms |= {
            i
            for (i,) in db.query(MetaFormLead.inquiry_id).filter(
                MetaFormLead.tenant_id == tenant_id, MetaFormLead.inquiry_id.in_(ids[n : n + 900])
            )
        }
    out = {}
    for i in inquiries:
        cf = i.custom_fields if isinstance(i.custom_fields, dict) else {}
        utm = cf.get("utm") or {}
        form = i.id in forms or bool(cf.get("lead_form"))
        out[i.id] = {
            "source": str(getattr(i.source, "value", i.source) or ""),
            "ad": paid.get(i.id) == lead_paid.PAID and not form,
            "lead_form": form,
            "google_click": bool((cf.get("google_click") or {}).get("ids")),
            "utm_source": str(utm.get("utm_source") or "").strip().lower(),
            "utm_medium": str(utm.get("utm_medium") or "").strip().lower(),
        }
    return out


def _fits(rule: str, f: dict) -> bool:
    if rule in ("ad", "lead_form", "google_click"):
        return f[rule]
    if rule == "google_cpc":
        return f["utm_source"] == "google" and f["utm_medium"] in ("cpc", "ppc", "paid", "paidsearch")
    if rule.startswith("tag:"):
        return f["utm_source"] == rule[4:]
    return f["source"] in _BY_SOURCE.get(rule, ())


def place(sources: list[dict], fact: dict | None) -> str:
    """The first source this lead fits, else OTHER."""
    if fact is not None:
        for s in sources:
            if any(_fits(r, fact) for r in s["rules"]):
                return s["key"]
    return OTHER
