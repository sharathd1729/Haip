"""Reports area (spec 3.6): Calls & team and AI Concierge tabs. Shapes and helpers come from reports_area_service.

Calls & team composes calls_summary (the Calls page numbers), impact_metrics.missed_calls (calls.missed_returned) and the Business
Overview agent table (the per-agent scorecard). A viewer without users.read sees only their own row and their rank.

AI Concierge counts per CONVERSATION, from the AI drafts the bot wrote in the period (Message.is_ai_generated, outbound):
  involved           conversations with at least one AI draft in the period
  answered by AI     of those, conversations where the AI sent at least one reply itself and no person wrote or approved one
  handed to a person conversations where a person wrote a reply or approved / edited an AI draft in the period
  left unanswered    conversations whose latest guest message (an hour or more ago) has no reply that went out after it
  held back          drafts the AI did not send itself because it flagged a reason (ai_needs_human_reason), by reason
  knowledge used     distinct knowledge entries given to the AI (channel_metadata["kb"]["hits"], recorded since 4 Nov 2026)
Not available (said so on screen): whether the guest's question was truly settled (there is no resolution flag), guest
satisfaction, and bookings the AI alone made.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.call import Call
from app.models.conversation import Message, MessageDirection
from app.models.guest import Guest
from app.models.user import User
from app.services import calls_summary, impact_metrics
from app.services.ai_draft_expiry import is_expired
from app.services.business_overview_common import Params
from app.services.business_overview_extras import agent_table
from app.services.kpi_metrics import as_datetime
from app.services.reports_area_service import link, metric, period

COACH_BELOW = 60  # the QA report's heuristic "fail" line (catalogue section 10: 80/60 thresholds)
COACH_LIMIT = 15
DRAFT_CAP = 20_000
UNANSWERED_AFTER = timedelta(hours=1)


def _calls_href(p: Params, **extra) -> str:
    return link("/dashboard/calls", **{"from": p.d_from, "to": p.d_to, "agent": p.scope_user_id, **extra})


def _scorecard(db: Session, p: Params, viewer_id: str, tenant_wide: bool) -> dict:
    """Every agent's row (managers) or the viewer's own row and rank (everyone else), with last period's activity beside it."""
    whole = Params(**{**p.__dict__, "scope_user_id": None, "tenant_wide": True})
    prev_whole = Params(
        **{**whole.__dict__, "d_from": p.prev_from, "d_to": p.prev_to, "start": p.prev_start, "end": p.prev_end}
    )
    rows = agent_table(db, whole) or []
    prev = {r["agent_id"]: r for r in (agent_table(db, prev_whole) or [])}
    keys = (
        "leads",
        "bookings",
        "calls_answered",
        "calls_missed",
        "messages_sent",
        "followups_completed",
        "avg_call_score",
    )
    for r in rows:
        r["previous"] = {k: prev.get(r["agent_id"], {}).get(k) for k in keys}
        r["href"] = link("/dashboard/leads", **{"from": p.d_from, "to": p.d_to, "owner": r["agent_id"]})
    by = "bookings" if p.can_bookings else "leads"
    ranked = sorted([r for r in rows if r["agent_id"]], key=lambda r: (-(r.get(by) or 0), -(r.get("leads") or 0)))
    if tenant_wide:
        return {"rows": rows, "rank_by": by, "scope": "workspace"}
    mine = [r for r in rows if r["agent_id"] == viewer_id]
    rank = next((i + 1 for i, r in enumerate(ranked) if r["agent_id"] == viewer_id), None)
    return {"rows": mine, "rank": rank, "of": len(ranked), "rank_by": by, "scope": "own"}


def _coaching(db: Session, p: Params) -> list[dict]:
    """The lowest-scored calls of the period (below COACH_BELOW), worst first: the calls worth a listen together."""
    q = db.query(Call.id, Call.created_at, Call.ai_score, Call.agent_id, Call.guest_id).filter(
        Call.tenant_id == p.tid,
        Call.is_sample.is_(False),
        Call.ai_score.isnot(None),
        Call.ai_score < COACH_BELOW,
        Call.created_at >= as_datetime(p.start),
        Call.created_at <= as_datetime(p.end),
    )
    if p.scope_user_id:
        q = q.filter(Call.agent_id == p.scope_user_id)
    rows = q.order_by(Call.ai_score.asc()).limit(COACH_LIMIT).all()
    names = dict(db.query(User.id, User.name).filter(User.tenant_id == p.tid).all())
    guests = (
        dict(
            db.query(Guest.id, Guest.name)
            .filter(Guest.tenant_id == p.tid, Guest.id.in_([r[4] for r in rows if r[4]]))
            .all()
        )
        if rows
        else {}
    )
    return [
        {
            "call_id": cid,
            "at": at.isoformat() if at else None,
            "score": round(float(score), 1),
            "agent": names.get(aid) or "Unassigned",
            "guest": guests.get(gid) or "Unknown caller",
            "href": f"/dashboard/calls/{cid}",
        }
        for cid, at, score, aid, gid in rows
    ]


