"""Safety words: a guest's emergency message alerts people the moment it is saved (design_draft.md, step 1; 24 Dec 2026).

Before this, only the AI step looked for them (concierge_draft), so a chat with the AI switched off, a keyword reply or a
STOP meant nobody was alerted. ``on_inbound`` runs in the tasks that store the message, before any of that.

  with a booking   (one day before check-in to one day after check-out) critical ops item, the manager on duty and every
                   owner at once, at any hour
  no booking       a clear phrase: critical, the manager on duty at any hour, then the normal order (the owner is last);
                   a single word: a normal item, which quiet hours hold until morning. Personal WhatsApp: phrases only
                   (those are private phones)

One open safety item per booking (per person without one): a later message joins it and alerts its people again, at most once
in REALERT_EVERY. The item is the same kind the AI step opens (guest_ops_tickets), so it finds this one and opens no second.

The message and its item are committed TOGETHER, so a worker that dies cannot leave the message saved (a retry would then
skip it as a duplicate) with nobody alerted. If only the alert fails, the message is still saved and ``safety.check_message``
tries again.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta

import structlog
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.database import set_tenant_context
from app.models.conversation import ChannelType, Conversation
from app.models.guest import Guest
from app.models.ops import OpsAlertSend, OpsEscalationEvent, OpsItem
from app.models.property import Stay
from app.services import escalation_policy, roster_service
from app.services import guest_ops_tickets as tickets
from app.services import ops_escalation_service as esc

log = structlog.get_logger()

REALERT_EVERY = timedelta(minutes=5)
MAX_AGE = timedelta(minutes=30)  # Instagram: an older message is an import or a backlog, not an emergency now
AROUND = timedelta(days=1)
# Our "is it fixed?" answered in words that also name the danger. Anything unclear starts the alarm again.
# The danger and its "gone" are taken out together: what is left is read again ("smoke is gone. My son is unconscious").
# "Gas" or "current" alone is not a danger: "current gone" is a power cut and "gas is over" an empty cylinder.
_SOURCE = r"(?:gas|lpg|petrol|diesel|fuel|cylinder|electric(?:al)?|current|short|bad)"
_DANGER = (
    r"(?:burn(?:ing|t)|smoke|fire|circuit|shock|spark(?:s|ing)?|snakes?|scorpion|leak\w*|smell\w*|problem|issue|alarm)"
)
_THE_DANGER = rf"(?:(?:the|that|this|any|some) )?(?:{_SOURCE} )*{_DANGER}\b ?(?:(?:{_SOURCE}|{_DANGER}|of)\b ?)*"
_DONE = r"(?:fixed|sorted|solved|resolved|repaired|removed|stopped(?! working)|put out|extinguished|under control)"
_DONE_FIRST = r"(?:fixed|sorted|solved|resolved|repaired|removed|extinguished)"  # not "put out the fire!": a plea
_LINK = r"(?:(?:is|are|has|have|was|been|got|now) )"
_END = r"(?= ?(?:$|[.,!;]|(?:now|thanks?|sir)\b))"
_FIXED = re.compile(
    rf"\b{_THE_DANGER}{_LINK}*(?:all )?{_DONE}\b|\b{_THE_DANGER}(?:{_LINK}+(?:all )?|all )(?:good|ok|okay|fine)\b"
    # "gone", "out" and "over" only as the last word: "fire out of control", "gone to the next room", "over the stove" are not
    # good news. Never "all over" ("smoke all over"), and only a fire is "out" ("gas is out").
    rf"|\b{_THE_DANGER}{_LINK}*(?:all )?gone(?: out| away)?\b{_END}|\b{_THE_DANGER}{_LINK}+over\b{_END}"
    rf"|\b(?:the |that )?fire {_LINK}*(?:all )?out\b{_END}"
    rf"|\b(?:{_DONE_FIRST}|no more|(?:good|ok|okay|fine) (?:with|about)) {_THE_DANGER}"
    rf"|\bno {_THE_DANGER}(?:now|any ?more|at all)\b"
    r"|^no (?:gas |burn(?:ing|t) |bad |any )*(?:smell|smoke|leak\w*|sparks?|fire|snakes?)(?= ?(?:$|[.,!]|sir\b|madam\b|thank))",
    re.IGNORECASE,
)
# What else a "yes, it is fixed" may say. A list of GOOD words, not of bad ones: any other word ("please get the gas leak
# fixed", "fixed, but my son is dizzy") means it is not clear, and unclear starts the alarm again.
_GOOD = frozenset(
    "yes yeah yep yup ya yaa haan han ji ok okay okk fine good great perfect fixed sorted resolved solved done working works safe".split()
)
_GOOD_FILLER = frozenset(
    "it it's its that's that is are was were has have been got the a and so very really all everything now sir madam mam"
    " maam ma'am bro team your our we we're i i'm am you u thank thanks thankyou thx tq ty tqsm for quick quickly kind helpful"
    " response support service prompt appreciate appreciated happy completely fully".split()
)
THANKS = re.compile(  # "thanks for coming so quickly" asks for nothing
    r"\b(?:thank(?:s| you)?|thankyou) (?:(?:so|very|much|a|lot|sir|team|all) )*for (?:(?:the|your|all|such|quick|kind|prompt) )*"
    r"(?:help|support|response|service|(?:coming|sending|checking|helping|fixing|asking)(?: (?:over|here|someone|somebody|him|them|it|us|back|to help))*)"
    r"\b(?: (?:so|very|quickly|quick|fast|soon|immediately))*",
    re.IGNORECASE,
)
_GOOD_PHRASES = re.compile(
    r"\bfor (?:(?:the|your|all|quick) )*help\b|\bno (?:more )?(?:problems?|issues?|worries)\b|\bnothing to worry(?: about)?\b"
    r"|\b(?:thank(?:s| you)?|thankyou) (?:so |very )*much\b",
    re.IGNORECASE,
)
_ASKS = re.compile(
    r"\?|^(?:is|are|was|were|has|have|did|do|does|can|when|who)\b"
    r"|(?:[.,!;] ?|\b(?:sir|madam|mam|ma'am|bro|ok|okay|thanks|thank you|team|so|and) )(?:is|are|was|were|has|have|did|does)"
    r" (?:it|the|that|this|everything|all|gas|smoke|fire)\b"
    r"|[\u274c\U0001f44e\U0001f198\U0001f621\U0001f62d]",  # or a sign that all is not well
    re.IGNORECASE,
)
_ALERTED = ("alerted", "escalated", "repeated", "owner_notified")


def on_inbound(db: Session, tenant_id: str, **message) -> None:
    """Call right after the message row is flushed (arguments: see ``check``). Saves message and alert together. No safety
    word = nothing happens, not even a commit."""
    if escalation_policy.find_safety(message.get("text")) is None:
        return
    from app.workers.tasks import ops_escalation, safety

    sends = None
    try:
        with db.begin_nested():
            sends = check(db, tenant_id, **message)
    except Exception as exc:  # noqa: BLE001 -- the message must be saved whatever happens here
        sends = None  # the last write runs when the block ends, after check() returned
        log.error(
            "safety_check_failed", tenant_id=tenant_id, message_id=message["message_id"], error=type(exc).__name__
        )
    db.commit()
    set_tenant_context(db, tenant_id)  # the RLS setting ends with the transaction
    if sends is None:
        safety.queue_check(tenant_id, message["message_id"])
    else:
        ops_escalation.queue_delivery(tenant_id, sends)


def booking_now(db: Session, tenant_id: str, guest_id: str) -> Stay | None:
    """The stay happening now; else the one starting tomorrow or that ended yesterday."""
    live = tickets.live_stay(db, tenant_id, guest_id)
    if live is not None:
        return live
    today = tickets._tenant_today(db, tenant_id)
    return (
        db.query(Stay)
        .filter(
            Stay.tenant_id == tenant_id,
            Stay.guest_id == guest_id,
            Stay.status.in_((*tickets.STAY_LIVE_STATUSES, "checked_out")),
            Stay.check_in <= today + AROUND,
            Stay.check_out >= today - AROUND,
        )
        .order_by(Stay.check_in.desc())
        .first()
    )


def check(
    db: Session,
    tenant_id: str,
    *,
    guest_id: str,
    conversation_id: str,
    message_id: str,
    text: str | None,
    personal: bool = False,
    now: datetime | None = None,
) -> list[str]:
    """Open or join the safety item for this message. Returns the alerts to deliver after the caller's commit. Running it
    twice for one message does nothing the second time."""
    hit = escalation_policy.find_safety(text)
    if hit is None:
        return []
    now = esc._now(now)
    ref = f"msg:{message_id}"
    if db.query(OpsItem.id).filter_by(tenant_id=tenant_id, source_ref=ref).first():
        return []
    stay = booking_now(db, tenant_id, guest_id)
    # The row lock makes two messages sent in the same second take turns: the second one joins the first one's item.
    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).with_for_update().first()
    strong = hit["strong"] and not (hit["keyword"].startswith("fire") and _praise(db, tenant_id, conversation_id, text))
    critical = bool(stay) or strong
    if not critical and (personal or _not_a_guest(guest, text)):
        return []

    item = open_item(db, tenant_id, guest_id, stay)
    if good_news(text):  # "the gas leak is fixed now, thank you": noted, nobody is woken for it
        if item is not None:
            _note(db, item, message_id, text, now)
        return []
    if item is not None:
        return join(db, item, message_id, text, critical, now)

    unit = tickets._unit(db, tenant_id, stay.property_id) if stay else None
    title = (
        f"{unit}: Guest reports a safety issue"
        if stay
        else f"Possible emergency: message from {(guest.name if guest else None) or 'a guest'} (no booking)"
        if critical
        else f'Please check: {(guest.name if guest else None) or "a guest"} (no booking) wrote about "{hit["keyword"]}"'
    )
    item, sends = esc.create_item(
        db,
        tenant_id,
        title=title[:200],
        summary=(text or "").strip()[:500] or None,
        kind="incident",
        category="safety",
        severity="critical" if critical else "normal",
        duty="ops_manager",
        property_id=stay.property_id if stay else None,
        stay_id=stay.id if stay else None,
        guest_id=guest_id,
        conversation_id=conversation_id,
        # Only a guest with a booking is asked "is it fixed?" afterwards (esc.GUEST_SOURCES).
        source="guest_chat" if stay else "system",
        source_ref=ref,
        now=now,
    )
    _note(db, item, message_id, text, now)
    sends += _owners(db, item, now, sends)
    append_audit(
        db,
        tenant_id=tenant_id,
        action="ops.item.safety_opened",
        target_type="ops_item",
        target_id=item.id,
        payload={"actor": "safety_watch", "message_id": message_id, "strong": strong, "booking": bool(stay)},
    )
    log.info("safety_item_opened", tenant_id=tenant_id, item_id=item.id, critical=critical, booking=bool(stay))
    return sends


def _praise(db: Session, tenant_id: str, conversation_id: str, text: str | None) -> bool:
    """On Instagram a message that is only "Fire!!" is a compliment for a post."""
    if re.search(r"\b(?!fire\b)[a-z]", text or "", re.IGNORECASE):
        return False
    channel = db.query(Conversation.channel).filter_by(id=conversation_id, tenant_id=tenant_id).scalar()
    return channel == ChannelType.INSTAGRAM


def _not_a_guest(guest: Guest | None, text: str | None) -> bool:
    """One word ("fire safety equipment") from a supplier or another business's advert is not worth a morning alert."""
    from app.services import contact_noise

    return bool(guest and guest.contact_type in ("vendor", "partner_collab", "other")) or contact_noise.is_business(
        text
    )


