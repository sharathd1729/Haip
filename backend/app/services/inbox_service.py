"""Inbox helpers shared by the conversation list and its counts.

- guest_channels: every channel a guest has talked to us on (drives the
  channel icons under each guest's avatar in the Inbox).
- needs_reply: open conversations whose latest message is from the guest.
- counts for the Inbox filter chips (Needs reply / Unassigned / Mine),
  computed server-side over the whole inbox rather than only the page of
  conversations the client happens to have loaded.
- folders (Inbox restructure, Dec 2026): every conversation is in exactly ONE state (state_parts): done (resolved),
  other (open, with a person marked partner / vendor / other: contact_types.NOT_SALES), needs_you, ai (the bot is
  handling it) or waiting (open, nothing for us to do). The Needs you / AI handling / Done / Other tabs, their counts
  and each row's badge all read that one expression.

All queries are batched and tenant-scoped; nothing here is per-row.
"""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Iterable

from sqlalchemy import and_, case, exists, false, func, not_, or_
from sqlalchemy.orm import Query, Session

from app.models.call import Call
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection

# Channel keys the frontend knows how to draw an icon for.
_CHANNEL_KEY = {
    ChannelType.INSTAGRAM.value: "instagram",
    ChannelType.WHATSAPP.value: "whatsapp",
    ChannelType.VOICE.value: "call",
    ChannelType.EMAIL.value: "email",
}
# Display order under the avatar -- stable, so icons don't reshuffle.
_ORDER = ("instagram", "whatsapp", "call", "email")

VIEWS = ("needs_reply", "unassigned", "mine")

# Meta closes the window for a human reply on WhatsApp / Instagram at 7 days
# at most, so a guest who has waited longer can't be answered from here.
# Without this cap, Ratha's "Needs reply" showed 345 -- mostly months-old
# DMs. Same cutoff as the Leads "Needs action" view.
NEEDS_REPLY_MAX_AGE = timedelta(days=7)


def _channel_value(ch) -> str:
    return ch.value if hasattr(ch, "value") else str(ch)


def guest_channels(db: Session, tenant_id: str, guest_ids: Iterable[str]) -> dict[str, list[str]]:
    """{guest_id: ["instagram", "call", ...]} across all of the guest's
    conversations plus any phone call on record. Two queries total."""
    ids = list({g for g in guest_ids if g})
    if not ids:
        return {}
    found: dict[str, set[str]] = {g: set() for g in ids}

    for guest_id, channel in (
        db.query(Conversation.guest_id, Conversation.channel)
        .filter(Conversation.tenant_id == tenant_id, Conversation.guest_id.in_(ids))
        .distinct()
        .all()
    ):
        key = _CHANNEL_KEY.get(_channel_value(channel))
        if key:
            found[guest_id].add(key)

    for (guest_id,) in (
        db.query(Call.guest_id)
        .filter(Call.tenant_id == tenant_id, Call.guest_id.in_(ids))
        .distinct()
        .all()
    ):
        found[guest_id].add("call")

    return {g: [k for k in _ORDER if k in keys] for g, keys in found.items()}


def _last_in_out_subquery(db: Session, tenant_id: str):
    """Per conversation: time of the latest inbound and latest outbound
    message. Internal notes and unsent AI drafts don't count as replies --
    only something the guest actually received does (same rule as
    leads_service._batch_response_time). An away message (wa_keyword_replies
    AWAY_KIND) is not an answer either: the guest still waits for the team."""
    from app.services.contact_noise import NO_REPLY_BODIES
    # "ok", "thanks", a shared reel, "Stop updates" (contact_noise): the guest closed the turn, it is not ours again.
    is_in = (Message.direction == MessageDirection.INBOUND) & or_(
        Message.body.is_(None), func.lower(func.trim(Message.body)).notin_(NO_REPLY_BODIES))
    is_real_out = (
        (Message.direction == MessageDirection.OUTBOUND)
        & (Message.is_internal.isnot(True))
        & or_(Message.is_ai_generated.isnot(True), Message.was_approved.is_(True))
        & or_(Message.sender_kind.is_(None), Message.sender_kind != "automation_away")
    )
    # A reply a PERSON sent (not the AI on its own, not a campaign / automation): after a handoff only this answers the guest.
    is_human_out = is_real_out & Message.sent_autonomously.isnot(True) & or_(
        Message.sender_kind.is_(None), Message.sender_kind.notin_(_AUTOMATED_KINDS))
    # The AI sent on its own but said a person should follow up (concierge_draft's ai_needs_human_reason).
    is_flagged = ((Message.direction == MessageDirection.OUTBOUND) & Message.sent_autonomously.is_(True)
                  & Message.ai_needs_human_reason.isnot(None))
    return (
        db.query(
            Message.conversation_id.label("conv_id"),
            func.max(case((is_in, Message.created_at))).label("last_in"),
            func.max(case((is_real_out, Message.created_at))).label("last_out"),
            func.max(case((is_human_out, Message.created_at))).label("last_human_out"),
            func.max(case((is_flagged, Message.created_at))).label("last_flagged"),
        )
        .filter(Message.tenant_id == tenant_id)
        .group_by(Message.conversation_id)
        .subquery()
    )