def calls_team(db: Session, p: Params, tenant, *, viewer_id: str, tenant_wide: bool, can_qa: bool) -> dict:
    agent = p.scope_user_id
    cur = calls_summary.summary(db, tenant, as_datetime(p.start), as_datetime(p.end), agent_id=agent)
    prev = calls_summary.summary(db, tenant, as_datetime(p.prev_start), as_datetime(p.prev_end), agent_id=agent)
    miss, miss_prev = (
        impact_metrics.missed_calls(db, p.tid, p.start, p.end, agent_id=agent),
        impact_metrics.missed_calls(db, p.tid, p.prev_start, p.prev_end, agent_id=agent),
    )
    metrics = [
        metric(
            "calls.total",
            "Calls",
            cur["total"],
            prev["total"],
            "count",
            _calls_href(p),
            "Inbound and outbound calls in the period",
        ),
        metric(
            "calls.answer_rate",
            "Answer rate",
            cur["answer_rate"],
            prev["answer_rate"],
            "pct",
            _calls_href(p, tab="incoming"),
            "(incoming - missed) / incoming",
        ),
        metric(
            "calls.missed",
            "Missed",
            cur["missed"],
            prev["missed"],
            "count",
            _calls_href(p, tab="callback"),
            "Incoming calls nobody answered",
            lower_is_better=True,
        ),
        metric(
            "calls.recovered_24h",
            "Recovered in 24 h",
            miss["recovered_24h_pct"],
            miss_prev["recovered_24h_pct"],
            "pct",
            _calls_href(p, tab="callback"),
            f"{miss['recovered_24h']} of {miss['missed']} missed calls got a callback that reached the guest within 24 h",
        ),
        metric(
            "calls.talk_time",
            "Talk time",
            cur["talk_seconds"],
            prev["talk_seconds"],
            "seconds",
            _calls_href(p),
            f"Total length of {cur['answered']} answered calls",
        ),
        metric(
            "calls.avg_length",
            "Average call",
            cur["avg_answered_seconds"],
            prev["avg_answered_seconds"],
            "seconds",
            _calls_href(p),
            "Average length of an answered call",
        ),
    ]
    if can_qa:
        metrics.append(
            metric(
                "calls.qa_score",
                "QA score",
                cur["avg_qa_score"],
                prev["avg_qa_score"],
                "score",
                _calls_href(p),
                "Average AI quality score of the period's scored calls",
            )
        )
    return {
        "period": period(p),
        "scope": "own" if agent else "workspace",
        "metrics": metrics,
        "scorecard": _scorecard(db, p, viewer_id, tenant_wide),
        "coaching": _coaching(db, p) if can_qa else None,
        "export": "calls",
    }


# ── AI Concierge ─────────────────────────────────────────────────────────────────────────────────────────────


def reason_group(reason: str) -> list[str]:
    """Split a stored held-back reason ("a; b: detail") into short groups so counts add up ("price leak", "escalation")."""
    out = []
    for part in (reason or "").split("; "):
        part = re.sub(r"['\"].*", "", re.sub(r"\(.*", "", part.strip()))
        if part:
            out.append(part.split(":")[0].strip()[:70] or "unspecified")
    return out


def _utc(dt: datetime | None) -> datetime | None:
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=UTC)


