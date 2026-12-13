"""Take one team & office number off the leads: the shared step behind "Not a lead" (endpoints/team_numbers.py) and the
cleanup of older calls (scripts/team_calls_cleanup.py).

Every call with the number is deleted, from the Calls app and, unless ``ivr=False``, the office line (IVR; the CUSTOMER side
only, mobile_call_forget.phone_system_calls_with_number), with recordings, transcripts and scores. A person known only from
those calls is erased whole (DPDP erasure). Anyone else (a chat, a booking, other calls) keeps their record but leaves the
leads: their enquiries are typed vendor and the person "Vendor" (label supplier) or "Other" (colleague, office), unless
someone already typed them as not a sale. Never run IVR deletion for an office line: old IVR rows that stored the office line
as the caller would take real guest calls with them (``is_office_line``).

The caller audits the run, commits, THEN deletes the returned files (media_storage.delete_tenant_objects).
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.user import User
from app.services import contact_types, mobile_call_forget, team_numbers
from app.services.lead_types import VENDOR


def is_office_line(db: Session, tenant_id: str, e164: str) -> bool:
    return e164 in team_numbers.office_lines(db, tenant_id)


def _calls(db: Session, tenant_id: str, e164: str, ivr: bool) -> tuple[list[str], list[str]]:
    """(Calls-app ivr_call_ids, IVR call ids) with this number."""
    app_ids = mobile_call_forget.calls_with_number(db, tenant_id, e164)
    ivr_ids = mobile_call_forget.phone_system_calls_with_number(db, tenant_id, e164) if ivr else []
    return app_ids, ivr_ids


def preview(db: Session, tenant_id: str, e164: str, *, ivr: bool = True) -> dict:
    """Read-only: {"calls_app", "ivr_calls", "calls", "people" (would be erased), "kept"}."""
    app_ids, ivr_ids = _calls(db, tenant_id, e164, ivr)
    out = mobile_call_forget.preview(db, tenant_id, app_ids, ivr_ids)
    return {
        "calls_app": len(app_ids),
        "ivr_calls": len(ivr_ids),
        "calls": out["calls"],
        "people": out["people"],
        "kept": len(out["kept_guests"]),
    }


def forget_number(
    db: Session, tenant_id: str, e164: str, label: str, *, actor: User | None = None, ivr: bool = True
) -> dict:
    """Delete the number's calls and take the people who stay off the leads (module docstring). Flushes; returns
    {"calls_app", "ivr_calls", "calls", "people" (erased), "kept", "files"}."""
    app_ids, ivr_ids = _calls(db, tenant_id, e164, ivr)
    out = mobile_call_forget.delete_calls(db, tenant_id, app_ids, ivr_ids)
    person_type = contact_types.VENDOR if label == "supplier" else contact_types.OTHER
    for guest in (
        db.query(Guest)
        .filter(Guest.tenant_id == tenant_id, Guest.id.in_(out["kept_guests"] or ["-"]), Guest.is_deleted.is_(False))
        .all()
    ):
        db.query(Inquiry).filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == guest.id).update(
            {Inquiry.lead_type: VENDOR}, synchronize_session=False
        )
        if (guest.contact_type or contact_types.GUEST) not in contact_types.SALES:
            continue
        if actor is not None:
            contact_types.set_type(db, actor, guest, person_type)  # audited guest.contact_type_changed
        else:  # the cleanup script: no person, same audit row with the actor named in the payload
            before = guest.contact_type or contact_types.GUEST
            guest.contact_type = person_type
            append_audit(
                db,
                tenant_id=tenant_id,
                action="guest.contact_type_changed",
                target_type="guest",
                target_id=guest.id,
                payload={"before": before, "after": person_type, "actor": "script", "reason": "team_number"},
            )
    db.flush()
    return {
        "calls_app": len(app_ids),
        "ivr_calls": len(ivr_ids),
        "calls": out["calls"],
        "people": out["people"],
        "kept": len(out["kept_guests"]),
        "files": out["files"],
    }
