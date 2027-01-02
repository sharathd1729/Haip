"""Celery Event Bus, Resume Poller, Scheduled Sweeps & Async AI Prompt-to-Playbook for HAIP Playbooks.

All tasks are explicitly routed to queue `default` in `celery_app.py`.
`dispatch_playbook_event(...)` is strictly fail-safe & non-blocking.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import structlog
from celery import shared_task
from sqlalchemy.exc import IntegrityError

from app.core.database import SessionLocal, set_tenant_context
from app.models.playbook import HaipPlaybookRun as PlaybookRun
from app.models.playbook import Playbook
from app.models.property import Stay
from app.schemas.playbooks import ACTION_TYPES, LOGIC_TYPES, TRIGGER_TYPES
from app.services import playbook_engine as engine

log = structlog.get_logger()
std_log = logging.getLogger(__name__)

JOB_TTL_SECONDS = 900
_JOB_KEY = "playbooks_ai:job:{tenant_id}:{job_id}"
_MEM_JOBS: dict[str, tuple[float, dict[str, Any]]] = {}

AI_SYSTEM_PROMPT = f"""You are a hospitality workflow architect building a HAIP Playbook JSON graph.
Return ONLY valid JSON (no markdown fences) with this exact shape:
{{
  "name": "Short clear playbook name",
  "description": "1-line plain English summary",
  "category": "sales" | "retention" | "guest_experience" | "operations" | "loyalty",
  "trigger_type": one of {list(TRIGGER_TYPES)},
  "nodes": [
    {{
      "id": "n1",
      "type": "trigger" | {list(LOGIC_TYPES)} | "action",
      "position": {{"x": number, "y": number}},
      "data": {{
        "label": "Short title",
        "trigger_type": only for trigger nodes,
        "action_name": only for action nodes (must be one of {list(ACTION_TYPES)}),
        "config": {{}}
      }}
    }}
  ],
  "edges": [
    {{"id": "e1", "source": "n1", "target": "n2", "sourceHandle": null or "yes" or "no", "label": null or "Yes" or "No"}}
  ]
}}
Rules:
- EXACTLY 1 trigger node (type="trigger").
- NO cycles / loops. Max 25 nodes.
- Lay out nodes vertically with ~120px y-spacing starting at x=320, y=20.
"""


def _redis():
    try:
        from app.core import cache

        return cache._client()
    except Exception:
        return None


def save_ai_job(tenant_id: str, job_id: str, payload: dict[str, Any]) -> None:
    key = _JOB_KEY.format(tenant_id=tenant_id, job_id=job_id)
    r = _redis()
    if r is not None:
        try:
            r.setex(key, JOB_TTL_SECONDS, json.dumps(payload, default=str))
            return
        except Exception:
            pass
    _MEM_JOBS[key] = (time.time() + JOB_TTL_SECONDS, payload)


def get_ai_job(tenant_id: str, job_id: str) -> dict[str, Any] | None:
    key = _JOB_KEY.format(tenant_id=tenant_id, job_id=job_id)
    r = _redis()
    if r is not None:
        try:
            raw = r.get(key)
            if raw:
                return json.loads(raw)
        except Exception:
            pass
    hit = _MEM_JOBS.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    return None


def new_ai_job(tenant_id: str, prompt: str) -> str:
    job_id = uuid.uuid4().hex
    save_ai_job(tenant_id, job_id, {"job_id": job_id, "status": "pending", "prompt": prompt})
    return job_id


def _now() -> datetime:
    return datetime.now(UTC)


def dispatch_playbook_event(
    tenant_id: str | None,
    event_type: str,
    entity_type: str,
    entity_id: str | None,
    payload: dict[str, Any] | None = None,
    *,
    event_id: str | None = None,
) -> bool:
    """Fire-and-forget enqueue of a playbook trigger event. Never raises."""
    if not tenant_id or not event_type or not entity_id:
        return False
    eid = event_id or f"{event_type}:{entity_id}:{uuid.uuid4().hex[:10]}"
    try:
        on_event.delay(tenant_id, event_type, entity_type, entity_id, payload or {}, eid)
        return True
    except Exception as exc:  # noqa: BLE001 -- never break live webhook/reply/booking paths
        log.warning(
            "playbook_event_enqueue_failed", tenant_id=tenant_id, event_type=event_type, error=type(exc).__name__
        )
        return False


def process_event_sync(
    db,
    tenant_id: str,
    event_type: str,
    entity_type: str,
    entity_id: str,
    payload: dict[str, Any] | None = None,
    event_id: str | None = None,
) -> dict[str, Any]:
    """Process one event synchronously inside `db` (shared by Celery task and tests)."""
    set_tenant_context(db, tenant_id)
    cancelled = engine.cancel_runs_for_event(db, tenant_id, entity_id, event_type)

    active = (
        db.query(Playbook)
        .filter(
            Playbook.tenant_id == tenant_id,
            Playbook.trigger_type == event_type,
            Playbook.is_active.is_(True),
        )
        .all()
    )
    started = 0
    deduped = 0
    eid = event_id or f"{event_type}:{entity_id}:default"
    for pb in active:
        if not engine.trigger_matches_filters(pb.trigger_filters_json or {}, payload or {}):
            continue
        idem_key = f"{pb.id}:{entity_id}:{eid}"[:200]
        exists = db.query(PlaybookRun.id).filter_by(tenant_id=tenant_id, idempotency_key=idem_key).first()
        if exists:
            deduped += 1
            continue
        run = PlaybookRun(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            playbook_id=pb.id,
            entity_type=entity_type,
            entity_id=entity_id,
            idempotency_key=idem_key,
            status="running",
            context_json=dict(payload or {}),
            step_count=0,
            started_at=_now(),
        )
        try:
            with db.begin_nested():
                db.add(run)
                db.flush()
        except IntegrityError:
            deduped += 1
            continue
        engine.execute_run(db, pb, run)
        started += 1

    return {"ok": True, "cancelled": cancelled, "started": started, "deduped": deduped}


@shared_task(name="playbooks.on_event")
def on_event(
    tenant_id: str,
    event_type: str,
    entity_type: str,
    entity_id: str,
    payload: dict[str, Any],
    event_id: str,
) -> dict[str, Any]:
    db = SessionLocal()
    try:
        res = process_event_sync(db, tenant_id, event_type, entity_type, entity_id, payload, event_id)
        db.commit()
        return res
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        log.warning("playbook_on_event_failed", tenant_id=tenant_id, event_type=event_type, error=type(exc).__name__)
        return {"ok": False, "error": type(exc).__name__}
    finally:
        db.close()


def resume_due_runs_sync(db, *, limit: int = 50) -> dict[str, Any]:
    """Claim and resume due `waiting` runs using `FOR UPDATE SKIP LOCKED` on PostgreSQL."""
    now = _now()
    q = (
        db.query(PlaybookRun)
        .filter(PlaybookRun.status == "waiting", PlaybookRun.next_run_at <= now)
        .order_by(PlaybookRun.next_run_at.asc())
        .limit(limit)
    )
    if db.bind and db.bind.dialect.name == "postgresql":
        q = q.with_for_update(skip_locked=True)
    due = q.all()
    resumed = 0
    for run in due:
        set_tenant_context(db, run.tenant_id)
        pb = db.query(Playbook).filter_by(id=run.playbook_id, tenant_id=run.tenant_id).first()
        if not pb or not pb.is_active:
            run.status = "cancelled"
            run.cancel_reason = "playbook_paused_or_deleted"
            run.next_run_at = None
            run.completed_at = now
            continue
        run.status = "running"
        run.next_run_at = None
        engine.execute_run(db, pb, run, start_node_id=run.current_node_id)
        resumed += 1
    db.flush()
    return {"ok": True, "claimed": len(due), "resumed": resumed}


@shared_task(name="playbooks.resume_due_runs")
def resume_due_runs() -> dict[str, Any]:
    db = SessionLocal()
    try:
        res = resume_due_runs_sync(db)
        db.commit()
        return res
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        log.warning("playbook_resume_due_failed", error=type(exc).__name__)
        return {"ok": False, "error": type(exc).__name__}
    finally:
        db.close()


@shared_task(name="playbooks.sweep_checkin_checkout")
def sweep_checkin_checkout() -> dict[str, Any]:
    """Hourly sweep emitting `checkin.upcoming` (tomorrow) & `checkout.completed` (today)."""
    db = SessionLocal()
    emitted = 0
    try:
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        today = date.today().isoformat()
        upcoming = db.query(Stay).filter(Stay.check_in == tomorrow, Stay.status == "confirmed").limit(200).all()
        for stay in upcoming:
            dispatch_playbook_event(
                stay.tenant_id,
                "checkin.upcoming",
                "booking",
                stay.id,
                {"check_in": tomorrow, "stay_id": stay.id},
                event_id=f"checkin:{stay.id}:{tomorrow}",
            )
            emitted += 1
        checked_out = db.query(Stay).filter(Stay.check_out == today, Stay.status == "checked_out").limit(200).all()
        for stay in checked_out:
            dispatch_playbook_event(
                stay.tenant_id,
                "checkout.completed",
                "booking",
                stay.id,
                {"check_out": today, "stay_id": stay.id},
                event_id=f"checkout:{stay.id}:{today}",
            )
            emitted += 1
        return {"ok": True, "emitted": emitted}
    except Exception as exc:  # noqa: BLE001
        log.warning("playbook_sweep_failed", error=type(exc).__name__)
        return {"ok": False, "error": type(exc).__name__}
    finally:
        db.close()


def _extract_json(raw: str) -> dict[str, Any]:
    txt = (raw or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    s, e = txt.find("{"), txt.rfind("}")
    if s == -1 or e <= s:
        raise ValueError("Model did not return JSON.")
    return json.loads(txt[s : e + 1])


def _call_playbook_llm(tenant_id: str, prompt: str) -> dict[str, Any]:
    from app.adapters.llm import get_llm

    llm = get_llm("playbook_generate", tenant_id=tenant_id)
    resp = asyncio.run(llm.complete(system_prompt=AI_SYSTEM_PROMPT, user_message=prompt, max_tokens=2000))
    text = resp.get("content", "") if isinstance(resp, dict) else str(resp)
    return _extract_json(text)


@shared_task(name="playbooks.prompt_generate")
def prompt_generate_task(job_id: str, tenant_id: str, prompt: str, actor_id: str | None = None) -> dict[str, Any]:
    """Generate a validated Draft playbook from a natural-language description (never auto-activates)."""
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        spec = _call_playbook_llm(tenant_id, prompt)
        graph = {"nodes": spec.get("nodes") or [], "edges": spec.get("edges") or []}
        errors = engine.validate_graph(graph)
        if errors:
            raise ValueError("; ".join(errors))
        trigger_type = str(spec.get("trigger_type") or "lead.created")
        if trigger_type not in TRIGGER_TYPES:
            trigger_type = "lead.created"

        pb = Playbook(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            name=str(spec.get("name") or "AI Generated Playbook")[:160],
            description=str(spec.get("description") or prompt)[:1000],
            category=str(spec.get("category") or "sales")[:60],
            is_active=False,  # Always draft until human reviews & activates!
            trigger_type=trigger_type,
            trigger_filters_json={},
            graph_json=graph,
            version=1,
            created_by=actor_id,
        )
        db.add(pb)
        db.commit()
        payload = {"job_id": job_id, "status": "ready", "playbook_id": pb.id, "name": pb.name}
        save_ai_job(tenant_id, job_id, payload)
        return payload
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        std_log.warning("playbook_prompt_generate_failed tenant=%s err=%s", tenant_id, exc)
        payload = {"job_id": job_id, "status": "failed", "error": str(exc)[:240] or "Could not generate playbook."}
        save_ai_job(tenant_id, job_id, payload)
        return payload
    finally:
        db.close()
