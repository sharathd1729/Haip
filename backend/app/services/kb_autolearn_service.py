"""Knowledge Base Auto-Learning ('Unanswered Questions') service.

Deduplicates repeat guest questions per tenant via `normalized_hash`, increments
`occurrence_count`, pre-fills `suggested_answer` when a human agent replies in
Unified Inbox, and promotes approved answers into active `KnowledgeEntry` rows.
"""
from __future__ import annotations

import hashlib
import re
import uuid
from datetime import datetime, timezone
from typing import Optional

import structlog
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.kb_unanswered import KbUnansweredQuestion
from app.models.knowledge import KnowledgeEntry

log = structlog.get_logger()

VALID_CHANNELS = ("whatsapp", "instagram", "echo_voice", "guest_app", "webchat")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def normalize_question(text: str) -> str:
    """Return canonical lowercase alphanumeric text for deduplication."""
    cleaned = re.sub(r"[^a-z0-9\s]+", " ", (text or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def question_hash(text: str) -> str:
    return hashlib.sha256(normalize_question(text).encode("utf-8")).hexdigest()


def record_unanswered_question(
    db: Session,
    tenant_id: str,
    channel: str,
    question: str,
    *,
    inquiry_id: Optional[str] = None,
    thread_id: Optional[str] = None,
    property_id: Optional[str] = None,
    suggested_answer: Optional[str] = None,
) -> Optional[KbUnansweredQuestion]:
    """Fail-safe capture of an unanswered guest question with per-tenant hash deduplication."""
    raw = (question or "").strip()
    norm = normalize_question(raw)
    if not tenant_id or len(norm) < 4:
        return None

    ch = channel if channel in VALID_CHANNELS else "whatsapp"
    nhash = question_hash(raw)

    try:
        existing = (
            db.query(KbUnansweredQuestion)
            .filter(
                KbUnansweredQuestion.tenant_id == tenant_id,
                KbUnansweredQuestion.normalized_hash == nhash,
                KbUnansweredQuestion.status == "pending",
            )
            .first()
        )
        if existing is not None:
            existing.occurrence_count = (existing.occurrence_count or 1) + 1
            existing.updated_at = _now()
            if inquiry_id and not existing.sample_inquiry_id:
                existing.sample_inquiry_id = inquiry_id
            if thread_id and not existing.sample_thread_id:
                existing.sample_thread_id = thread_id
            if property_id and not existing.property_id:
                existing.property_id = property_id
            if suggested_answer and not existing.suggested_answer:
                existing.suggested_answer = suggested_answer.strip()[:2000]
            db.flush()
            return existing

        row = KbUnansweredQuestion(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            property_id=property_id,
            channel=ch,
            guest_question=raw[:1000],
            normalized_hash=nhash,
            occurrence_count=1,
            sample_inquiry_id=inquiry_id,
            sample_thread_id=thread_id,
            suggested_answer=suggested_answer.strip()[:2000] if suggested_answer else None,
            status="pending",
            created_at=_now(),
            updated_at=_now(),
        )
        db.add(row)
        db.flush()
        return row
    except Exception as exc:  # noqa: BLE001 -- never break live chat/call/guest flows
        log.warning("kb_autolearn_record_failed", tenant_id=tenant_id, channel=ch, error=type(exc).__name__)
        return None


def prefill_suggested_answer(
    db: Session,
    tenant_id: str,
    thread_id: Optional[str],
    reply_text: Optional[str],
) -> int:
    """When a human agent replies in Unified Inbox, store their reply as `suggested_answer`
    for pending unanswered questions originating from that thread."""
    clean = (reply_text or "").strip()
    if not tenant_id or not thread_id or len(clean) < 5:
        return 0
    try:
        rows = (
            db.query(KbUnansweredQuestion)
            .filter(
                KbUnansweredQuestion.tenant_id == tenant_id,
                KbUnansweredQuestion.sample_thread_id == thread_id,
                KbUnansweredQuestion.status == "pending",
                KbUnansweredQuestion.suggested_answer.is_(None),
            )
            .all()
        )
        for row in rows:
            row.suggested_answer = clean[:2000]
            row.updated_at = _now()
        if rows:
            db.flush()
        return len(rows)
    except Exception as exc:  # noqa: BLE001
        log.warning("kb_autolearn_prefill_failed", tenant_id=tenant_id, error=type(exc).__name__)
        return 0


def approve_unanswered(
    db: Session,
    tenant_id: str,
    item: KbUnansweredQuestion,
    *,
    title: str,
    answer: str,
    category: str = "faq",
    property_id: Optional[str] = None,
    actor_user_id: Optional[str] = None,
) -> KnowledgeEntry:
    """Promote an unanswered question into an approved, active `KnowledgeEntry` & trigger embedding."""
    entry = KnowledgeEntry(
        id=str(uuid.uuid4()),
        tenant_id=tenant_id,
        category=(category or "faq")[:30],
        question=(title or item.guest_question).strip()[:500],
        content=answer.strip(),
        property_id=property_id if property_id is not None else item.property_id,
        source="auto_learn",
        source_ref=f"unanswered:{item.id}",
        priority=1,
        is_active=True,
        review_status="approved",
        embedding_status="pending",
        created_by=actor_user_id,
    )
    db.add(entry)
    db.flush()

    item.status = "approved"
    item.approved_kb_entry_id = entry.id
    item.reviewed_by = actor_user_id
    item.suggested_answer = answer.strip()[:2000]
    item.updated_at = _now()
    db.flush()

    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        action="kb.unanswered_approved",
        target_type="knowledge_entry",
        target_id=entry.id,
        payload={"unanswered_id": item.id, "channel": item.channel, "occurrences": item.occurrence_count},
    )
    return entry


def dismiss_unanswered(
    db: Session,
    tenant_id: str,
    item: KbUnansweredQuestion,
    *,
    actor_user_id: Optional[str] = None,
) -> KbUnansweredQuestion:
    item.status = "dismissed"
    item.reviewed_by = actor_user_id
    item.updated_at = _now()
    db.flush()
    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        action="kb.unanswered_dismissed",
        target_type="kb_unanswered_question",
        target_id=item.id,
        payload={"channel": item.channel},
    )
    return item
