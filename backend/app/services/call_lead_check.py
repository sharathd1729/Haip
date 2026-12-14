"""Is this a lead? New numbers whose only calls went unanswered (owner, 14 Dec 2026).

A call with a number HAIP did not know makes a lead at once (call_ingest) and it stays one. When someone spoke, the call's
transcript and the AI read can tell a guest from a supplier, a friend or a wrong number (contact_kind, the AI guest check).
When nobody did (our call was not picked up, or theirs was not answered) there is nothing to read, so the agent decides.
Until they do, the person counts as a lead like any other.

A person's answer is the contact type (contact_types.set_type): guest = a lead; vendor / other = not a lead (left out of
every lead list, count and My day, and the AI guest check never overrides it). Undo = the lead page's contact type control.

Who is asked (``pending``): the person's number first reached HAIP through a call (``lead_identified_via`` call), had a call
in the last WINDOW, EVERY call with them went unanswered, they never wrote on any channel, nobody has set their contact type,
no booking that was not cancelled, no won enquiry. Reads only; no AI.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from app.models.call import Call
from app.models.conversation import Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.services import call_status_service as cs

WINDOW = timedelta(days=30)
MAX_PEOPLE = 300  # shortcut: the newest people only; a backlog bigger than this is shown 300 at a time


def _direction(call) -> str:
    d = getattr(call, "direction", None)
    return str(getattr(d, "value", d) or "").lower()


def answered(call) -> bool:
    """Somebody spoke: our call was picked up, or theirs was answered (call_status_service, the one call rule)."""
    if _direction(call) == "outbound":
        return not cs.is_unanswered_outbound(call)
    return cs.is_answered_call(call)


def pending(
    db: Session,
    tenant_id: str,
    *,
    guest_ids: list[str] | None = None,
    scope_user_id: str | None = None,
    now: datetime | None = None,
) -> list[dict]:
    """People waiting for a person's "is this a lead?", newest call first:
    [{guest_id, inquiry_id, name, number_end, direction, last_call_at, calls}].

    ``scope_user_id`` = an agent's own view: calls they made or took, leads they own, and unowned leads whose call nobody
    handled (a missed call to the office line); the team view sees everyone (same idea as My day)."""
    now = now or datetime.now(UTC)
    q = (
        db.query(Guest.id)
        .join(Call, Call.guest_id == Guest.id)
        .filter(
            Guest.tenant_id == tenant_id,
            Call.tenant_id == tenant_id,
            Guest.lead_identified_via == "call",
            Guest.contact_type.is_(None),
            Guest.deletion_state == "none",
            Call.created_at >= now - WINDOW,
            Call.is_sample.is_(False),
        )
    )
    if guest_ids is not None:
        q = q.filter(Guest.id.in_(list(guest_ids) or [""]))
    ids = [r[0] for r in q.distinct().limit(MAX_PEOPLE).all()]
    if not ids:
        return []

    # Only the columns the call rule reads (never transcripts or AI notes), newest first.
    calls = (
        db.query(
            Call.guest_id,
            Call.id,
            Call.inquiry_id,
            Call.agent_id,
            Call.created_at,
            Call.direction,
            Call.duration_seconds,
            Call.human_disposition,
            Call.ivr_dial_status,
            Call.ai_disposition,
        )
        .filter(Call.tenant_id == tenant_id, Call.guest_id.in_(ids))
        .order_by(Call.created_at.desc())
        .all()
    )
    by_guest: dict[str, list] = {}
    for c in calls:
        by_guest.setdefault(c.guest_id, []).append(c)
    left = {g for g, rows in by_guest.items() if not any(answered(c) for c in rows)}
    if not left:
        return []

    wrote = {
        g
        for (g,) in db.query(Conversation.guest_id)
        .join(Message, Message.conversation_id == Conversation.id)
        .filter(
            Conversation.tenant_id == tenant_id,
            Message.tenant_id == tenant_id,
            Conversation.guest_id.in_(list(left)),
            Message.direction == MessageDirection.INBOUND,
        )
        .distinct()
    }
    left -= wrote
    if left:
        from app.models.property import Stay

        left -= {
            g
            for (g,) in db.query(Stay.guest_id)
            .filter(Stay.tenant_id == tenant_id, Stay.guest_id.in_(list(left)), Stay.status != "cancelled")
            .distinct()
        }
    if not left:
        return []

    from app.models.pipeline_stage import PipelineStage

    inquiries = (
        db.query(Inquiry.id, Inquiry.guest_id, Inquiry.assigned_to, PipelineStage.is_closed_won, Inquiry.created_at)
        .outerjoin(PipelineStage, PipelineStage.id == Inquiry.stage_id)
        .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id.in_(list(left)), Inquiry.folded_into_id.is_(None))
        .order_by(Inquiry.created_at.desc())
        .all()
    )
    left -= {r.guest_id for r in inquiries if r.is_closed_won}
    card: dict[str, tuple] = {}
    for r in inquiries:
        card.setdefault(r.guest_id, r)  # the newest enquiry is the lead card the answer goes through

    people = {
        g.id: g
        for g in db.query(Guest.id, Guest.name, Guest.phone).filter(
            Guest.tenant_id == tenant_id, Guest.id.in_(list(left))
        )
    }
    from app.services.guest_names import real_name

    out = []
    for gid in left:
        inq = card.get(gid)
        if inq is None:
            continue
        newest = by_guest[gid][0]
        if scope_user_id and not (
            any(c.agent_id == scope_user_id for c in by_guest[gid])
            or inq.assigned_to == scope_user_id
            or (inq.assigned_to is None and all(c.agent_id is None for c in by_guest[gid]))
        ):
            continue
        digits = "".join(ch for ch in (people[gid].phone or "") if ch.isdigit())
        out.append(
            {
                "guest_id": gid,
                "inquiry_id": inq.id,
                "name": real_name(people[gid].name),
                "number_end": digits[-4:] or None,
                "direction": _direction(newest),
                "last_call_at": newest.created_at.isoformat() if newest.created_at else None,
                "calls": len(by_guest[gid]),
            }
        )
    out.sort(key=lambda x: x["last_call_at"] or "", reverse=True)
    return out


def for_guest(db: Session, tenant_id: str, guest_id: str) -> dict | None:
    """This one person's question, or None (the lead page)."""
    rows = pending(db, tenant_id, guest_ids=[guest_id])
    return rows[0] if rows else None