def apply_view(db: Session, q: Query, tenant_id: str, view: str, user_id: str) -> Query:
    """Narrow a Conversation query to one Inbox filter chip."""
    if view == "unassigned":
        return q.filter(Conversation.assigned_to.is_(None), Conversation.is_open.is_(True))
    if view == "mine":
        return q.filter(Conversation.assigned_to == user_id)
    if view == "needs_reply":
        sq = _last_in_out_subquery(db, tenant_id)
        return (
            q.join(sq, sq.c.conv_id == Conversation.id)
            .filter(
                Conversation.is_open.is_(True),
                ~_business_contact(tenant_id),
                sq.c.last_in.isnot(None),
                sq.c.last_in >= datetime.now(timezone.utc) - NEEDS_REPLY_MAX_AGE,
                or_(sq.c.last_out.is_(None), sq.c.last_in > sq.c.last_out),
            )
        )
    return q


# Outbound that no person sent: a campaign, an automation, a playbook, the AI on its own.
_AUTOMATED_KINDS = ("campaign", "playbook", "system", "automation", "automation_away", "ai_auto", "ai_holding", "bridge_history")


def _business_contact(tenant_id: str):
    """The conversation's person is marked as another business (lead type vendor): never waiting on our reply."""
    from app.models.inquiry import Inquiry
    return exists().where(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == Conversation.guest_id, Inquiry.lead_type == "vendor")


def _is_comment():
    """An Instagram comment on a post or reel (process_instagram_comment stores it as ``comment_<id>``), not a DM."""
    return func.coalesce(Message.channel_message_id, "").like("comment\\_%", escape="\\")


def has_conversation(tenant_id: str):
    """Someone actually talked: the guest wrote a message (a DM, not a comment), a person on the team sent something, or a
    note was left (a lead form, a call wrap-up). A thread holding only our campaign
    (or a failed campaign send) is outreach, not a conversation: 657 of them flooded Rathaa's Inbox in 48 h (Dec 2026).
    A comment alone is not one either (owner, 14 Dec 2026): the comment automations answer it, and the chat joins the Inbox
    once the person sends a DM."""
    human_out = ((Message.direction == MessageDirection.OUTBOUND) & Message.is_internal.isnot(True)
                 & Message.sent_autonomously.isnot(True)
                 & or_(Message.is_ai_generated.isnot(True), Message.was_approved.is_(True))
                 & or_(Message.sender_kind.is_(None), Message.sender_kind.notin_(_AUTOMATED_KINDS)))
    return exists().where(Message.tenant_id == tenant_id, Message.conversation_id == Conversation.id,
                          or_((Message.direction == MessageDirection.INBOUND) & ~_is_comment(), Message.is_internal.is_(True),
                              human_out))


def not_outreach_only(tenant_id: str):
    """Keep every thread except one holding ONLY automated sends and / or Instagram comments. A thread with no messages yet
    (a call, a chat a person just opened) stays."""
    any_msg = exists().where(Message.tenant_id == tenant_id, Message.conversation_id == Conversation.id)
    return or_(~any_msg, has_conversation(tenant_id))


def inbox_base_query(db: Session, tenant_id: str) -> Query:
    """Same visibility as the default Inbox list: no personal-bridge threads
    (product decision -- reachable only via an explicit source filter) and
    no internal-notes pseudo-conversations."""
    return db.query(Conversation).filter(
        Conversation.tenant_id == tenant_id,
        or_(Conversation.source.is_(None), Conversation.source != "personal_bridge"),
        Conversation.channel != ChannelType.INTERNAL,
        not_outreach_only(tenant_id),
    )


