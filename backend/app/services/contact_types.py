"""Contact type: who a PERSON is to the business (migration 225; Leads restructure, spec 3.3 / CRM reference section 1).

  guest           a traveller (default; NULL in the column means never set = guest)
  travel_agent    a travel agent / trade buyer; still sales
  partner_collab  a creator, collaboration or barter partner
  vendor          another business selling to us, an advert, a broadcast
  other           anyone else who is not a sale (staff, family, wrong number)

Only ``SALES`` types count in lead metrics (lead_metrics.people, kpi_metrics.lead_filters), the work queue
(work_queue_service._drop_noise) and the Leads sales views (lead_list_extras). Kept apart from the per-enquiry
``inquiries.lead_type`` (lead_types.py), which still decides whether one ENQUIRY is a guest enquiry.

A person sets it (``set_type``, audited ``guest.contact_type_changed`` with before/after). HAIP only SUGGESTS (``suggestion``),
read from signals it already has, no LLM call: an enquiry typed vendor / partner / b2b, a lead parked in a marketing
(collaboration) stage, or a last message that reads like a business broadcast (contact_noise). A suggestion is never written into
the column; ``dismiss`` remembers the waved-away value so the same chip does not come back. The caller commits.
"""

from __future__ import annotations

import re

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models.guest import Guest
from app.models.user import User

GUEST, TRAVEL_AGENT, PARTNER, VENDOR, OTHER = "guest", "travel_agent", "partner_collab", "vendor", "other"
CONTACT_TYPES = (GUEST, TRAVEL_AGENT, PARTNER, VENDOR, OTHER)
SALES = (GUEST, TRAVEL_AGENT)
NOT_SALES = (PARTNER, VENDOR, OTHER)
LABELS = {GUEST: "Guest", TRAVEL_AGENT: "Travel agent", PARTNER: "Partner / collab", VENDOR: "Vendor", OTHER: "Other"}


class ContactTypeError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def is_sales_sql(column):
    """A NULL type is a guest."""
    return func.coalesce(column, GUEST).in_(SALES)


HIDDEN = (VENDOR, OTHER)  # never shown anywhere in Leads (owner, Dec 2026); partners keep their own tab


def hidden_guest_ids(tenant_id: str):
    """SELECT of the people marked vendor / other, and of those the lead check still holds (lead_check: nobody talked yet, or
    HAIP has not read it): not leads, so no Leads view, count or report has them. The Inbox and Calls still show them."""
    return select(Guest.id).where(
        Guest.tenant_id == tenant_id, or_(Guest.contact_type.in_(HIDDEN), Guest.lead_hold.isnot(None))
    )


def real_lead_sql(tenant_id: str, model=None) -> list:
    """Filter conditions that leave out vendor / other people and enquiries typed vendor (another business's auto-reply):
    not leads in any list, count, report or dashboard. ``model`` defaults to Inquiry (pass an alias when needed)."""
    from app.models.inquiry import Inquiry

    m = model or Inquiry
    return [or_(m.guest_id.is_(None), m.guest_id.notin_(hidden_guest_ids(tenant_id))),
            or_(m.lead_type.is_(None), m.lead_type != VENDOR)]


def not_sales_guest_ids(tenant_id: str):
    """SELECT of the people who are not a sale, or not a lead yet (lead_check): ``X.guest_id.notin_(not_sales_guest_ids(t))``."""
    return select(Guest.id).where(
        Guest.tenant_id == tenant_id, or_(Guest.contact_type.in_(NOT_SALES), Guest.lead_hold.isnot(None))
    )


