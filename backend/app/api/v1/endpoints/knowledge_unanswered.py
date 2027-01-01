"""Knowledge Base Auto-Learning ('Unanswered Questions') API endpoints.

  GET  /api/v1/kb/unanswered?status=pending
  GET  /api/v1/kb/unanswered/count
  POST /api/v1/kb/unanswered/{item_id}/approve
  POST /api/v1/kb/unanswered/{item_id}/dismiss
"""
from __future__ import annotations

from typing import Optional

import structlog
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.database import get_db
from app.models.kb_unanswered import KbUnansweredQuestion
from app.models.user import User
from app.services import kb_autolearn_service as svc

log = structlog.get_logger()
router = APIRouter(prefix="/kb/unanswered", tags=["kb-autolearn"])


class ApproveUnansweredRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=500)
    answer: str = Field(..., min_length=2, max_length=4000)
    category: str = Field("faq", max_length=30)
    property_id: Optional[str] = None


def _serialize(row: KbUnansweredQuestion) -> dict:
    return {
        "id": row.id,
        "tenant_id": row.tenant_id,
        "property_id": row.property_id,
        "channel": row.channel,
        "guest_question": row.guest_question,
        "occurrence_count": row.occurrence_count,
        "sample_inquiry_id": row.sample_inquiry_id,
        "sample_thread_id": row.sample_thread_id,
        "suggested_answer": row.suggested_answer,
        "status": row.status,
        "approved_kb_entry_id": row.approved_kb_entry_id,
        "reviewed_by": row.reviewed_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


@router.get("/count")
def pending_count(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    cnt = (
        db.query(KbUnansweredQuestion)
        .filter_by(tenant_id=user.tenant_id, status="pending")
        .count()
    )
    return {"pending_count": cnt}


@router.get("")
def list_unanswered(
    status: str = Query("pending", pattern="^(pending|approved|dismissed|all)$"),
    limit: int = Query(100, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(KbUnansweredQuestion).filter_by(tenant_id=user.tenant_id)
    if status != "all":
        q = q.filter(KbUnansweredQuestion.status == status)
    rows = (
        q.order_by(KbUnansweredQuestion.occurrence_count.desc(), KbUnansweredQuestion.updated_at.desc())
        .limit(limit)
        .all()
    )
    pending_cnt = (
        db.query(KbUnansweredQuestion)
        .filter_by(tenant_id=user.tenant_id, status="pending")
        .count()
    )
    return {"items": [_serialize(r) for r in rows], "count": len(rows), "pending_count": pending_cnt}


@router.post("/{item_id}/approve")
def approve_item(
    item_id: str,
    body: ApproveUnansweredRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    item = db.query(KbUnansweredQuestion).filter_by(id=item_id, tenant_id=user.tenant_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="Unanswered question not found.")
    entry = svc.approve_unanswered(
        db,
        user.tenant_id,
        item,
        title=body.title,
        answer=body.answer,
        category=body.category,
        property_id=body.property_id,
        actor_user_id=user.id,
    )
    db.commit()

    # Best-effort async re-index so Echo, WhatsApp & Guest App use it immediately
    try:
        from app.workers.tasks.embed_knowledge import embed_entry
        embed_entry.delay(user.tenant_id, entry.id)
    except Exception as exc:  # noqa: BLE001
        log.warning("kb_autolearn_embed_enqueue_failed", entry_id=entry.id, error=type(exc).__name__)

    return {"item": _serialize(item), "kb_entry_id": entry.id}


@router.post("/{item_id}/dismiss")
def dismiss_item(
    item_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    item = db.query(KbUnansweredQuestion).filter_by(id=item_id, tenant_id=user.tenant_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="Unanswered question not found.")
    svc.dismiss_unanswered(db, user.tenant_id, item, actor_user_id=user.id)
    db.commit()
    return {"item": _serialize(item)}
