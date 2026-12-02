"""The concierge's "Ask a manager" step: two hooks in workers/tasks/concierge_draft.py.

  check_turn   after every guard ran and BEFORE the draft is stored or sent: gather the inputs, run the deterministic rules
               (agent_escalation_rules). A fired trigger means the guessed answer is NOT sent (it stays a pending draft and
               becomes the consult's proposed answer). Low confidence alone, an acknowledgement, a phone number or a sticker
               opens nothing and lets the AI's reply go (``send_anyway``); another business's advert is held with no reply.
  after_draft  once the draft is stored: open (or append to) the conversation's ONE open consult, send ONE honest holding reply
               where allowed, and tell the team (agent_consult_notify).

Consults open only where the AI would otherwise answer on its own (the channel's AI mode is autonomous): in draft/shadow mode
staff already review every reply. A forced "write a draft" click, a superseded run and a personal-bridge thread never open one.
The holding reply goes only on WhatsApp / Instagram, inside the 24 h window, never into a personal-bridge thread, never twice in
a row (Intercom rule), and not while the AI's send rate limit is hit.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Optional

import structlog
from sqlalchemy.orm import Session

from app.models.agent_consult import AgentConsult
from app.models.conversation import Conversation, Message, MessageDeliveryState, MessageDirection
from app.services import agent_consult_service as svc
from app.services import agent_consult_settings as settings_svc
from app.services import agent_escalation_rules as rules

log = structlog.get_logger()

HISTORY_WINDOW = timedelta(hours=24)
HOLDING_KIND = "ai_holding"

# Reasons where the AI's own reply is safe to send and a person only needs to follow up (a route we don't publish, no price
# for the dates, more guests than one caravan, the AI unsure). The guest gets that reply at once and the team gets one
# follow-up task, instead of the reply being held for a consult nobody answers (Rathaa, Dec 2026: 16 of 16 consults in two
# days expired; every website enquiry was held because no published price fitted). Discounts, complaints, a guest asking for
# a person, collaborations, ungrounded claims and price leaks stay hard: those still hold the reply and open a consult.
SOFT_REASONS = frozenset({"low_confidence", "quote_refused", "no_rate_for_dates", "custom_route", "over_capacity",
                          "unanswered_questions", "repeat_question", "unpublished_data"})
FOLLOWUP_PREFIX = "Follow up: "
_FOLLOWUP_WHY = {"quote_refused": "no price for this trip", "no_rate_for_dates": "no rate for these dates",
                 "custom_route": "custom route", "over_capacity": "group bigger than one caravan",
                 "unanswered_questions": "questions the AI could not answer", "repeat_question": "asked again",
                 "unpublished_data": "details not published"}


@dataclass
class ConsultTurn:
    reasons: list = field(default_factory=list)
    evidence: dict = field(default_factory=dict)
    hold: bool = False                  # do not auto-send the draft
    note: Optional[str] = None          # appended to the draft's needs-human reason
    question: str = ""
    message_id: Optional[str] = None
    rate_limited: bool = False
    consult_id: Optional[str] = None
    # Low confidence is not, on its own, a reason to hold the AI's reply: the guest gets that reply (every other guard still
    # applies) instead of a "let me check with the team" promise nobody keeps (Rathaa, Nov 2026: 54 of 60 consults expired
    # unanswered, most opened only for low confidence on easy turns).
    send_anyway: bool = False
    followup: list = field(default_factory=list)   # soft reasons: one follow-up task for the team, no consult

    @property
    def owns_price(self) -> bool:
        """The consult replaces the old "Call lead about pricing" task when it opened for a price question."""
        return "price_handoff" in self.reasons


def _channel(conv: Conversation) -> str:
    return str(conv.channel.value if hasattr(conv.channel, "value") else conv.channel)


def history(db: Session, tenant_id: str, conversation_id: str, now: Optional[datetime] = None) -> list[dict]:
    """The last 24 h of the thread, oldest first, as the plain dicts the rules read. ``human`` = a person sent or approved it."""
    since = (now or datetime.now(timezone.utc)) - HISTORY_WINDOW
    rows = (db.query(Message).filter(Message.tenant_id == tenant_id, Message.conversation_id == conversation_id,
                                     Message.is_internal.isnot(True), Message.created_at >= since)
            .order_by(Message.created_at.asc()).limit(80).all())
    out = []
    for m in rows:
        d = str(getattr(m.direction, "value", m.direction)).lower()
        ai = bool(m.is_ai_generated)
        human = d == "outbound" and not m.sent_autonomously and m.sender_kind not in (
            "playbook", "system", "campaign", "bridge_history", "ai_auto", HOLDING_KIND) and (not ai or m.was_approved is True)
        out.append({"direction": d, "body": m.body or "", "ai": ai, "intent": m.ai_intent, "human": human,
                    "sent": bool(m.sent_autonomously or m.was_approved is True), "holding": m.sender_kind == HOLDING_KIND})
    return out


def check_turn(db: Session, tenant, conversation: Conversation, guest, inquiry, *, message_id: str, ai_mode: str, force: bool,
               burst_text: str, intent: str, details: dict, grounded_facts: list, reply_text: str, model_confidence: float,
               threshold: float, escalation: Optional[dict], price_mode: str, price_leak, ungrounded: Optional[str],
               model_failed: bool, sales_turn=None, rate_limited: bool = False, in_stay: bool = False) -> ConsultTurn:
    """Evaluate the triggers for this turn. Never raises: a failure here leaves the turn as it was (logged).
    ``in_stay`` = this turn opened / joined an ops ticket for the guest's live stay: only sales reasons stay a consult."""
    turn = ConsultTurn(message_id=message_id, rate_limited=rate_limited, question=(burst_text or "").strip()[:2000])
    try:
        if force or ai_mode != "autonomous" or conversation.is_personal_bridge or not settings_svc.get(tenant)["enabled"]:
            return turn
        from app.services.concierge_service import is_latest_pending_draft
        if not is_latest_pending_draft(tenant.id, conversation.id, message_id):
            return turn                                              # a newer run answers this message too
        if svc.recently_taken_over(db, tenant.id, conversation.id):
            turn.hold, turn.note = True, "a person took this conversation over: the AI only drafts"
            return turn
        if rules.is_business_broadcast(burst_text):
            turn.hold, turn.note = True, "another business's advert or auto-reply: not answered"
            return turn                                              # nobody is asking us anything: no consult, no reply
        if rules.is_acknowledgement(burst_text) or rules.is_no_question(burst_text):
            turn.send_anyway = True                                  # "Okay", a phone number, a sticker: nothing to ask a person
            return turn
        from app.services.sales_agent_service import OWN_WORK_STATUSES
        sales_owns = bool(sales_turn is not None and (getattr(sales_turn, "action_id", None)
                                                      or getattr(sales_turn, "status", None) in OWN_WORK_STATUSES))
        signals = rules.TurnSignals(
            burst_text=burst_text or "", intent=intent or "general", details=details or {}, grounded_facts=grounded_facts or [],
            reply_text=reply_text or "", confidence=float(model_confidence or 0), threshold=float(threshold or 0),
            escalation=escalation, price_mode=price_mode, price_leak=price_leak, ungrounded=ungrounded, model_failed=model_failed,
            has_phone=getattr(guest, "lead_identified_at", None) is not None, sales_owns_price=sales_owns,
            sales_handoff=getattr(sales_turn, "handoff", None) if sales_turn is not None else None,
            availability_claim=_availability_claim(reply_text),
            history=history(db, tenant.id, conversation.id),
            collab_request=_collab_waiting(db, tenant.id, conversation),
        )
        verdict = rules.evaluate(signals)
        # Who may decide what (agent_policy): the owner's mode per action class keeps, drops or adds a reason.
        from app.services import agent_policy
        reasons, policy_hold, notes = agent_policy.apply(tenant, intent, reply_text, verdict.reasons, price_mode=price_mode)
        if in_stay:
            dropped = [r for r in reasons if r not in rules.SALES_REASONS]
            reasons = [r for r in reasons if r in rules.SALES_REASONS]
            if dropped:
                verdict.evidence["ops_ticket"] = dropped
        if notes:
            verdict.evidence["policy"] = notes
        if reasons and set(reasons) <= SOFT_REASONS and not policy_hold:
            turn.send_anyway = True
            turn.followup = [r for r in reasons if r != "low_confidence"]   # unsure alone needs no task
            return turn
        if reasons:
            turn.reasons, turn.evidence, turn.hold = reasons, verdict.evidence, True
            turn.note = "asked a manager: " + ", ".join(reasons)
        elif policy_hold:
            turn.hold, turn.note = True, "; ".join(notes)
    except Exception as exc:  # noqa: BLE001 -- the guards above still decide; the consult is an addition
        log.warning("consult_check_failed", conversation_id=conversation.id, error=str(exc)[:300])
    return turn


