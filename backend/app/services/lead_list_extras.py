"""The Leads list's lead type, "came from" and human-review bits (CRM reporting, 22 Oct 2026), kept out of leads_service.py.

  apply_filters   ?lead_type=guest,b2b,... and ?came_from=paid|organic|unknown (lead_paid.filter_sql)
  decorate        per card: lead_type, came_from (lead_paid.classify, batched for the page), the validation review with
                  the reviewer's name, and ``validity`` (lead_validity.view: the rule's answer + reasons/notes and the
                  EFFECTIVE validity, a person's review first). A failure here never breaks the list (the caller logs it).
  ?validity=      valid | invalid (effective) | not_reviewed (no person's review)
  ?people=        leads (default) = only real leads: the person shared a usable phone (guests.lead_identified_at) and is not
                  another business (lead_type vendor, unless ?lead_type asks for it); all = every enquiry incl. plain DMs.
                  Rathaa, Dec 2026: the list held 2,336 cards, most of them Instagram DMs with no number.
"""
from __future__ import annotations

from typing import Optional

from sqlalchemy.orm import Session

from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.user import User
from app.services import lead_paid, lead_review_service, lead_types, lead_validity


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


def apply_filters(db: Session, q, tenant_id: str, lead_type: Optional[str] = None, came_from: Optional[str] = None,
                  model=Inquiry, validity: Optional[str] = None, people: Optional[str] = None):
    types = parse_types(lead_type)
    if people == "leads":   # the endpoint defaults to it (check_people); direct service callers see every enquiry
        q = q.filter(model.guest_id.in_(db.query(Guest.id).filter(Guest.tenant_id == tenant_id,
                                                                  Guest.lead_identified_at.isnot(None))))
        if lead_types.VENDOR not in types:
            q = q.filter((model.lead_type.is_(None)) | (model.lead_type != lead_types.VENDOR))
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
