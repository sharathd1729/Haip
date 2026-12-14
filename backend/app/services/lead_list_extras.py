"""The Leads list's lead type, "came from" and human-review bits (CRM reporting, 22 Oct 2026), kept out of leads_service.py.

  apply_filters   ?lead_type=guest,b2b,... and ?came_from=paid|organic|unknown (lead_paid.filter_sql)
  decorate        per card: lead_type, came_from (lead_paid.classify, batched for the page), the validation review with
                  the reviewer's name, and ``validity`` (lead_validity.view: the rule's answer + reasons/notes and the
                  EFFECTIVE validity, a person's review first). A failure here never breaks the list (the caller logs it).
  ?validity=      valid | invalid (effective) | not_reviewed (no person's review)
  ?people=        leads (default) = only real leads: the person shared a usable phone (guests.lead_identified_at) and is not
                  another business (lead_type vendor, unless ?lead_type asks for it); all = every enquiry incl. plain DMs.
                  Rathaa, Dec 2026: the list held 2,336 cards, most of them Instagram DMs with no number. A person marked
                  partner (contact_types) and partner enquiries are not sales either: the Partners view.
  ?view=          the Leads page's saved views that no older filter covers (Leads restructure, spec 3.3):
                  new       not attended: My day's new leads whom nobody on the team has called either (an agent's
                            unanswered call = attended, a guest's missed call = not; work_queue_service.new_lead_inquiry_ids)
                  attended  every lead EXCEPT those: the stage columns and counts ask for it, so a lead nobody has attended
                            shows once, under New, and joins its stage once a person replies or calls (owner, 14 Dec 2026)
                  booked    booked / past guests: a closed-won stage, or the person holds a booking that was not cancelled
                  business  partners: contact type partner, an enquiry typed partner, or a lead in a marketing
                            (collaboration) stage; phone or not. Vendors / other are in no view at all (apply_filters).
                  Leads / Assigned to me / Unassigned / All people are the default, ?assigned_to= and ?people=all.
  decorate        also: contact_type (the person's) and contact_progress (contact_progress.for_guests, batched).
"""
from __future__ import annotations

from typing import Optional

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.user import User
from app.services import contact_progress, contact_types, lead_paid, lead_review_service, lead_types, lead_validity


def parse_types(value: Optional[str]) -> list[str]:
    """'guest,b2b' -> ['guest', 'b2b']; unknown values raise ValueError (the endpoint answers 422)."""
    types = [t.strip() for t in (value or "").split(",") if t.strip()]
    bad = [t for t in types if t not in lead_types.LEAD_TYPES]
    if bad:
        raise ValueError(f"Unknown lead type: {', '.join(bad)}")
    return types


def check_came_from(value: Optional[str]) -> Optional[str]:
    if value and value not in lead_paid.VALUES:
        raise ValueError("came_from must be paid, organic or unknown")
    return value or None


PEOPLE = ("leads", "all")


def check_people(value: Optional[str]) -> str:
    if value and value not in PEOPLE:
        raise ValueError("people must be leads or all")
    return value or "leads"


VIEWS = ("new", "attended", "booked", "business")


def check_view(value: Optional[str]) -> Optional[str]:
    if value and value not in VIEWS:
        raise ValueError("view must be new, attended, booked or business")
    return value or None


