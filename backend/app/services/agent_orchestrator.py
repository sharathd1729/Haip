"""Four domain agents (sales, ops, concierge, marketing_web), each held to its Automation gear (services/automation_gears.py).
manual = blocked, suggest = only surface what waits for approval, autopilot = run the module's own idempotent entry point.
Nothing is stored here: runs are read back from the ``agent_orchestrator.tick`` audit rows. The caller commits."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.audit_event import AuditEvent
from app.models.tenant import Tenant
from app.services import automation_gears
from app.services.chief import approvals as chief_approvals

ACTION = "agent_orchestrator.tick"
AGENTS = {
    "sales": ("Sales agent", "lead_autopilot", ("lead_autopilot", "executive")),
    "ops": ("Ops agent", "ops_auto_work", ("guest_compensation", "addon_order", "ops_extra")),
    "concierge": ("Concierge agent", "concierge_replies", ("knowledge", "learning")),
    "marketing_web": ("Marketing & Web agent", "marketing_agency", ("marketing",)),
}


def _gears(db: Session, tenant: Tenant) -> dict[str, str]:
    return {g["key"]: g["gear"] for g in automation_gears.read_gears(db, tenant)["gears"]}


def _pending_counts(db: Session, tenant: Tenant, caps) -> Counter:
    return Counter(i["source"] for i in chief_approvals.pending(db, tenant, caps=caps))


def status(db: Session, tenant: Tenant, *, caps: set[str] | None = None) -> dict:
    gears, counts = _gears(db, tenant), _pending_counts(db, tenant, caps)
    since = datetime.now(timezone.utc) - timedelta(hours=24)
    runs: dict[str, list] = {k: [] for k in AGENTS}
    for ev in (db.query(AuditEvent).filter(AuditEvent.tenant_id == tenant.id, AuditEvent.action == ACTION,
                                           AuditEvent.created_at >= since).order_by(AuditEvent.created_at.desc())):
        agent = (ev.payload or {}).get("agent")
        if agent in runs:
            runs[agent].append(ev)
    out = []
    for key, (label, gear_key, sources) in AGENTS.items():
        last = runs[key][0] if runs[key] else None
        out.append({"key": key, "label": label, "gear_key": gear_key, "gear": gears.get(gear_key, "manual"),
                    "pending_approvals": sum(counts[s] for s in sources), "runs_24h": len(runs[key]),
                    "last_run_at": last.created_at.isoformat() if last else None,
                    "last_outcome": (last.payload or {}).get("outcome") if last else None})
    return {"agents": out}


def _audit(db: Session, tenant: Tenant, actor: str | None, agent: str, gear: str, outcome: str, detail: dict) -> None:
    append_audit(db, tenant_id=tenant.id, actor_user_id=actor, action=ACTION, target_type="tenant", target_id=tenant.id,
                 payload={"agent": agent, "gear": gear, "outcome": outcome, "detail": detail})


def _dispatch(db: Session, tenant: Tenant, agent: str, actor: str | None) -> tuple[str, dict]:
    if agent == "sales":
        from app.services import lead_autopilot_service
        return "ran", {"decisions": lead_autopilot_service.sweep_tenant(db, tenant.id)}
    if agent == "ops":
        from app.services import ops_follow, ops_jobs
        return "ran", {"files": ops_follow.sync_all_files(db, tenant.id), "jobs": ops_jobs.sync_tenant_jobs(db, tenant.id)}
    if agent == "concierge":
        from app.services import ops_auto_messages
        return "ran", {"messages": ops_auto_messages.run_tenant(db, tenant.id)}
    from app.services import marketing_agency_run as run
    if not run.module_enabled(db, tenant.id):
        return "skipped", {"reason": "module_off"}
    if run.running(db, tenant.id) is not None:
        return "skipped", {"reason": "already_running"}
    task = run.start_run(db, tenant.id, trigger="orchestrator", actor_id=actor)
    return "ran", {"run_id": getattr(task, "run_id", None)}


def tick(db: Session, tenant: Tenant, agent: str, *, actor_user_id: str | None = None, dry_run: bool = False) -> dict:
    if agent not in AGENTS:
        raise LookupError(f"Unknown agent: {agent}")
    _, gear_key, sources = AGENTS[agent]
    gear = _gears(db, tenant).get(gear_key, "manual")
    if gear == "manual":
        _audit(db, tenant, actor_user_id, agent, gear, "blocked_manual", {})
        return {"agent": agent, "gear": gear, "outcome": "blocked_manual", "detail": {}}
    if gear == "suggest":
        n = sum(_pending_counts(db, tenant, None)[s] for s in sources)
        _audit(db, tenant, actor_user_id, agent, gear, "suggested", {"pending_approvals": n})
        return {"agent": agent, "gear": gear, "outcome": "suggested", "pending_approvals": n}
    if dry_run:
        _audit(db, tenant, actor_user_id, agent, gear, "dry_run", {})
        return {"agent": agent, "gear": gear, "outcome": "dry_run", "detail": {}}
    outcome, detail = _dispatch(db, tenant, agent, actor_user_id)
    _audit(db, tenant, actor_user_id, agent, gear, outcome, detail)
    return {"agent": agent, "gear": gear, "outcome": outcome, "detail": detail}
