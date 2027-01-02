"""Authenticated API endpoints for HAIP Playbooks — native multi-tenant workflow engine.

GET    /api/v1/playbooks/templates
POST   /api/v1/playbooks/from-template/{template_key}
POST   /api/v1/playbooks/prompt-generate                (202 + job_id)
GET    /api/v1/playbooks/prompt-generate/{job_id}
GET    /api/v1/playbooks/runs/{run_id}/logs
GET    /api/v1/playbooks
POST   /api/v1/playbooks
GET    /api/v1/playbooks/{playbook_id}
PUT    /api/v1/playbooks/{playbook_id}
DELETE /api/v1/playbooks/{playbook_id}
POST   /api/v1/playbooks/{playbook_id}/toggle
POST   /api/v1/playbooks/{playbook_id}/simulate
GET    /api/v1/playbooks/{playbook_id}/runs
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.database import get_db
from app.models.playbook import HaipPlaybookRun as PlaybookRun
from app.models.playbook import Playbook, PlaybookStepLog
from app.models.user import User
from app.schemas.playbooks import (
    PlaybookCreateRequest,
    PlaybookPromptGenerateRequest,
    PlaybookSimulateRequest,
    PlaybookUpdateRequest,
)
from app.services import playbook_engine as engine
from app.services import playbook_templates as templates
from app.services.authz_service import require_capability
from app.workers.tasks import playbooks as pb_tasks

router = APIRouter(prefix="/playbooks", tags=["playbooks"])


def _playbook_or_404(db: Session, tenant_id: str, playbook_id: str) -> Playbook:
    pb = db.query(Playbook).filter_by(id=playbook_id, tenant_id=tenant_id).first()
    if pb is None:
        raise HTTPException(status_code=404, detail="Playbook not found.")
    return pb


def _serialize_playbook(pb: Playbook, stats: dict | None = None) -> dict:
    return {
        "id": pb.id,
        "tenant_id": pb.tenant_id,
        "name": pb.name,
        "description": pb.description or "",
        "category": pb.category,
        "is_active": bool(pb.is_active),
        "trigger_type": pb.trigger_type,
        "trigger_filters": pb.trigger_filters_json or {},
        "graph": pb.graph_json or {"nodes": [], "edges": []},
        "version": pb.version,
        "created_at": pb.created_at.isoformat() if pb.created_at else None,
        "updated_at": pb.updated_at.isoformat() if pb.updated_at else None,
        "stats": stats or {"runs_30d": 0, "waiting_runs": 0, "completed_runs": 0, "completion_rate": 0},
    }


def _serialize_run(r: PlaybookRun) -> dict:
    return {
        "id": r.id,
        "playbook_id": r.playbook_id,
        "entity_type": r.entity_type,
        "entity_id": r.entity_id,
        "status": r.status,
        "current_node_id": r.current_node_id,
        "next_run_at": r.next_run_at.isoformat() if r.next_run_at else None,
        "step_count": r.step_count,
        "cancel_reason": r.cancel_reason,
        "started_at": r.started_at.isoformat() if r.started_at else None,
        "completed_at": r.completed_at.isoformat() if r.completed_at else None,
    }


def _serialize_log(entry: PlaybookStepLog) -> dict:
    return {
        "id": entry.id,
        "run_id": entry.run_id,
        "playbook_id": entry.playbook_id,
        "node_id": entry.node_id,
        "node_type": entry.node_type,
        "action_name": entry.action_name,
        "status": entry.status,
        "input": entry.input_json or {},
        "output": entry.output_json or {},
        "error_message": entry.error_message,
        "executed_at": entry.executed_at.isoformat() if entry.executed_at else None,
    }


# ── Static sub-paths BEFORE /{playbook_id} ───────────────────────────────────


@router.get("/templates")
def get_templates(user: User = Depends(get_current_user)):
    items = templates.list_templates()
    return {"items": items, "count": len(items)}


@router.post("/from-template/{template_key}", status_code=201)
def clone_template(
    template_key: str,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    tpl = templates.get_template(template_key)
    if tpl is None:
        raise HTTPException(status_code=404, detail="Template not found.")
    pb = Playbook(
        id=str(uuid.uuid4()),
        tenant_id=user.tenant_id,
        name=tpl["name"],
        description=tpl["description"],
        category=tpl["category"],
        is_active=False,  # Always starts as Draft for human review
        trigger_type=tpl["trigger_type"],
        trigger_filters_json={},
        graph_json=tpl["graph"],
        version=1,
        created_by=user.id,
    )
    db.add(pb)
    db.commit()
    return _serialize_playbook(pb)


@router.post("/prompt-generate", status_code=202)
def prompt_generate(
    body: PlaybookPromptGenerateRequest,
    user: User = Depends(require_capability("settings.manage")),
):
    job_id = pb_tasks.new_ai_job(user.tenant_id, body.prompt)
    pb_tasks.prompt_generate_task.delay(job_id, user.tenant_id, body.prompt, user.id)
    return {"job_id": job_id, "status": "pending"}


@router.get("/prompt-generate/{job_id}")
def prompt_generate_status(
    job_id: str,
    user: User = Depends(require_capability("settings.manage")),
):
    job = pb_tasks.get_ai_job(user.tenant_id, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Playbook generation job not found or expired.")
    return job


@router.get("/runs/{run_id}/logs")
def get_run_logs(
    run_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    run = db.query(PlaybookRun).filter_by(id=run_id, tenant_id=user.tenant_id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Playbook run not found.")
    logs = (
        db.query(PlaybookStepLog)
        .filter_by(run_id=run.id, tenant_id=user.tenant_id)
        .order_by(PlaybookStepLog.executed_at.asc())
        .all()
    )
    return {"run": _serialize_run(run), "logs": [_serialize_log(entry) for entry in logs]}


# ── CRUD ─────────────────────────────────────────────────────────────────────


@router.get("")
def list_playbooks(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = db.query(Playbook).filter_by(tenant_id=user.tenant_id).order_by(Playbook.updated_at.desc()).all()
    cutoff_30d = datetime.now(UTC) - timedelta(days=30)
    stats_map: dict[str, dict] = {}
    if rows:
        pb_ids = [r.id for r in rows]
        counts = (
            db.query(PlaybookRun.playbook_id, PlaybookRun.status, func.count(PlaybookRun.id))
            .filter(
                PlaybookRun.tenant_id == user.tenant_id,
                PlaybookRun.playbook_id.in_(pb_ids),
                PlaybookRun.started_at >= cutoff_30d,
            )
            .group_by(PlaybookRun.playbook_id, PlaybookRun.status)
            .all()
        )
        for pid, st, cnt in counts:
            entry = stats_map.setdefault(
                pid, {"runs_30d": 0, "waiting_runs": 0, "completed_runs": 0, "completion_rate": 0}
            )
            entry["runs_30d"] += cnt
            if st == "waiting":
                entry["waiting_runs"] += cnt
            elif st == "completed":
                entry["completed_runs"] += cnt
        for entry in stats_map.values():
            total = entry["runs_30d"]
            entry["completion_rate"] = round((entry["completed_runs"] / total) * 100) if total else 0

    return {"items": [_serialize_playbook(r, stats_map.get(r.id)) for r in rows], "count": len(rows)}


@router.post("", status_code=201)
def create_playbook(
    body: PlaybookCreateRequest,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    graph_dict = body.graph.model_dump()
    errs = engine.validate_graph(graph_dict)
    if errs:
        raise HTTPException(status_code=422, detail={"code": "invalid_graph", "errors": errs})
    pb = Playbook(
        id=str(uuid.uuid4()),
        tenant_id=user.tenant_id,
        name=body.name.strip(),
        description=body.description or "",
        category=body.category,
        is_active=bool(body.is_active),
        trigger_type=body.trigger_type,
        trigger_filters_json=body.trigger_filters,
        graph_json=graph_dict,
        version=1,
        created_by=user.id,
    )
    db.add(pb)
    db.commit()
    return _serialize_playbook(pb)


@router.get("/{playbook_id}")
def get_playbook(
    playbook_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _serialize_playbook(_playbook_or_404(db, user.tenant_id, playbook_id))


@router.put("/{playbook_id}")
def update_playbook(
    playbook_id: str,
    body: PlaybookUpdateRequest,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    pb = _playbook_or_404(db, user.tenant_id, playbook_id)
    if body.graph is not None:
        graph_dict = body.graph.model_dump()
        errs = engine.validate_graph(graph_dict)
        if errs:
            raise HTTPException(status_code=422, detail={"code": "invalid_graph", "errors": errs})
        pb.graph_json = graph_dict
        pb.version = (pb.version or 1) + 1
    if body.name is not None:
        pb.name = body.name.strip()
    if body.description is not None:
        pb.description = body.description
    if body.category is not None:
        pb.category = body.category
    if body.trigger_type is not None:
        pb.trigger_type = body.trigger_type
    if body.trigger_filters is not None:
        pb.trigger_filters_json = body.trigger_filters
    if body.is_active is not None:
        pb.is_active = bool(body.is_active)
    db.commit()
    return _serialize_playbook(pb)


@router.delete("/{playbook_id}")
def delete_playbook(
    playbook_id: str,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    pb = _playbook_or_404(db, user.tenant_id, playbook_id)
    db.delete(pb)
    db.commit()
    return {"deleted": True, "id": playbook_id}


@router.post("/{playbook_id}/toggle")
def toggle_playbook(
    playbook_id: str,
    user: User = Depends(require_capability("settings.manage")),
    db: Session = Depends(get_db),
):
    pb = _playbook_or_404(db, user.tenant_id, playbook_id)
    pb.is_active = not bool(pb.is_active)
    db.commit()
    return {"id": pb.id, "is_active": bool(pb.is_active)}


@router.post("/{playbook_id}/simulate")
def simulate_playbook(
    playbook_id: str,
    body: PlaybookSimulateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    pb = _playbook_or_404(db, user.tenant_id, playbook_id)
    return engine.simulate_playbook(
        db,
        pb,
        entity_type=body.entity_type,
        entity_id=body.entity_id,
        payload=body.payload,
        simulated_hour_ist=body.simulated_hour_ist,
    )


@router.get("/{playbook_id}/runs")
def list_playbook_runs(
    playbook_id: str,
    status: str | None = Query(None, pattern="^(running|waiting|completed|cancelled|failed)$"),
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _playbook_or_404(db, user.tenant_id, playbook_id)
    q = db.query(PlaybookRun).filter_by(tenant_id=user.tenant_id, playbook_id=playbook_id)
    if status:
        q = q.filter(PlaybookRun.status == status)
    rows = q.order_by(PlaybookRun.started_at.desc()).limit(limit).all()
    return {"items": [_serialize_run(r) for r in rows], "count": len(rows)}
