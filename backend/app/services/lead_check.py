"""Lead check: is this person really a lead? HAIP reads first, then counts (owner, 21-22 Dec 2026).

The team uses its own phones and WhatsApp, so a new number there is as often a supplier, a friend or a colleague as a guest,
and a missed call says nothing at all. With the workspace's check on (contact_kind, ``brand_config.ai_guest_check``) a new
number from a call or a WhatsApp chat is HELD instead of becoming a lead at once: ``guests.lead_hold`` says why,
``guests.lead_held_at`` since when, and ``lead_identified_at`` stays empty. That one empty date keeps the person out of every
lead list, count, report, alert and the rotation, because they all read it. Nothing waits for a person: ``settle`` runs after
each call, each read and each message, and lets the person through the moment something shows they are a guest.

  lead_hold  reading   somebody talked or wrote; HAIP has not read it yet
             unclear   read, or nothing to read (no recording, only "hi"): counted once they show what they want
             missed    only calls nobody answered: never a lead until the guest or the team picks up

What makes a lead (``decide``, the ONE rule):
  a person said so (contact type guest / travel agent), a live booking, a quote, trip details on the enquiry
  they came another way: a form, an ad, the website, Instagram with a number, a portal, added by the team
  a call somebody answered     staff phones: once the AI read says guest / travel agent (call_analysis contact_kind)
                               office line: as soon as somebody talks
  a WhatsApp chat              personal numbers: once the AI read says so (lead summary contact_kind)
                               official number: the first message that says more than a greeting
Each place is the client's choice (``PLACES``, Settings > Lead rules). Vendors, colleagues and friends are not held: the AI
guest check gives them their contact type, which takes them off the leads.

A lead is dated when they talked, not when HAIP read it. One person counts once whatever the channel, because the date is on
the person (identity_service joins channels by phone number). Personal workspaces (Yaad) are never checked. Callers commit.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import structlog
from sqlalchemy import func
from sqlalchemy.orm import Session, load_only

from app.models.call import Call
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource

log = structlog.get_logger()

READING, UNCLEAR, MISSED = "reading", "unclear", "missed"
LEAD, NOT_GUEST = "lead", "not_guest"
HOLDS = (READING, UNCLEAR, MISSED)

# place -> (default, the values the client can choose)
PLACES = {
    "staff_phones": ("read", ("read", "talk")),
    "office_line": ("talk", ("talk", "read")),
    "personal_whatsapp": ("read", ("read", "at_once")),
    "official_whatsapp": ("asks", ("asks", "at_once")),
}
# The signal sources that only say "this number called or wrote", or "we sent it a campaign" (identity_resolution). Any
# other source is a lead at once.
HOLD_SOURCES = {"ivr_call", "mobile_app", "whatsapp", "whatsapp_personal", "campaign"}
# Enquiry sources that are only a call or a direct WhatsApp chat; every other source says how a guest found the business.
_BARE_SOURCES = {
    InquirySource.PHONE,
    InquirySource.INBOUND_CALL,
    InquirySource.OUTBOUND_CALL,
    InquirySource.ORGANIC_CALL,
    InquirySource.WA_DIRECT,
}
_GUEST_KINDS = ("guest", "travel_agent")
READ_WINDOW = timedelta(hours=24)  # an answered call with no read after this long has nothing to read (no recording)

_GREETING = re.compile(
    r"^(hi+|hey+|hello+|helo|hlo+|hai|yo|namaste|namaskar|namaskara|vanakkam|salaam|good (morning|afternoon|evening|day)"
    r"|sir|madam|mam|maam|team|there|dear|\s|[^\w\s])+$",
    re.IGNORECASE,
)


@dataclass
class Decision:
    state: str
    why: str  # short code: the screen words it
    at: datetime | None = None
    via: str | None = None
    ref: str | None = None  # the call the decision rests on


def _aware(dt: datetime | None) -> datetime | None:
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=UTC)


def config(db: Session, tenant_id: str) -> dict:
    from app.models.tenant import Tenant
    from app.services import contact_kind

    return contact_kind.settings_of(db.query(Tenant).filter(Tenant.id == tenant_id).first())


def is_on(db: Session, tenant_id: str) -> bool:
    from app.services.personal_calls import is_personal

    return config(db, tenant_id)["enabled"] and not is_personal(db, tenant_id)


def asks(text: str | None) -> bool:
    """Does this message say more than a greeting, "ok", a sticker or an advert?"""
    from app.services import contact_noise

    t = (text or "").strip()
    return bool(t) and not t.startswith("[") and contact_noise.reason(t) is None and not _GREETING.match(t)


# ── the rule ─────────────────────────────────────────────────────────────────────────────────────────────────────


def decide(db: Session, tenant_id: str, guest_ids: list[str], *, now: datetime | None = None) -> dict[str, Decision]:
    """{guest_id: Decision} from everything HAIP knows about each person. Reads only; one query per kind of evidence."""
    from app.models.guest_identity import GuestIdentity, IdentityType
    from app.models.inquiry_360 import InquiryQuote
    from app.models.lead_attribution import LeadAttribution
    from app.models.property import Stay
    from app.services import contact_types
    from app.services.call_lead_check import answered
    from app.services.lead_paid import ad_attribution_sql

    ids = list(dict.fromkeys(guest_ids))
    if not ids:
        return {}
    now = now or datetime.now(UTC)
    places = config(db, tenant_id)["places"]
    out: dict[str, Decision] = {}
    leads: dict[str, list[Decision]] = defaultdict(list)

    guests = {g.id: g for g in db.query(Guest).filter(Guest.tenant_id == tenant_id, Guest.id.in_(ids)).all()}
    for gid, g in guests.items():
        if g.contact_type in contact_types.NOT_SALES:
            out[gid] = Decision(NOT_GUEST, g.contact_type)
        elif g.contact_type:
            leads[gid].append(Decision(LEAD, "team"))
    ids = [i for i in ids if i in guests and i not in out]

    # -- they came another way, or did what only a guest does
    for (gid,) in (
        db.query(Stay.guest_id)
        .filter(Stay.tenant_id == tenant_id, Stay.guest_id.in_(ids), Stay.status != "cancelled")
        .distinct()
    ):
        leads[gid].append(Decision(LEAD, "booked"))
    phone_types = (IdentityType.PHONE, IdentityType.WHATSAPP_NUMBER)
    for gid, source in db.query(GuestIdentity.guest_id, GuestIdentity.source).filter(
        GuestIdentity.tenant_id == tenant_id,
        GuestIdentity.guest_id.in_(ids),
        GuestIdentity.identity_type.in_(phone_types),
    ):
        if source not in HOLD_SOURCES:
            leads[gid].append(Decision(LEAD, "other_way"))
    for (gid,) in (
        db.query(LeadAttribution.guest_id)
        .filter(LeadAttribution.tenant_id == tenant_id, LeadAttribution.guest_id.in_(ids), ad_attribution_sql())
        .distinct()
    ):
        leads[gid].append(Decision(LEAD, "ad"))

    kinds: dict[str, set[str]] = defaultdict(set)  # what the chat reads said
    inquiry_guest: dict[str, str] = {}
    for i in db.query(
        Inquiry.id,
        Inquiry.guest_id,
        Inquiry.source,
        Inquiry.check_in,
        Inquiry.adults,
        Inquiry.quoted_amount,
        Inquiry.ai_analysis,
    ).filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id.in_(ids)):
        inquiry_guest[i.id] = i.guest_id
        if i.source is not None and i.source not in _BARE_SOURCES:
            leads[i.guest_id].append(Decision(LEAD, "other_way"))
        if i.check_in or i.adults or i.quoted_amount:
            leads[i.guest_id].append(Decision(LEAD, "trip_details"))
        verdict = (i.ai_analysis or {}).get("contact_kind") if isinstance(i.ai_analysis, dict) else None
        if isinstance(verdict, dict) and verdict.get("kind"):
            kinds[i.guest_id].add(verdict["kind"])
    if inquiry_guest:
        for (iid,) in (
            db.query(InquiryQuote.inquiry_id)
            .filter(InquiryQuote.tenant_id == tenant_id, InquiryQuote.inquiry_id.in_(list(inquiry_guest)))
            .distinct()
        ):
            leads[inquiry_guest[iid]].append(Decision(LEAD, "quoted"))

    # -- calls
    waiting: dict[str, set[str]] = defaultdict(set)
    calls = (
        db.query(
            Call.id,
            Call.guest_id,
            Call.ivr_provider,
            Call.created_at,
            Call.direction,
            Call.duration_seconds,
            Call.human_disposition,
            Call.ivr_dial_status,
            Call.ai_disposition,
            Call.ai_insights,
        )
        .filter(Call.tenant_id == tenant_id, Call.guest_id.in_(ids))
        .order_by(Call.created_at.asc())
    )
    for c in calls:
        if not answered(c):
            waiting[c.guest_id].add(MISSED)
            continue
        if c.ivr_provider in ("manual", "upload"):  # the team logged or uploaded this call on a lead
            leads[c.guest_id].append(Decision(LEAD, "team", _aware(c.created_at), "call", c.id))
            continue
        place = "staff_phones" if c.ivr_provider == "mobile_app" else "office_line"
        verdict = c.ai_insights.get("contact_kind") if isinstance(c.ai_insights, dict) else None
        kind = verdict.get("kind") if isinstance(verdict, dict) else None
        if places[place] == "talk" and kind in (None, "unclear", *_GUEST_KINDS):
            leads[c.guest_id].append(Decision(LEAD, "talked", _aware(c.created_at), "call", c.id))
        elif kind in _GUEST_KINDS:
            leads[c.guest_id].append(Decision(LEAD, "asked", _aware(c.created_at), "call", c.id))
        elif kind is None and _aware(c.created_at) >= now - READ_WINDOW:
            waiting[c.guest_id].add(READING)
        else:
            waiting[c.guest_id].add(UNCLEAR)

    # -- WhatsApp: what the person wrote. History, late backlog and evidence imports never make a lead.
    newest: dict[str, datetime] = {}
    rows = (
        db.query(Conversation.guest_id, Message.body, Message.created_at, Message.channel_metadata)
        .join(Message, Message.conversation_id == Conversation.id)
        .filter(
            Conversation.tenant_id == tenant_id,
            Message.tenant_id == tenant_id,
            Conversation.guest_id.in_(ids),
            Conversation.channel == ChannelType.WHATSAPP,
            Message.direction == MessageDirection.INBOUND,
        )
        .order_by(Message.created_at.asc())
    )
    for gid, body, at, meta in rows:
        meta = meta if isinstance(meta, dict) else {}
        source = meta.get("source")
        if source == "chat_export" or meta.get("history") or meta.get("late") or meta.get("chat_type") == "group":
            continue
        at = _aware(at)
        if source == "personal_bridge":
            newest[gid] = at
            if places["personal_whatsapp"] == "at_once":
                leads[gid].append(Decision(LEAD, "wrote", at, "whatsapp"))
        elif places["official_whatsapp"] == "at_once" or asks(body):
            leads[gid].append(Decision(LEAD, "wrote", at, "whatsapp"))
        else:
            waiting[gid].add(UNCLEAR)
    for gid, at in newest.items():
        if kinds[gid] & set(_GUEST_KINDS):
            leads[gid].append(Decision(LEAD, "asked", at, "whatsapp"))
        else:
            waiting[gid].add(UNCLEAR if kinds[gid] or at < now - READ_WINDOW else READING)

    for gid in ids:
        found = leads.get(gid)
        if found:
            dated = sorted((d for d in found if d.at), key=lambda d: d.at)
            out[gid] = dated[0] if dated else found[0]
        else:
            state = next((s for s in HOLDS if s in waiting.get(gid, ())), UNCLEAR)
            out[gid] = Decision(state, state)
    return out


# ── acting on it ─────────────────────────────────────────────────────────────────────────────────────────────────


def hold(guest: Guest, when: datetime | None, state: str = READING) -> None:
    """identity_resolution, for a number that arrived by a bare call or chat while the check is on."""
    guest.lead_hold = state
    guest.lead_held_at = guest.lead_held_at or when or datetime.now(UTC)


def release(guest: Guest, at: datetime | None = None, via: str | None = None) -> None:
    """The held person is a lead. Dated at what showed it, never before HAIP first had the number."""
    from app.services.phone_identity import normalize

    if guest.lead_identified_at is None and normalize(guest.phone or ""):
        guest.lead_identified_at = _aware(at) or datetime.now(UTC)
        guest.lead_identified_via = guest.lead_identified_via or via or guest.first_touch_channel
    guest.lead_hold = None
    guest.lead_held_at = None


def settle(db: Session, tenant_id: str, guest_id: str | None, *, demote: bool = False) -> str | None:
    """Decide again for one person and act on it; returns the state, or None when there is nothing to check. ``demote``: a
    call that counted at ingest turned out to be voicemail / no answer (the AI heard it), so a lead made only by that call
    goes back on hold. The caller commits."""
    if not guest_id:
        return None
    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
    if guest is None or guest.is_deleted:
        return None
    demotable = demote and guest.lead_identified_at is not None and guest.lead_identified_via == "call"
    if guest.lead_hold is None and not demotable:
        return None
    if not is_on(db, tenant_id):
        if guest.lead_hold:
            release(guest, guest.lead_held_at)
        return LEAD
    db.flush()  # sessions do not autoflush: the call / message just written must be seen
    d = decide(db, tenant_id, [guest_id]).get(guest_id)
    if d is None or d.state == NOT_GUEST:
        return d.state if d else None
    if d.state == LEAD:
        if guest.lead_hold:
            release(guest, d.at, d.via)
            log.info("lead_check_counted", tenant_id=tenant_id, guest_id=guest_id, why=d.why)
    elif guest.lead_hold:
        guest.lead_hold = d.state
    elif d.state == MISSED:
        _take_back(guest, MISSED)
        log.info("lead_check_taken_back", tenant_id=tenant_id, guest_id=guest_id)
    return d.state


def settle_quietly(db: Session, tenant_id: str, guest_id: str | None, **kw) -> str | None:
    """settle() in a savepoint: a failure never loses the call, message or read that triggered it (the next one retries)."""
    try:
        with db.begin_nested():
            state = settle(db, tenant_id, guest_id, **kw)
            db.flush()
            return state
    except Exception as exc:  # noqa: BLE001
        log.error("lead_check_failed", tenant_id=tenant_id, guest_id=guest_id, error=str(exc)[:200])
        return None


def _take_back(guest: Guest, state: str) -> None:
    guest.lead_hold, guest.lead_held_at = state, guest.lead_identified_at
    guest.lead_identified_at = None


def release_all(db: Session, tenant_id: str) -> int:
    """The check was switched off: everybody still held counts again, from the day their number arrived."""
    held = db.query(Guest).filter(Guest.tenant_id == tenant_id, Guest.lead_hold.isnot(None)).all()
    for g in held:
        release(g, g.lead_held_at)
    return len(held)


# ── the leads counted before the check was on ────────────────────────────────────────────────────────────────────


def recheck(db: Session, tenant_id: str, since: datetime, *, apply: bool) -> dict:
    """Run the check over people already counted since ``since``. {checked, stay, kept, missed, unclear}. Without ``apply``
    nothing changes. Taken-back people keep their old date in ``lead_held_at``, so switching the check off puts them back.

    Cleaning up never guesses: somebody HAIP cannot judge stays a lead (``_cannot_judge``; ``kept`` counts them)."""
    rows = (
        db.query(Guest)
        .filter(
            Guest.tenant_id == tenant_id,
            Guest.is_deleted.is_(False),
            Guest.lead_identified_at >= since,
            Guest.lead_hold.is_(None),
        )
        .all()
    )
    decisions = decide(db, tenant_id, [g.id for g in rows])
    keep = _cannot_judge(db, tenant_id, [g for g, d in decisions.items() if d.state in (UNCLEAR, MISSED)], decisions)
    out = {"checked": 0, "stay": 0, "kept": 0, "missed": 0, "unclear": 0}
    for g in rows:
        state = decisions[g.id].state
        if state == NOT_GUEST:
            continue
        out["checked"] += 1
        if state in (LEAD, READING) or g.id in keep:
            out["stay"] += 1
            out["kept"] += g.id in keep
            continue
        out[state] += 1
        if apply:
            _take_back(g, state)
    return out


def _cannot_judge(db: Session, tenant_id: str, guest_ids: list[str], decisions: dict[str, Decision]) -> set[str]:
    """Of the people the check would remove, those it has no right to: the team already moved their enquiry forward; an
    answered call the AI read before it was asked who the caller is; or (not clear only) something real written on a personal
    WhatsApp that HAIP never read."""
    from app.models.pipeline_stage import PipelineStage

    if not guest_ids:
        return set()
    keep: set[str] = set()
    read: set[str] = set()
    for n in range(0, len(guest_ids), 900):
        part = guest_ids[n : n + 900]
        keep |= {
            gid
            for (gid,) in db.query(Inquiry.guest_id)
            .join(PipelineStage, PipelineStage.id == Inquiry.stage_id)
            .filter(
                Inquiry.tenant_id == tenant_id,
                Inquiry.guest_id.in_(part),
                PipelineStage.category == "valid",
                PipelineStage.is_valid_lead_entry.isnot(True),
            )
        }
        unclear = [g for g in part if decisions[g].state == UNCLEAR]
        for gid, ins in db.query(Call.guest_id, Call.ai_insights).filter(
            Call.tenant_id == tenant_id, Call.guest_id.in_(unclear), Call.ai_score_status == "done"
        ):
            if not (isinstance(ins, dict) and ins.get("contact_kind")):
                keep.add(gid)
        for gid, analysis in db.query(Inquiry.guest_id, Inquiry.ai_analysis).filter(
            Inquiry.tenant_id == tenant_id, Inquiry.guest_id.in_(unclear)
        ):
            if isinstance(analysis, dict) and analysis.get("contact_kind"):
                read.add(gid)
        for gid, body in (
            db.query(Conversation.guest_id, Message.body)
            .join(Message, Message.conversation_id == Conversation.id)
            .filter(
                Conversation.tenant_id == tenant_id,
                Message.tenant_id == tenant_id,
                Conversation.guest_id.in_(unclear),
                Conversation.source == "personal_bridge",
                Message.direction == MessageDirection.INBOUND,
            )
        ):
            if gid not in read and asks(body):
                keep.add(gid)
    return keep


# ── the Lead check screen (Reports > Lead check) ─────────────────────────────────────────────────────────────────

PAGE = 50
_PRIVATE = ("personal", "colleague", "other")  # their words are never shown, only that it was private
CALL_PLACES = ("staff_phones", "office_line")


def _places(db: Session, tenant_id: str, ids: list[str]) -> dict[str, dict[str, datetime]]:
    """{guest_id: {place: first time}}: the channels each person used."""
    out: dict[str, dict[str, datetime]] = defaultdict(dict)

    def saw(gid, place, at):
        at = _aware(at)
        if place not in out[gid] or (at and at < out[gid][place]):
            out[gid][place] = at

    for n in range(0, len(ids), 900):
        part = ids[n : n + 900]
        for gid, provider, at in (
            db.query(Call.guest_id, Call.ivr_provider, func.min(Call.created_at))
            .filter(Call.tenant_id == tenant_id, Call.guest_id.in_(part))
            .group_by(Call.guest_id, Call.ivr_provider)
        ):
            saw(gid, "staff_phones" if provider == "mobile_app" else "office_line", at)
        for gid, channel, source, at in (
            db.query(
                Conversation.guest_id, Conversation.channel, Conversation.source, func.min(Conversation.created_at)
            )
            .filter(Conversation.tenant_id == tenant_id, Conversation.guest_id.in_(part))
            .group_by(Conversation.guest_id, Conversation.channel, Conversation.source)
        ):
            if channel == ChannelType.WHATSAPP:
                saw(gid, "personal_whatsapp" if source == "personal_bridge" else "official_whatsapp", at)
            elif channel == ChannelType.INSTAGRAM:
                saw(gid, "instagram", at)
            elif channel == ChannelType.FACEBOOK:
                saw(gid, "lead_form", at)
            elif channel == ChannelType.EMAIL:
                saw(gid, "email", at)
        for gid, at in (
            db.query(Inquiry.guest_id, func.min(Inquiry.created_at))
            .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id.in_(part), Inquiry.source == InquirySource.WEBSITE)
            .group_by(Inquiry.guest_id)
        ):
            saw(gid, "website", at)
    return out


def overview(
    db: Session, tenant_id: str, start: datetime, end: datetime, *, show: str | None = None, page: int = 0
) -> dict:
    """Everybody who got in touch in the period, each once, and what HAIP decided: leads + not guests + missed + not clear =
    people. ``contacts`` counts a person once per channel, so contacts - people = how many were joined. ``show`` = lead |
    not_guest | missed | unclear narrows the list. Reads only."""
    from app.services import ai_features, contact_types, lead_metrics

    now = datetime.now(UTC)
    group: dict[str, str] = {}
    when: dict[str, datetime] = {}
    for gid, at, _ in lead_metrics.new_lead_cards(db, tenant_id, start, end):
        group[gid], when[gid] = LEAD, _aware(at)
    alive = [Guest.tenant_id == tenant_id, Guest.is_deleted.is_(False), Guest.is_sample.is_(False), Guest.phone != ""]
    for gid, state, at in db.query(Guest.id, Guest.lead_hold, Guest.lead_held_at).filter(
        *alive,
        Guest.lead_hold.isnot(None),
        Guest.lead_held_at >= start,
        Guest.lead_held_at <= end,
        contact_types.is_sales_sql(Guest.contact_type),
    ):
        group[gid], when[gid] = MISSED if state == MISSED else UNCLEAR, _aware(at)
    types: dict[str, str] = {}
    met = func.coalesce(Guest.lead_held_at, Guest.lead_identified_at, Guest.created_at)
    for gid, kind, at in db.query(Guest.id, Guest.contact_type, met).filter(
        *alive, Guest.contact_type.in_(contact_types.NOT_SALES), met >= start, met <= end
    ):
        group[gid], types[gid] = NOT_GUEST, kind
        when[gid] = _aware(at) if isinstance(at, datetime) else start
    places = _places(db, tenant_id, list(group))
    for gid in [g for g, s in group.items() if s != LEAD and not places.get(g)]:
        del group[gid]  # a campaign recipient who never called or wrote

    counts = {s: sum(1 for v in group.values() if v == s) for s in (LEAD, NOT_GUEST, MISSED, UNCLEAR)}
    contacts = sum(max(1, len(places.get(g, {}))) for g in group)
    listed = sorted((g for g, s in group.items() if show in (None, s)), key=lambda g: when[g], reverse=True)
    page_ids = listed[page * PAGE : (page + 1) * PAGE]
    joined = max(
        (g for g, s in group.items() if s == LEAD and len(places.get(g, {})) > 1),
        key=lambda g: (len(places[g]), when[g]),
        default=None,
    )
    names = dict(db.query(Guest.id, Guest.name).filter(Guest.id.in_([*page_ids, joined or "-"])))
    from app.services.guest_names import real_name

    config_ = config(db, tenant_id)
    return {
        "enabled": is_on(db, tenant_id),
        "places": config_["places"],
        "reads_calls": all(ai_features.enabled(db, tenant_id, f) for f in ("call_transcription", "call_analysis")),
        "contacts": contacts,
        "people": len(group),
        "joined": contacts - len(group),
        "leads": counts[LEAD],
        "not_guests": counts[NOT_GUEST],
        "missed": counts[MISSED],
        "unclear": counts[UNCLEAR],
        "total": len(listed),
        "page": page,
        "rows": _rows(db, tenant_id, page_ids, group, types, names, when, now),
        "example": {
            "name": real_name(names.get(joined)),
            "steps": [
                {"place": p, "at": at.isoformat() if at else None}
                for p, at in sorted(places[joined].items(), key=lambda kv: kv[1] or start)
            ],
        }
        if joined
        else None,
    }


def _rows(db, tenant_id, ids, group, types, names, when, now) -> list[dict]:
    """One line per person: where they reached us last, what HAIP read, what it decided."""
    from app.services.call_lead_check import answered
    from app.services.guest_names import real_name

    if not ids:
        return []
    decided = decide(db, tenant_id, ids, now=now)
    last_call, last_text, card, verdict = {}, {}, {}, {}
    for c in (
        db.query(Call)
        .options(
            load_only(
                Call.id,
                Call.guest_id,
                Call.agent_id,
                Call.ivr_provider,
                Call.created_at,
                Call.direction,
                Call.duration_seconds,
                Call.human_disposition,
                Call.ivr_dial_status,
                Call.ai_disposition,
                Call.ai_insights,
            )
        )
        .filter(Call.tenant_id == tenant_id, Call.guest_id.in_(ids))
        .order_by(Call.created_at.asc())
    ):
        last_call[c.guest_id] = c
        k = c.ai_insights.get("contact_kind") if isinstance(c.ai_insights, dict) else None
        if isinstance(k, dict) and k.get("kind") not in (None, "unclear"):
            verdict[c.guest_id] = k
    for gid, body, at, channel, source in (
        db.query(Conversation.guest_id, Message.body, Message.created_at, Conversation.channel, Conversation.source)
        .join(Message, Message.conversation_id == Conversation.id)
        .filter(
            Conversation.tenant_id == tenant_id,
            Message.tenant_id == tenant_id,
            Conversation.guest_id.in_(ids),
            Message.direction == MessageDirection.INBOUND,
            Message.body.isnot(None),
        )
        .order_by(Message.created_at.asc())
    ):
        place = {ChannelType.INSTAGRAM: "instagram", ChannelType.EMAIL: "email"}.get(channel)
        if channel == ChannelType.WHATSAPP:
            place = "personal_whatsapp" if source == "personal_bridge" else "official_whatsapp"
        # the first message that asks something says why they count; else the latest one
        keep = last_text.get(gid)
        if keep is None or not asks(keep[0]):
            last_text[gid] = ((body or "").strip(), _aware(at), place)
    for i in (
        db.query(Inquiry.id, Inquiry.guest_id, Inquiry.ai_analysis)
        .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id.in_(ids), Inquiry.folded_into_id.is_(None))
        .order_by(Inquiry.created_at.asc())
    ):
        card[i.guest_id] = i.id
        k = i.ai_analysis.get("contact_kind") if isinstance(i.ai_analysis, dict) else None
        if isinstance(k, dict) and k.get("kind") not in (None, "unclear"):
            verdict.setdefault(i.guest_id, k)

    from app.models.user import User

    agents = dict(
        db.query(User.id, User.name).filter(
            User.tenant_id == tenant_id, User.id.in_({c.agent_id for c in last_call.values() if c.agent_id})
        )
    )
    out = []
    for gid in ids:
        state, call, text, k = group[gid], last_call.get(gid), last_text.get(gid), verdict.get(gid) or {}
        d = decided.get(gid)
        by_call = call is not None and (text is None or _aware(call.created_at) >= text[1])
        private = state == NOT_GUEST and k.get("kind", types.get(gid)) in _PRIVATE
        quote = None if private or state == MISSED else (k.get("quote") or (text[0] if text and not by_call else None))
        out.append(
            {
                "guest_id": gid,
                "inquiry_id": card.get(gid),
                "name": real_name(names.get(gid)),
                "state": state,
                "why": d.why if d and d.state == state else state,
                "kind": k.get("kind") if state == NOT_GUEST else None,
                "contact_type": types.get(gid),
                "place": (
                    ("staff_phones" if call.ivr_provider == "mobile_app" else "office_line")
                    if by_call
                    else (text[2] if text else None)
                ),
                "at": (call.created_at if by_call else text[1] if text else when[gid]).isoformat(),
                "agent": agents.get(call.agent_id) if by_call else None,
                "seconds": call.duration_seconds if by_call and answered(call) else None,
                "quote": quote[:160] if quote else None,
                "reason": None if private else k.get("reason"),
                "private": private,
                "reading": bool(d and d.state == READING),
            }
        )
    return out
