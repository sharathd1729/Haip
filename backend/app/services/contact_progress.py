"""Contact progress: how far the team has got in reaching a person (Leads restructure, spec 3.3). Set by the system only.

  new          nobody on the team has tried yet
  tried        an outbound call went unanswered, or a person messaged and the guest has not written back
  in_touch     a call was answered (either way), or a person messaged and the guest has written too
  unreachable  ``UNREACHABLE_TRIES`` or more failed tries and still no contact

Built on the ONE contact rule (work_queue_signals.touch_rows, the same rule behind My day's ``human_touch``): the AI's own
autonomous replies and HAIP's automatic messages are not contact. Batched for a page of cards: touch_rows + one query.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from app.models.conversation import Conversation, Message, MessageDirection
from app.services import work_queue_signals

NEW, TRIED, IN_TOUCH, UNREACHABLE = "new", "tried", "in_touch", "unreachable"
LABELS = {NEW: "New", TRIED: "Tried", IN_TOUCH: "In touch", UNREACHABLE: "Unreachable"}
# Same streak the lead autopilot uses before it suggests Mark Lost (lead_recommendation_service).
UNREACHABLE_TRIES = 3


def for_guests(db: Session, tenant_id: str, since_by_guest: dict[str, datetime]) -> dict[str, str]:
    """{guest_id: progress} for every guest asked about, counting activity at or after each guest's own cut-off."""
    if not since_by_guest:
        return {}
    ids = list(since_by_guest)
    answered_call: set[str] = set()
    human_msgs: dict[str, int] = {}
    attempts: dict[str, int] = {}
    for guest_id, _at, kind, channel in work_queue_signals.touch_rows(db, tenant_id, since_by_guest):
        if kind == "attempt":
            attempts[guest_id] = attempts.get(guest_id, 0) + 1
        elif channel == "call":
            answered_call.add(guest_id)
        else:  # a message a person sent / approved, or a quote they shared
            human_msgs[guest_id] = human_msgs.get(guest_id, 0) + 1
    wrote = (
        {
            g
            for (g,) in db.query(Conversation.guest_id)
            .join(Message, Message.conversation_id == Conversation.id)
            .filter(
                Conversation.tenant_id == tenant_id,
                Conversation.guest_id.in_(ids),
                Message.direction == MessageDirection.INBOUND,
            )
            .distinct()
        }
        if human_msgs
        else set()
    )

    out = {}
    for g in ids:
        if g in answered_call or (human_msgs.get(g) and g in wrote):
            out[g] = IN_TOUCH
            continue
        tries = attempts.get(g, 0) + human_msgs.get(g, 0)
        out[g] = UNREACHABLE if tries >= UNREACHABLE_TRIES else TRIED if tries else NEW
    return out


def for_guest_rows(db: Session, tenant_id: str, guests) -> dict[str, str]:
    """Convenience: all history of each guest (cut-off = when HAIP first saw them)."""
    return for_guests(db, tenant_id, {g.id: g.created_at for g in guests if g is not None and g.created_at})