def _concierge_counts(db: Session, tid: str, start, end, now: datetime) -> dict:
    start, end = as_datetime(start), as_datetime(end)
    drafts = (
        db.query(Message)
        .filter(
            Message.tenant_id == tid,
            Message.is_ai_generated.is_(True),
            Message.direction == MessageDirection.OUTBOUND,
            Message.created_at >= start,
            Message.created_at <= end,
        )
        .limit(DRAFT_CAP + 1)
        .all()
    )
    truncated = len(drafts) > DRAFT_CAP
    drafts = drafts[:DRAFT_CAP]
    involved = {m.conversation_id for m in drafts}
    auto = {m.conversation_id for m in drafts if m.sent_autonomously}
    person = {m.conversation_id for m in drafts if not m.sent_autonomously and m.was_approved is True}
    if involved:
        person |= {
            c
            for (c,) in db.query(Message.conversation_id)
            .filter(
                Message.tenant_id == tid,
                Message.conversation_id.in_(list(involved)),
                Message.direction == MessageDirection.OUTBOUND,
                Message.sender_id.isnot(None),
                Message.is_internal.is_(False),
                Message.is_ai_generated.isnot(True),
                Message.created_at >= start,
                Message.created_at <= end,
            )
            .distinct()
        }
    unanswered = set()
    if involved:
        last_in = dict(
            db.query(Message.conversation_id, func.max(Message.created_at))
            .filter(
                Message.tenant_id == tid,
                Message.conversation_id.in_(list(involved)),
                Message.direction == MessageDirection.INBOUND,
            )
            .group_by(Message.conversation_id)
            .all()
        )
        outs = defaultdict(list)
        since = min((v for v in last_in.values() if v), default=start)
        for m in (
            db.query(Message)
            .filter(
                Message.tenant_id == tid,
                Message.conversation_id.in_(list(involved)),
                Message.direction == MessageDirection.OUTBOUND,
                Message.is_internal.is_(False),
                Message.created_at >= since,
            )
            .all()
        ):
            if (m.sent_autonomously or not m.is_ai_generated or m.was_approved) and impact_metrics._went_out(m):
                outs[m.conversation_id].append(_utc(m.created_at))
        for cid, at in last_in.items():
            at = _utc(at)
            if at and at <= now - UNANSWERED_AFTER and not any(o and o >= at for o in outs[cid]):
                unanswered.add(cid)
    held = [m for m in drafts if not m.sent_autonomously and m.ai_needs_human_reason]
    reasons = Counter(g for m in held for g in reason_group(m.ai_needs_human_reason))
    kb_used, kb_status = Counter(), Counter()
    for m in drafts:
        kb = (m.channel_metadata or {}).get("kb")
        if isinstance(kb, dict):
            kb_status[kb.get("status") or "unknown"] += 1
            kb_used.update(h.get("id") for h in kb.get("hits") or [] if isinstance(h, dict) and h.get("id"))
    return {
        "drafts": len(drafts),
        "truncated": truncated,
        "involved": len(involved),
        "answered_by_ai": len(auto - person),
        "handed_to_person": len(person & involved),
        "unanswered": len(unanswered),
        "held_back": len(held),
        "waiting_review": sum(1 for m in drafts if not m.sent_autonomously and m.was_approved is None),
        "expired": sum(1 for m in drafts if is_expired(m)),
        "reasons": reasons,
        "kb_used": kb_used,
        "kb_status": kb_status,
    }


def _rate(part: int, whole: int) -> float | None:
    return round(part / whole * 100, 1) if whole else None


def concierge(db: Session, p: Params, now: datetime | None = None) -> dict:
    from app.models.knowledge import KnowledgeEntry

    now = _utc(now) or datetime.now(UTC)
    cur = _concierge_counts(db, p.tid, p.start, p.end, now)
    prev = _concierge_counts(db, p.tid, p.prev_start, p.prev_end, now)
    inbox = link("/dashboard/inbox", ch="ai")
    top = cur["kb_used"].most_common(8)
    names = (
        dict(
            db.query(KnowledgeEntry.id, KnowledgeEntry.question)
            .filter(KnowledgeEntry.tenant_id == p.tid, KnowledgeEntry.id.in_([k for k, _ in top]))
            .all()
        )
        if top
        else {}
    )
    return {
        "period": period(p),
        "metrics": [
            metric(
                "ai.involved",
                "Chats the AI joined",
                cur["involved"],
                prev["involved"],
                "count",
                inbox,
                "Conversations with at least one AI draft in the period",
            ),
            metric(
                "ai.answered_alone",
                "Answered by the AI alone",
                _rate(cur["answered_by_ai"], cur["involved"]),
                _rate(prev["answered_by_ai"], prev["involved"]),
                "pct",
                inbox,
                f"{cur['answered_by_ai']} chats where the AI replied itself and no person wrote or approved a reply",
            ),
            metric(
                "ai.handed_to_person",
                "Handed to a person",
                cur["handed_to_person"],
                prev["handed_to_person"],
                "count",
                inbox,
                "Chats where a person wrote a reply or approved an AI draft",
            ),
            metric(
                "ai.unanswered",
                "Left unanswered",
                cur["unanswered"],
                prev["unanswered"],
                "count",
                inbox,
                "Chats whose latest guest message (an hour or more ago) got no reply",
                lower_is_better=True,
            ),
            metric(
                "ai.held_back",
                "Replies held back",
                cur["held_back"],
                prev["held_back"],
                "count",
                inbox,
                "Drafts the AI did not send itself because it flagged a reason",
                lower_is_better=True,
            ),
            metric(
                "ai.kb_entries_used",
                "Knowledge entries used",
                len(cur["kb_used"]),
                len(prev["kb_used"]),
                "count",
                "/dashboard/settings/knowledge",
                "Different knowledge entries given to the AI for its drafts",
            ),
        ],
        "held_back_reasons": [{"reason": r, "count": n} for r, n in cur["reasons"].most_common(8)],
        "knowledge": [{"id": k, "question": names.get(k) or "Untitled entry", "count": n} for k, n in top],
        "knowledge_search": dict(cur["kb_status"]),
        "waiting_review": cur["waiting_review"],
        "expired": cur["expired"],
        "truncated": cur["truncated"],
        "not_available": [
            "Whether the guest's question was settled (HAIP has no resolution flag)",
            "Guest satisfaction",
            "Bookings the AI made on its own",
        ],
    }