def access_filter(db: Session, user):
    """What this person may see in the Inbox (owner-made roles, spec 5.2), or None for everything. A channel whose key
    the role lacks is hidden (threads on other channels, e.g. call wrap-ups, stay visible). Without
    conversations.scope.all only their own chats show, plus unassigned ones so they can pick new chats up: the same
    rule as leads (leads.py _visibility_scope)."""
    from app.services.authz_service import get_capabilities
    caps = get_capabilities(db, user)
    source = func.coalesce(Conversation.source, "")   # NULL-safe: NOT (NULL = x) would drop every NULL-source row
    personal = source == "personal_bridge"
    hidden = []
    if "conversations.whatsapp" not in caps:
        hidden.append(and_(Conversation.channel == ChannelType.WHATSAPP, ~personal))
    if "conversations.personal" not in caps:
        hidden.append(personal)
    if "conversations.instagram" not in caps:
        hidden.append(Conversation.channel.in_([ChannelType.INSTAGRAM, ChannelType.FACEBOOK]))
    if "conversations.email_web" not in caps:
        hidden.append(Conversation.channel.in_([ChannelType.EMAIL, ChannelType.WEBCHAT]))
    conds = [not_(or_(*hidden))] if hidden else []
    if "conversations.scope.all" not in caps:
        conds.append(or_(Conversation.assigned_to == user.id, Conversation.assigned_to.is_(None)))
    return and_(*conds) if conds else None


def apply_access(db: Session, q: Query, user) -> Query:
    f = access_filter(db, user)
    return q if f is None else q.filter(f)


def can_open(db: Session, user, conversation_id: str) -> bool:
    return apply_access(db, db.query(Conversation.id).filter(Conversation.id == conversation_id), user).first() is not None


def view_counts(db: Session, tenant_id: str, user_id: str, user=None) -> dict[str, int]:
    base = inbox_base_query(db, tenant_id)
    if user is not None:
        base = apply_access(db, base, user)
    return {view: apply_view(db, base, tenant_id, view, user_id).count() for view in VIEWS}


# ── Folders (Inbox restructure, Dec 2026) ──────────────────────────────────────

FOLDERS = ("needs_you", "ai_handling", "my_whatsapp", "done", "other")
HEAT = ("hot", "warm", "cold")
HOT_WITHIN = timedelta(hours=48)   # the lead pages' heat rule (frontend leadTemperature): 48 h Hot, a week Warm, older Cold


def pending_draft(tenant_id: str):
    """An AI draft waits for a person (held back, or the channel is in shadow mode): ai_draft_expiry's pending rule."""
    from app.services.ai_draft_expiry import _pending
    return exists().where(Message.tenant_id == tenant_id, Message.conversation_id == Conversation.id, *_pending())


def _open_consult(tenant_id: str):
    """The AI sales agent asked the team a question for this chat and nobody has answered yet (agent_consults)."""
    from app.models.agent_consult import AgentConsult
    return exists().where(AgentConsult.tenant_id == tenant_id, AgentConsult.conversation_id == Conversation.id,
                          AgentConsult.status == "open")


def _not_sales_contact(tenant_id: str):
    """The chat's person was marked partner / collab, vendor or other (guests.contact_type, set only by a person)."""
    from app.models.guest import Guest
    from app.services.contact_types import NOT_SALES
    return exists().where(Guest.tenant_id == tenant_id, Guest.id == Conversation.guest_id, Guest.contact_type.in_(NOT_SALES))


def autonomous_channels(tenant) -> list:
    """Channels where the bot replies on its own for this workspace, by ai_mode_service's own rule (kill switch included)."""
    from app.services import ai_mode_service
    return [ch for ch in (ChannelType.WHATSAPP, ChannelType.INSTAGRAM)
            if ai_mode_service.resolve_mode(tenant, SimpleNamespace(channel=ch.value, source=None, ai_mode=None)) == "autonomous"]