def open_item(db: Session, tenant_id: str, guest_id: str, stay: Stay | None) -> OpsItem | None:
    q = db.query(OpsItem).filter(
        OpsItem.tenant_id == tenant_id, OpsItem.category == "safety", OpsItem.status.in_(tickets.LIVE)
    )
    if stay:
        q = q.filter(OpsItem.stay_id == stay.id)
    else:
        q = q.filter(OpsItem.guest_id == guest_id, OpsItem.stay_id.is_(None))
    return q.order_by(OpsItem.created_at.desc()).with_for_update().first()


def _owners(db: Session, item: OpsItem, now: datetime, sends: list[str]) -> list[str]:
    """Every owner at once for a guest with a booking, except one the alert just sent (``sends``) already reaches."""
    if not item.stay_id:
        return []
    if item.status == "open" and item.dispatched_step is not None:
        steps = roster_service.chain_for(db, item.tenant_id, item.duty, item.property_id)
        if item.dispatched_step < len(steps) and steps[item.dispatched_step].get("role") == "owner":
            return []
    reached = {
        u
        for (u,) in db.query(OpsAlertSend.user_id).filter(
            OpsAlertSend.tenant_id == item.tenant_id, OpsAlertSend.id.in_(sends)
        )
    }
    return esc.notify_owners_now(db, item, now, skip=reached)


