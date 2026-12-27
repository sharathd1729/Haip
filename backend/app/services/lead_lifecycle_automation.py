"""Event-driven AI CRM stage progression (Phase 2).

Extends HAIP's existing `pipeline_stages` catalog and `inquiry_service._apply_stage_by_id` — zero duplicate
stage tables. Rules:
  * first_reply / call_answered         -> Contacted
  * quote_sent / booking_link_clicked   -> Qualified / Quoted
  * booking_confirmed / payment_confirmed -> Booked (closed-won)
  * no_response                         -> Follow-Up
  * explicit_decline                    -> Lost (closed-lost)

Safety invariants:
  * NEVER silently overwrites a manual human stage override (except confirmed payment/booking -> Booked).
  * NEVER moves backward from a closed-won (Booked) stage.
  * Logs every transition on InquiryStageLog with `changed_by="ai"` (or human actor), timestamp, and reason.
"""
from __future__ import annotations

from typing import Optional

from sqlalchemy.orm import Session

from app.models.inquiry import Inquiry
from app.models.inquiry_360 import InquiryStageLog
from app.models.pipeline_stage import PipelineStage

_AUTOMATED_ACTORS = frozenset({"system", "ai", "autopilot", "echo", "ai_sales_agent", "haip", "playbook"})

EVENT_STAGE_KEYS: dict[str, tuple[str, ...]] = {
    "first_reply": ("contacted", "responding", "engaged", "active"),
    "call_answered": ("contacted", "responding", "engaged", "active"),
    "quote_sent": ("quoted", "proposal_sent", "qualified", "active"),
    "booking_link_clicked": ("quoted", "proposal_sent", "qualified", "active"),
    "no_response": ("follow_up", "followup", "rnr", "nurture"),
    "booking_confirmed": ("booked", "sold", "won"),
    "payment_confirmed": ("booked", "sold", "won"),
    "explicit_decline": ("lost", "closed_lost"),
}

EVENT_REASONS: dict[str, str] = {
    "first_reply": "Auto-advanced after first AI/human reply",
    "call_answered": "Auto-advanced after answered Echo/staff call",
    "quote_sent": "Auto-advanced after tariff/proposal sent",
    "booking_link_clicked": "Auto-advanced after guest clicked booking link",
    "no_response": "Auto-advanced to follow-up due to no response",
    "booking_confirmed": "Auto-advanced on confirmed booking",
    "payment_confirmed": "Auto-advanced on confirmed payment",
    "explicit_decline": "Auto-advanced after explicit decline",
}


def human_overrode_stage(db: Session, tenant_id: str, inquiry_id: str) -> bool:
    """Return True if the latest stage transition was made manually by a human staff member."""
    latest = (
        db.query(InquiryStageLog)
        .filter_by(tenant_id=tenant_id, inquiry_id=inquiry_id)
        .order_by(InquiryStageLog.changed_at.desc())
        .first()
    )
    if not latest or not latest.changed_by:
        return False
    low = latest.changed_by.strip().lower()
    if low in _AUTOMATED_ACTORS or low.startswith("ai:") or low.startswith("ai_"):
        return False
    return True


def _resolve_target_stage(stages: list[PipelineStage], event: str) -> Optional[PipelineStage]:
    if event in ("booking_confirmed", "payment_confirmed"):
        won = next((s for s in stages if s.is_closed_won), None)
        if won:
            return won
    if event == "explicit_decline":
        lost = next((s for s in stages if s.is_closed_lost), None)
        if lost:
            return lost
    wanted = EVENT_STAGE_KEYS.get(event, ())
    for key in wanted:
        match = next((s for s in stages if (s.key or "").lower() == key), None)
        if match:
            return match
    # Fallback for contact/quote: pick first open valid stage
    if event in ("first_reply", "call_answered", "quote_sent", "booking_link_clicked"):
        return next(
            (s for s in stages if (s.category or "valid") == "valid" and not s.is_closed_won and not s.is_closed_lost),
            None,
        )
    return None


def advance_stage_if_eligible(
    db: Session,
    inquiry: Inquiry,
    *,
    event: str,
    reason: Optional[str] = None,
    actor: str = "ai",
) -> Optional[PipelineStage]:
    """Advance `inquiry` to the stage matching `event` if eligible. Returns the new stage or None."""
    from app.services import inquiry_service as inq_svc

    if event not in EVENT_STAGE_KEYS:
        return None
    stages = (
        db.query(PipelineStage)
        .filter_by(tenant_id=inquiry.tenant_id)
        .order_by(PipelineStage.order.asc())
        .all()
    )
    if not stages:
        return None
    current = next((s for s in stages if s.id == inquiry.stage_id), None)
    if current is None:
        current = next((s for s in stages if s.is_default_entry), stages[0])
    # Never move backward from Booked (closed-won).
    if current.is_closed_won:
        return None

    target = _resolve_target_stage(stages, event)
    if target is None or target.id == current.id:
        return None

    # Never silently overwrite a manual human override (only confirmed booking/payment may override).
    if event not in ("booking_confirmed", "payment_confirmed") and human_overrode_stage(db, inquiry.tenant_id, inquiry.id):
        return None

    # Don't move backwards in pipeline order for non-terminal forward events.
    if event in ("first_reply", "call_answered", "quote_sent", "booking_link_clicked"):
        if (target.order or 0) < (current.order or 0) and not current.is_default_entry:
            return None

    inq_svc._apply_stage_by_id(
        db,
        inquiry,
        current,
        target,
        actor_user_id=actor,
        reason=reason or EVENT_REASONS[event],
    )
    return target
