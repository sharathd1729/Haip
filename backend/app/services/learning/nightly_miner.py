"""Nightly self-learning KB miner: deterministic ($0, no LLM) proposals for the knowledge base, from the last 24 h.

Four sources: questions a person answered in chat, QA score corrections, repeated win/loss reasons, repeated resolved ops
causes. Every text goes through pii_redactor.redact(). Entries are inserted as KnowledgeEntry(source="mined",
review_status="pending"): invisible to RAG until a person approves them in Settings > Learning. ``source_ref`` is the dedup
key across nights and after dismissals; at most DAILY_CAP new entries per workspace per 24 h. The caller commits.
"""
from __future__ import annotations

import re
import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.conversation import Message, MessageDirection
from app.models.inquiry import Inquiry
from app.models.knowledge import KnowledgeEntry
from app.models.ops import OpsItem
from app.models.score import CallScore
from app.models.tenant import Tenant
from app.services.learning import settings as learning_settings
from app.services.pii_redactor import redact

WINDOW = timedelta(hours=24)
DAILY_CAP = 10
SOURCE = "mined"
MIN_REPEATS = 2
_HUMAN = ("human",)  # Message.sender_kind of a person's own send


def _clean(text: Optional[str], limit: int) -> str:
    return re.sub(r"\s+", " ", redact((text or "").strip())).strip()[:limit]


def _enabled(db: Session, tenant: Tenant) -> bool:
    return bool(tenant.is_active) and not learning_settings.get(tenant).paused


def _existing_refs(db: Session, tenant_id: str) -> set[str]:
    rows = db.query(KnowledgeEntry.source_ref).filter(
        KnowledgeEntry.tenant_id == tenant_id, KnowledgeEntry.source == SOURCE, KnowledgeEntry.source_ref.isnot(None)
    )
    return {r[0] for r in rows}


def _remaining_cap(db: Session, tenant_id: str, now: datetime) -> int:
    n = db.query(KnowledgeEntry).filter(
        KnowledgeEntry.tenant_id == tenant_id, KnowledgeEntry.source == SOURCE, KnowledgeEntry.created_at >= now - WINDOW
    ).count()
    return max(0, DAILY_CAP - n)


def _mine_resolved_chats(db: Session, tenant_id: str, since: datetime) -> list[dict]:
    inbound = (
        db.query(Message)
        .filter(Message.tenant_id == tenant_id, Message.direction == MessageDirection.INBOUND, Message.created_at >= since,
                Message.body.like("%?%"))
        .order_by(Message.created_at.asc())
        .limit(200)
        .all()
    )
    out = []
    for q in inbound:
        a = (
            db.query(Message)
            .filter(Message.tenant_id == tenant_id, Message.conversation_id == q.conversation_id,
                    Message.direction == MessageDirection.OUTBOUND, Message.sender_kind.in_(_HUMAN), Message.created_at > q.created_at,
                    or_(Message.is_internal.is_(False), Message.is_internal.is_(None)))
            .order_by(Message.created_at.asc())
            .first()
        )
        if a is None:
            continue
        qt, at = _clean(q.body, 500), _clean(a.body, 1500)
        if len(qt) < 12 or len(at) < 20:
            continue
        out.append({"source_ref": f"chat_q:{q.conversation_id}:{q.id}", "category": "faq", "question": qt, "content": at})
    return out


def _mine_qa_overrides(db: Session, tenant_id: str, since: datetime) -> list[dict]:
    rows = db.query(CallScore).filter(
        CallScore.tenant_id == tenant_id, CallScore.is_overridden.is_(True), CallScore.updated_at >= since,
        CallScore.override_reason.isnot(None),
    )
    out = []
    for s in rows:
        reason = _clean(s.override_reason, 1000)
        if len(reason) >= 15:
            out.append({"source_ref": f"qa_override:{s.id}", "category": "policy",
                        "question": "Quality check correction from call review", "content": reason})
    return out


def _mine_win_loss(db: Session, tenant_id: str, since: datetime) -> list[dict]:
    rows = db.query(Inquiry).filter(Inquiry.tenant_id == tenant_id, Inquiry.updated_at >= since,
                                    Inquiry.outcome_reason.isnot(None)).all()
    groups: dict[str, list[str]] = defaultdict(list)
    for i in rows:
        groups[i.outcome_reason].append(_clean(i.outcome_reason_note, 200))
    out = []
    for reason, notes in groups.items():
        if len(notes) < MIN_REPEATS:
            continue
        snippets = [n for n in notes if n][:3]
        content = f"{len(notes)} leads gave this reason in the last day." + "".join(f"\n- {n}" for n in snippets)
        out.append({"source_ref": f"outcome:{reason}:{since.date().isoformat()}", "category": "faq",
                    "question": f"How should we handle '{reason.replace('_', ' ')}' objections?", "content": content})
    return out


def _mine_ops_causes(db: Session, tenant_id: str, since: datetime) -> list[dict]:
    rows = db.query(OpsItem).filter(OpsItem.tenant_id == tenant_id, OpsItem.status == "resolved",
                                    OpsItem.resolved_at >= since, OpsItem.cause.isnot(None), OpsItem.source != "test").all()
    groups: dict[str, list[OpsItem]] = defaultdict(list)
    for it in rows:
        groups[it.cause].append(it)
    out = []
    for cause, items in groups.items():
        if len(items) < MIN_REPEATS:
            continue
        cats = sorted({i.category for i in items if i.category})
        notes = [n for n in (_clean(i.summary, 200) for i in items) if n][:3]
        content = f"{len(items)} tickets resolved with this cause in the last day."
        if cats:
            content += f" Categories: {', '.join(cats)}."
        content += "".join(f"\n- {n}" for n in notes)
        out.append({"source_ref": f"ops_cause:{cause}:{since.date().isoformat()}", "category": "policy",
                    "question": f"Recurring issue: {cause.replace('_', ' ')}", "content": content})
    return out


def mine_tenant(db: Session, tenant: Tenant, *, now: Optional[datetime] = None) -> dict:
    now = now or datetime.now(timezone.utc)
    if not _enabled(db, tenant):
        return {"status": "skipped", "reason": "disabled", "created": 0}
    cap = _remaining_cap(db, tenant.id, now)
    if cap == 0:
        return {"status": "skipped", "reason": "daily_cap", "created": 0}
    since = now - WINDOW
    miners = (("chat", _mine_resolved_chats), ("qa", _mine_qa_overrides), ("win_loss", _mine_win_loss), ("ops", _mine_ops_causes))
    seen, dupes, picked = _existing_refs(db, tenant.id), 0, []
    for name, fn in miners:
        for c in fn(db, tenant.id, since):
            if c["source_ref"] in seen:
                dupes += 1
            elif len(picked) < cap:
                seen.add(c["source_ref"])
                picked.append((name, c))
    for _, c in picked:
        db.add(KnowledgeEntry(id=str(uuid.uuid4()), tenant_id=tenant.id, source=SOURCE, review_status="pending",
                              is_active=True, embedding_status="pending", property_id=None, **c))
    db.flush()
    created = len(picked)
    if created:
        append_audit(db, tenant_id=tenant.id, action="learning.nightly_mined", target_type="tenant", target_id=tenant.id,
                     payload={"created": created, "cap_left": cap - created, "skipped_dupes": dupes,
                              "sources": sorted({n for n, _ in picked})})
    return {"status": "ok", "created": created, "skipped_dupes": dupes, "cap_left": cap - created}