def _apply_view(db: Session, q, tenant_id: str, view: str, model):
    from app.models.pipeline_stage import PipelineStage
    if view == "new":
        from app.services.work_queue_service import new_lead_inquiry_ids
        return q.filter(model.id.in_(list(new_lead_inquiry_ids(db, tenant_id)) or ["-"]))
    if view == "attended":
        from app.services.work_queue_service import new_lead_inquiry_ids
        fresh = list(new_lead_inquiry_ids(db, tenant_id))
        return q.filter(model.id.notin_(fresh)) if fresh else q
    if view == "booked":
        from app.models.property import Stay
        from app.services.kpi_metrics import OCCUPYING_STATUSES
        won = db.query(PipelineStage.id).filter(PipelineStage.tenant_id == tenant_id, PipelineStage.is_closed_won.is_(True))
        stayed = db.query(Stay.guest_id).filter(Stay.tenant_id == tenant_id, Stay.status.in_(list(OCCUPYING_STATUSES)))
        return q.filter(or_(model.stage_id.in_(won), model.guest_id.in_(stayed)))
    marketing = db.query(PipelineStage.id).filter(PipelineStage.tenant_id == tenant_id, PipelineStage.category == "marketing")
    partners = select(Guest.id).where(Guest.tenant_id == tenant_id, Guest.contact_type == contact_types.PARTNER)
    return q.filter(or_(model.guest_id.in_(partners), model.lead_type == lead_types.PARTNER, model.stage_id.in_(marketing)))


def apply_filters(db: Session, q, tenant_id: str, lead_type: Optional[str] = None, came_from: Optional[str] = None,
                  model=Inquiry, validity: Optional[str] = None, people: Optional[str] = None, view: Optional[str] = None):
    types = parse_types(lead_type)
    # Vendors and "other" (another business's auto-reply, a wrong number) are not leads: no Leads view, count or chip lists
    # them (owner, Rathaa Dec 2026). They stay in the Inbox, and a person can set the contact back to Guest.
    q = q.filter(*contact_types.real_lead_sql(tenant_id, model))
    if view:
        q = _apply_view(db, q, tenant_id, check_view(view), model)
    if people == "leads" and view != "business":   # the endpoint defaults to it (check_people); direct service callers see all
        q = q.filter(model.guest_id.in_(db.query(Guest.id).filter(Guest.tenant_id == tenant_id,
                                                                  Guest.lead_identified_at.isnot(None),
                                                                  contact_types.is_sales_sql(Guest.contact_type))))
        for not_sales in (lead_types.VENDOR, lead_types.PARTNER):
            if not_sales not in types:
                q = q.filter((model.lead_type.is_(None)) | (model.lead_type != not_sales))
    if types:
        q = q.filter(model.lead_type.in_(types)) if lead_types.GUEST not in types else \
            q.filter((model.lead_type.in_(types)) | (model.lead_type.is_(None)))
    if check_came_from(came_from):
        q = q.filter(lead_paid.filter_sql(db, tenant_id, came_from))
    if lead_validity.check_value(validity):
        q = q.filter(model.id.in_(list(lead_validity.ids_matching(db, tenant_id, validity)) or ["-"]))
    return q


def decorate(db: Session, tenant_id: str, cards: list, inquiries: list) -> None:
    by_id = {i.id: i for i in inquiries}
    came = lead_paid.classify(db, tenant_id, inquiries)
    reviewers = {i.validated_by for i in inquiries if i.validated_by}
    names = dict(db.query(User.id, User.name).filter(User.tenant_id == tenant_id, User.id.in_(list(reviewers))).all()) if reviewers else {}
    validity = lead_validity.classify_many(db, tenant_id, inquiries)
    for card in cards:
        inq = by_id.get(card.inquiry_id)
        if inq is None:
            continue
        view = lead_review_service.review_out(inq, names)
        card.lead_type = view["lead_type"]
        card.validation = view["validation"] if inq.validation_status else None
        card.came_from = came.get(inq.id, lead_paid.UNKNOWN)
        card.validity = validity.get(inq.id)
        card.guest_location = inq.guest_location
    guests = {i.guest_id: i.guest for i in inquiries if i.guest_id and i.guest is not None}
    progress = contact_progress.for_guest_rows(db, tenant_id, guests.values())
    for card in cards:
        inq = by_id.get(card.inquiry_id)
        g = guests.get(inq.guest_id) if inq is not None else None
        if g is not None:
            card.contact_type = g.contact_type or contact_types.GUEST
            card.contact_progress = progress.get(g.id)