def _collab_waiting(db: Session, tenant_id: str, conversation: Conversation) -> bool:
    """A collaboration / barter request on this thread that no person has answered: a person says yes or no, so every turn
    until then is held (the first gets the one holding line; never a second "the team will reach out")."""
    from app.services import collab_requests
    return collab_requests.pending(db, tenant_id, [conversation.id], conversation.guest_id) is not None


def _availability_claim(reply_text: str) -> Optional[str]:
    from app.workers.tasks.concierge_draft import _positive_availability_claim     # the same sentence test as the sales guard
    return _positive_availability_claim(reply_text or "")


def _last_outbound(db: Session, tenant_id: str, conversation_id: str) -> Optional[Message]:
    return (db.query(Message).filter(Message.tenant_id == tenant_id, Message.conversation_id == conversation_id,
                                     Message.direction == MessageDirection.OUTBOUND, Message.is_internal.isnot(True),
                                     # a held (unsent) AI draft is not something the guest saw
                                     ~((Message.is_ai_generated.is_(True)) & (Message.was_approved.is_(None))))
            .order_by(Message.created_at.desc()).first())


def _holding_allowed(db: Session, tenant, conversation: Conversation, turn: ConsultTurn) -> Optional[str]:
    """None when the holding reply may go, else why not (stored in the consult's evidence)."""
    if not settings_svc.get(tenant)["send_holding_reply"]:
        return "switched off"
    if conversation.is_personal_bridge:
        return "personal WhatsApp thread"
    if _channel(conversation) not in ("whatsapp", "instagram"):
        return "channel cannot send"
    if turn.rate_limited:
        return "AI send rate limit"
    if not svc.window_open(db, tenant.id, conversation.id):
        return "24-hour window closed"
    last = _last_outbound(db, tenant.id, conversation.id)
    if last is not None and last.sender_kind == HOLDING_KIND:
        return "already sent a holding reply"
    return None