def _who(db: Session, item: OpsItem) -> str:
    name = db.query(Guest.name).filter_by(id=item.guest_id, tenant_id=item.tenant_id).scalar()
    return name or "a guest"


def _note(db: Session, item: OpsItem, message_id: str, text: str | None, now: datetime) -> None:
    esc._event(db, item, "guest_message", now, detail={"message_id": message_id, "text": (text or "")[:500]})
    db.flush()


def _kind(text: str | None) -> int | None:
    """Which kind of clear phrase it holds, None = none."""
    hit = escalation_policy.find_safety(text)
    return hit["kind"] if hit and hit["strong"] else None


def join(db: Session, item: OpsItem, message_id: str, text: str | None, critical: bool, now: datetime) -> list[str]:
    """A later message about an open safety item: note it and alert its people again. Nothing the second time."""
    if item.source_ref == f"msg:{message_id}":  # the message that opened it
        return []
    events = db.query(OpsEscalationEvent).filter_by(tenant_id=item.tenant_id, item_id=item.id).all()
    if any(e.event == "guest_message" and (e.detail or {}).get("message_id") == message_id for e in events):
        return []
    _note(db, item, message_id, text, now)
    if not critical:
        db.flush()
        return []
    raised = item.severity != "critical"
    last = max((esc._aware(e.created_at) for e in events if e.event in _ALERTED), default=None)
    # "My son is unconscious" two minutes after "smoke in the kitchen" is not a repeat.
    kinds = {_kind(item.summary)} | {_kind((e.detail or {}).get("text")) for e in events if e.event == "guest_message"}
    another = _kind(text) not in kinds | {None}
    item.summary = (text or "").strip()[:500] or item.summary  # the alert shows the newest message, not the first one
    if not raised and not another and item.status != "confirming" and last and now - last < REALERT_EVERY:
        db.flush()
        return []
    item.severity = "critical"
    if raised and not item.stay_id:
        item.title = f"Possible emergency: message from {_who(db, item)} (no booking)"[:200]
    if raised or item.status == "confirming":  # a word became a clear phrase, or it was "fixed" and is not: start again
        item.status = "open"
        item.resolved_at = item.resolve_breached_at = None
        item.escalation_exhausted = False  # else the tick never moves it to the next person
        item.repeat_count = 0
        item.resolve_due_at = now + timedelta(minutes=esc.effective_settings(db, item.tenant_id)["sla"]["critical"][1])
        sends = esc.start_step(db, item, 0, now)
    elif item.status == "open":
        due = None if item.escalation_exhausted else esc._aware(item.ack_due_at)
        item.escalation_exhausted = False
        sends = esc.start_step(db, item, item.current_step, now, repeat=True)
        if due:  # a guest who keeps writing must not push the next person's alert back
            item.ack_due_at = due
    else:
        sends = _alert_holder(db, item, now)
    sends += _owners(db, item, now, sends)
    db.flush()
    return sends