def state_parts(db: Session, tenant_id: str):
    """(subquery, state expression). Outer-join the subquery on conv_id, then `state` reads one of
    done | other | needs_you | ai | waiting. Every branch is NULL-safe (a conversation with no messages is "waiting").
    An open chat with a partner / vendor / other contact is "other" whatever else is true: it never waits in Needs you
    or AI handling."""
    from app.models.tenant import Tenant
    from app.services.ai_mode_service import READ_ONLY_SOURCES
    sq = _last_in_out_subquery(db, tenant_id)
    now = datetime.now(timezone.utc)
    cut = now - NEEDS_REPLY_MAX_AGE
    recent_in = and_(sq.c.last_in.isnot(None), sq.c.last_in >= cut)
    unanswered = or_(sq.c.last_out.is_(None), sq.c.last_in > sq.c.last_out)
    no_person_since = or_(sq.c.last_human_out.is_(None), sq.c.last_in > sq.c.last_human_out)
    ai_off = func.lower(func.coalesce(Conversation.ai_mode, "")) == "off"
    flagged = and_(sq.c.last_flagged.isnot(None), sq.c.last_flagged >= sq.c.last_in,
                   or_(sq.c.last_human_out.is_(None), sq.c.last_human_out < sq.c.last_flagged))
    snoozed = and_(Conversation.snoozed_until.isnot(None), Conversation.snoozed_until > now)
    needs_you = and_(
        ~snoozed, ~_business_contact(tenant_id),
        or_(
            # a guest message nobody answered | the bot handed over / was paused and no person has answered since |
            # the bot answered but said a person should follow up
            and_(recent_in, or_(unanswered, and_(ai_off, no_person_since), flagged)),
            pending_draft(tenant_id),          # the bot held its reply back for a person
            _open_consult(tenant_id),          # the bot asked the team a question
        ),
    )
    channels = autonomous_channels(db.get(Tenant, tenant_id))
    ai_active = and_(
        Conversation.channel.in_(channels) if channels else false(), ~ai_off,
        or_(Conversation.source.is_(None), Conversation.source.notin_(READ_ONLY_SOURCES)),
        or_(recent_in, and_(sq.c.last_out.isnot(None), sq.c.last_out >= cut)),
    )
    state = case(
        (Conversation.is_open.isnot(True), "done"),
        (_not_sales_contact(tenant_id), "other"),
        (needs_you, "needs_you"),
        (ai_active, "ai"),
        else_="waiting",
    )
    return sq, state


def apply_folder(db: Session, q: Query, tenant_id: str, *, folder: str | None = None, heat: str | None = None,
                 needs_approval: bool = False) -> Query:
    """Narrow a Conversation query to one Inbox tab (my_whatsapp is a source filter, handled by the caller), a heat band
    (how recently the guest wrote) and/or "an AI draft waits for approval"."""
    if folder in ("needs_you", "ai_handling", "done", "other") or heat:
        sq, state = state_parts(db, tenant_id)
        q = q.outerjoin(sq, sq.c.conv_id == Conversation.id)
        if folder == "needs_you":
            q = q.filter(state == "needs_you")
        elif folder == "ai_handling":
            q = q.filter(state == "ai")
        elif folder == "done":
            q = q.filter(state.in_(("done", "waiting")))
        elif folder == "other":
            q = q.filter(state == "other")
        if heat:
            now = datetime.now(timezone.utc)
            hot, week = now - HOT_WITHIN, now - NEEDS_REPLY_MAX_AGE
            q = q.filter({
                "hot": and_(sq.c.last_in.isnot(None), sq.c.last_in >= hot),
                "warm": and_(sq.c.last_in.isnot(None), sq.c.last_in < hot, sq.c.last_in >= week),
                "cold": or_(sq.c.last_in.is_(None), sq.c.last_in < week),
            }[heat])
    if needs_approval:
        q = q.filter(pending_draft(tenant_id))
    return q


def row_states(db: Session, tenant_id: str, conversation_ids: Iterable[str]) -> dict[str, str]:
    """{conversation_id: state} for one page of rows, in ONE query, from the same expression the tabs filter on."""
    ids = list(conversation_ids)
    if not ids:
        return {}
    sq, state = state_parts(db, tenant_id)
    return dict(
        db.query(Conversation.id, state)
        .outerjoin(sq, sq.c.conv_id == Conversation.id)
        .filter(Conversation.tenant_id == tenant_id, Conversation.id.in_(ids))
        .all()
    )


def draft_waiting(db: Session, tenant_id: str, conversation_ids: Iterable[str]) -> set[str]:
    """Which of these conversations hold an AI draft waiting for a person. One query."""
    from app.services.ai_draft_expiry import _pending
    ids = list(conversation_ids)
    if not ids:
        return set()
    return {row[0] for row in db.query(Message.conversation_id).filter(
        Message.tenant_id == tenant_id, Message.conversation_id.in_(ids), *_pending()).distinct().all()}


def folder_counts(db: Session, tenant_id: str, user=None) -> dict[str, int]:
    """Badges for the Inbox tabs: Needs you, AI handling, Other, and the AI drafts waiting inside Needs you."""
    base = inbox_base_query(db, tenant_id)
    if user is not None:
        base = apply_access(db, base, user)
    return {
        "needs_you": apply_folder(db, base, tenant_id, folder="needs_you").count(),
        "ai_handling": apply_folder(db, base, tenant_id, folder="ai_handling").count(),
        "needs_approval": apply_folder(db, base, tenant_id, folder="needs_you", needs_approval=True).count(),
        "other": apply_folder(db, base, tenant_id, folder="other").count(),
    }