def suggestion(db: Session, tenant_id: str, guest: Guest) -> dict | None:
    """{type, label, reason} when the signals point away from what is set now, else None."""
    from app.models.inquiry import Inquiry
    from app.models.pipeline_stage import PipelineStage
    from app.services import contact_noise, lead_types

    rows = (
        db.query(Inquiry.lead_type, PipelineStage.category)
        .outerjoin(PipelineStage, PipelineStage.id == Inquiry.stage_id)
        .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == guest.id)
        .all()
    )
    types = {t or lead_types.GUEST for t, _ in rows}
    marketing = any(cat == "marketing" for _, cat in rows)
    pick = None
    if lead_types.VENDOR in types:
        pick = (VENDOR, "An enquiry is marked as another business")
    elif contact_noise.is_business(_last_text(db, tenant_id, guest.id)):
        # before B2B: a shop's welcome text says "resellers" too (Rajbanni was suggested as a travel agent)
        pick = (VENDOR, "Their last message reads like a business auto-reply")
    elif lead_types.PARTNER in types or marketing:
        pick = (PARTNER, "An enquiry is in a collaboration stage" if marketing else "An enquiry is marked Partner")
    elif lead_types.B2B in types:
        pick = (TRAVEL_AGENT, "An enquiry is marked B2B / trade")
    if pick is None:
        from app.services import contact_kind   # the AI guest check's answer (no extra AI call; contact_kind.py)

        pick = contact_kind.suggestion(db, tenant_id, guest)
    if pick is None or pick[0] == (guest.contact_type or GUEST) or pick[0] == guest.contact_type_dismissed:
        return None
    return {"type": pick[0], "label": LABELS[pick[0]], "reason": pick[1]}


_PLACEHOLDER = re.compile(r"^\[[^\]]+\]$")


def _last_text(db: Session, tenant_id: str, guest_id: str) -> str | None:
    """The guest's latest inbound message with real words. A placeholder ("[template]", "[ig_post]") is skipped: on Instagram a
    guest's ad tap or shared post arrives as "[template]", which once made 78 Rathaa guests look like vendors."""
    from app.models.conversation import Conversation, Message, MessageDirection

    bodies = (
        db.query(Message.body)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .filter(Conversation.tenant_id == tenant_id, Conversation.guest_id == guest_id,
                Message.direction == MessageDirection.INBOUND, Message.body.isnot(None))
        .order_by(Message.created_at.desc())
        .limit(10)
        .all()
    )
    return next((b.strip() for (b,) in bodies if b.strip() and not _PLACEHOLDER.match(b.strip())), None)


def view(db: Session, tenant_id: str, guest: Guest) -> dict:
    from app.services import contact_kind

    return {"contact_type": guest.contact_type or GUEST, "contact_type_suggestion": suggestion(db, tenant_id, guest),
            "contact_type_ai": contact_kind.note(db, tenant_id, guest)}


def set_type(db: Session, user: User, guest: Guest, contact_type: str) -> Guest:
    if contact_type not in CONTACT_TYPES:
        raise ContactTypeError(422, "Contact type must be guest, travel_agent, partner_collab, vendor or other.")
    before = guest.contact_type or GUEST
    # Never set (NULL) reads as a guest, but a person saying "this is a guest" is still a decision: it is stored, so the AI
    # guest check leaves the person alone and "Is this a lead?" (call_lead_check) stops asking (owner, 14 Dec 2026).
    if guest.contact_type != contact_type:
        guest.contact_type = contact_type
        if contact_type in SALES and guest.lead_hold:   # "this is a guest": counted from the day their number arrived
            from app.services import lead_check

            lead_check.release(guest, guest.lead_held_at)
        from app.core.audit import append_audit

        append_audit(
            db,
            tenant_id=user.tenant_id,
            action="guest.contact_type_changed",
            actor_user_id=user.id,
            target_type="guest",
            target_id=guest.id,
            payload={"before": before, "after": contact_type, **({"confirmed": True} if before == contact_type else {})},
        )
    return guest


def dismiss(db: Session, user: User, guest: Guest, suggested: str) -> Guest:
    if suggested not in CONTACT_TYPES:
        raise ContactTypeError(422, "Unknown contact type.")
    guest.contact_type_dismissed = suggested
    from app.core.audit import append_audit

    append_audit(
        db,
        tenant_id=user.tenant_id,
        action="guest.contact_type_suggestion_dismissed",
        actor_user_id=user.id,
        target_type="guest",
        target_id=guest.id,
        payload={"suggested": suggested},
    )
    return guest