def still_said(burst: str | None) -> str:
    """The guest's messages without the ones that are only good news ("yes, fixed" + "what time is breakfast?")."""
    return "\n".join(line for line in (burst or "").splitlines() if not good_news(line))


def danger_first(burst: str) -> str:
    """The guest's messages as staff should read them: alerts show only the start, so the danger comes before the chat."""
    lines = [line for line in burst.splitlines() if line.strip()]
    danger = [line for line in lines if escalation_policy.find_safety(line) and not good_news(line)] or [line for line in lines if not good_news(line)][-1:] or lines[-1:]
    return "\n".join(danger[::-1] + [line for line in lines if line not in danger])


def good_news(text: str | None) -> bool:
    """The message only says that all is well now ("yes, the gas leak is fixed, thanks")."""
    text = " ".join((text or "").replace("\u2019", "'").split())
    if len(text) > 500 or _ASKS.search(text):
        return False
    rest = THANKS.sub(" thanks ", _FIXED.sub(" ", text))
    words = re.findall(r"[^\W\d_]+(?:'[^\W\d_]+)*|\d+", _GOOD_PHRASES.sub(" ", rest).lower())
    if any(w not in _GOOD and w not in _GOOD_FILLER for w in words):
        return False
    return (
        _FIXED.search(text) is not None or any(w in _GOOD for w in words) or any(e in text for e in "\U0001f44d\u2705")
    )


def _alert_holder(db: Session, item: OpsItem, now: datetime) -> list[str]:
    """Somebody already accepted it: they and the manager on duty hear about the new message."""
    specs = [{"type": "on_shift", "duty": "ops_manager"}]
    if item.acknowledged_by_staff_id:
        specs.insert(0, {"type": "staff", "staff_id": item.acknowledged_by_staff_id})
    else:
        specs.append({"type": "role", "role": "manager"})
    people = []
    for spec in specs:
        people += roster_service.recipients_for_spec(db, item.tenant_id, spec, item.duty, item.property_id, now)
    people = roster_service._dedupe(people)
    cfg = esc.effective_settings(db, item.tenant_id)
    # RESOLVE_BREACH_STEP: a send outside the accept order, which is the only kind delivered for an accepted item.
    sends = esc._queue_sends(
        db, item, esc.RESOLVE_BREACH_STEP, people, cfg["templates"]["escalation"], cfg["alerts_enabled"]
    )
    if not sends and not item.stay_id:  # an owner-only team without a roster: with a booking _owners alerts them anyway
        sends = esc.notify_owners_now(db, item, now)
    esc._event(db, item, "repeated", now, detail={"recipients": [r.name for r in people]})
    db.flush()
    return sends


def too_old(sent_at: datetime | None, now: datetime | None = None) -> bool:
    return sent_at is not None and esc._aware(sent_at) < (now or datetime.now(UTC)) - MAX_AGE