def _send_holding(db: Session, tenant, conversation: Conversation, consult: AgentConsult) -> Optional[Message]:
    text = settings_svc.holding_text(tenant)
    msg = Message(id=str(uuid.uuid4()), tenant_id=tenant.id, conversation_id=conversation.id, direction=MessageDirection.OUTBOUND,
                  channel=conversation.channel, body=text, is_ai_generated=False, sent_autonomously=True,
                  sender_kind=HOLDING_KIND, sender_name="AI Concierge", was_approved=True,
                  delivery_state=MessageDeliveryState.QUEUED, channel_status="queued",
                  idempotency_key=f"consult-hold:{consult.id}:{consult.message_id or ''}"[:64],
                  channel_metadata={"source": "agent_consult", "consult_id": consult.id, "holding": True})
    db.add(msg)
    conversation.last_message_at = datetime.now(timezone.utc).isoformat()
    consult.holding_message_id = msg.id
    return msg


def after_draft(db: Session, turn: ConsultTurn, draft: Optional[Message], tenant, conversation: Conversation, guest,
                inquiry) -> Optional[str]:
    """Open/append the consult, send the holding reply, notify. Returns the consult id. Never raises (a failure is logged and the
    held draft is still in the Inbox, as before)."""
    if turn.followup:
        _followup_task(db, tenant, conversation, guest, inquiry, turn.followup)
        return None
    if not turn.reasons:
        return None
    try:
        consult, created = svc.open_or_append(
            db, tenant, conversation, guest_id=getattr(guest, "id", None) or conversation.guest_id, inquiry=inquiry,
            message_id=turn.message_id, question=turn.question, proposed_answer=(draft.body if draft is not None else None),
            reasons=turn.reasons, evidence=turn.evidence)
        if draft is not None:
            consult.draft_message_id = draft.id
        blocked = _holding_allowed(db, tenant, conversation, turn)
        holding = _send_holding(db, tenant, conversation, consult) if blocked is None else None
        if blocked:
            consult.evidence = {**(consult.evidence or {}), "holding_not_sent": blocked}
        if created:
            from app.services import agent_consult_notify as notify
            notify.notify(db, tenant, consult)
        db.commit()
        turn.consult_id = consult.id
        if holding is not None:
            try:
                svc.queue_send(holding.id, tenant.id, _channel(conversation))
            except Exception as exc:  # noqa: BLE001
                log.error("consult_holding_enqueue_failed", consult_id=consult.id, error=str(exc)[:200])
        log.info("consult_opened" if created else "consult_appended", tenant_id=tenant.id, consult_id=consult.id,
                 reasons=turn.reasons, holding_sent=holding is not None, holding_blocked=blocked)
        return consult.id
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        log.error("consult_open_failed", conversation_id=conversation.id, error=str(exc)[:300])
        return None


def _followup_task(db: Session, tenant, conversation: Conversation, guest, inquiry, reasons: list) -> None:
    """One open follow-up task per conversation for soft reasons: the AI already replied, a person takes it forward. Never
    raises (the reply has gone either way)."""
    try:
        from app.models.task import Task
        from app.services.task_service import create_task
        open_task = (db.query(Task.id).filter(Task.tenant_id == tenant.id, Task.conversation_id == conversation.id,
                                              Task.is_done.is_(False), Task.title.like(FOLLOWUP_PREFIX + "%")).first())
        if open_task:
            return
        who = (getattr(guest, "name", None) or "guest").strip()[:60]
        why = ", ".join(_FOLLOWUP_WHY.get(r, r.replace("_", " ")) for r in reasons)[:150]
        create_task(db, tenant.id, f"{FOLLOWUP_PREFIX}{who} ({why})", priority="high",
                    guest_id=getattr(guest, "id", None) or conversation.guest_id,
                    inquiry_id=getattr(inquiry, "id", None) or conversation.inquiry_id,
                    conversation_id=conversation.id, assigned_to=getattr(conversation, "assigned_to", None), commit=False)
        log.info("consult_soft_followup", tenant_id=tenant.id, conversation_id=conversation.id, reasons=reasons)
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        log.warning("consult_followup_task_failed", conversation_id=conversation.id, error=str(exc)[:200])
