"""The Calls page summary numbers, shared with Reports > Calls & team (one definition, catalogue section 10 "Calls page summary").

  answer rate     (inbound - missed) / inbound, missed = call_status_service.is_missed_call
  answered        not missed and duration > 0, all directions (the average and total talk time use these)
  open missed     missed, not called back (recovered_by_call_id) and not dismissed
  QA              mean ai_score of the calls in the period

Only calls of the workspace's CURRENT IVR provider count (history from a disconnected provider is hidden, D-15 view rule).
``agent_id`` narrows to one person's calls (an agent's own view).
"""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

from app.models.call import Call
from app.services import call_status_service


def _dir(call: Call) -> str:
    return call.direction.value if hasattr(call.direction, "value") else str(call.direction)


def _avg_score(rows) -> Optional[float]:
    scores = [float(c.ai_score) for c in rows if c.ai_score]
    return round(sum(scores) / len(scores), 1) if scores else None


def base_query(db: Session, tenant, agent_id: Optional[str] = None):
    q = db.query(Call).filter(Call.tenant_id == tenant.id)
    if tenant.ivr_provider:
        q = q.filter(Call.shown_for(tenant.ivr_provider))
    if agent_id:
        q = q.filter(Call.agent_id == agent_id)
    return q


def summary(db: Session, tenant, start: datetime, end: datetime, *, agent_id: Optional[str] = None,
            prev_start: Optional[datetime] = None, prev_end: Optional[datetime] = None) -> dict:
    base = base_query(db, tenant, agent_id)
    calls = base.filter(Call.created_at >= start, Call.created_at <= end).all()
    inbound = [c for c in calls if _dir(c) == "inbound"]
    outbound = [c for c in calls if _dir(c) == "outbound"]
    missed = [c for c in inbound if call_status_service.is_missed_call(c)]
    open_missed = [c for c in missed if not c.recovered_by_call_id and not c.callback_dismissed_at]
    answered = [c for c in calls if not call_status_service.is_missed_call(c) and (c.duration_seconds or 0) > 0]
    talk = sum(c.duration_seconds or 0 for c in answered)
    avg_qa = _avg_score(calls)
    prev_qa = None
    if prev_start is not None and prev_end is not None:
        prev_qa = _avg_score(base.filter(Call.created_at >= prev_start, Call.created_at < prev_end).all())
    oldest = min((c.created_at for c in open_missed if c.created_at), default=None)
    return {
        "total": len(calls),
        "inbound": len(inbound),
        "outbound": len(outbound),
        "missed": len(missed),
        "missed_not_called_back": len(open_missed),
        "oldest_missed_at": oldest.isoformat() if oldest else None,
        "answered": len(answered),
        "answer_rate": round(100 * (len(inbound) - len(missed)) / len(inbound)) if inbound else None,
        "avg_answered_seconds": round(talk / len(answered)) if answered else None,
        "talk_seconds": talk,
        "avg_qa_score": avg_qa,
        "avg_qa_change": round(avg_qa - prev_qa, 1) if avg_qa is not None and prev_qa is not None else None,
    }
