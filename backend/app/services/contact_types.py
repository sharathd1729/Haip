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

from sqlalchemy import func, select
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


def not_sales_guest_ids(tenant_id: str):
    """SELECT of the people a person marked as not a sale: ``X.guest_id.notin_(not_sales_guest_ids(t))``."""
    return select(Guest.id).where(Guest.tenant_id == tenant_id, Guest.contact_type.in_(NOT_SALES))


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
    elif lead_types.PARTNER in types or marketing:
        pick = (PARTNER, "An enquiry is in a collaboration stage" if marketing else "An enquiry is marked Partner")
    elif lead_types.B2B in types:
        pick = (TRAVEL_AGENT, "An enquiry is marked B2B / trade")
    else:
        from app.services.work_queue_service import _latest_inbound_previews

        last = _latest_inbound_previews(db, tenant_id, [guest.id], full=True).get(guest.id)
        if contact_noise.is_business(last):
            pick = (VENDOR, "Their last message reads like a business broadcast")
    if pick is None or pick[0] == (guest.contact_type or GUEST) or pick[0] == guest.contact_type_dismissed:
        return None
    return {"type": pick[0], "label": LABELS[pick[0]], "reason": pick[1]}


def view(db: Session, tenant_id: str, guest: Guest) -> dict:
    return {"contact_type": guest.contact_type or GUEST, "contact_type_suggestion": suggestion(db, tenant_id, guest)}


def set_type(db: Session, user: User, guest: Guest, contact_type: str) -> Guest:
    if contact_type not in CONTACT_TYPES:
        raise ContactTypeError(422, "Contact type must be guest, travel_agent, partner_collab, vendor or other.")
    before = guest.contact_type or GUEST
    if before != contact_type:
        guest.contact_type = contact_type
        from app.core.audit import append_audit

        append_audit(
            db,
            tenant_id=user.tenant_id,
            action="guest.contact_type_changed",
            actor_user_id=user.id,
            target_type="guest",
            target_id=guest.id,
            payload={"before": before, "after": contact_type},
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
