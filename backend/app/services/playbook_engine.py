"""Safe Graph Validator & Resilient Execution Engine for HAIP Playbooks.

Safety Invariants:
  * Graph validation: exactly 1 trigger node, max 25 nodes, registered types/actions only, NO infinite cycles.
  * Execution hard cap: max 30 steps per run.
  * Restart-safe waits & IST quiet hours (21:00–08:00 IST -> 08:30 AM IST): persists `status="waiting"`
    and `next_run_at` in Postgres — NEVER sleeps inside a Celery worker.
  * Auto-cancellation: `booking.confirmed` or `message.received` cancels active waiting runs with
    `stop_on_booked` or `stop_on_reply` enabled.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models.playbook import HaipPlaybookRun as PlaybookRun
from app.models.playbook import Playbook, PlaybookStepLog
from app.schemas.playbooks import ACTION_TYPES, NODE_CATEGORIES, TRIGGER_TYPES
from app.services import playbook_actions

IST = ZoneInfo("Asia/Kolkata")
MAX_NODES = 25
MAX_STEPS = 30


class GraphValidationError(ValueError):
    """Raised when a playbook graph violates safety or schema invariants."""


def _now() -> datetime:
    return datetime.now(UTC)


def validate_graph(graph: dict[str, Any]) -> list[str]:
    """Return list of validation errors (empty list = valid safe graph)."""
    errors: list[str] = []
    if not isinstance(graph, dict):
        return ["Graph must be an object with 'nodes' and 'edges'."]
    nodes = graph.get("nodes") or []
    edges = graph.get("edges") or []
    if not isinstance(nodes, list) or not isinstance(edges, list):
        return ["Graph 'nodes' and 'edges' must be lists."]
    if len(nodes) > MAX_NODES:
        errors.append(f"Graph has {len(nodes)} nodes; maximum allowed is {MAX_NODES}.")
    if len(nodes) == 0:
        return ["Graph must contain at least 1 trigger node."]

    node_ids: set[str] = set()
    triggers: list[dict[str, Any]] = []
    for n in nodes:
        if not isinstance(n, dict):
            errors.append("Every node must be an object.")
            continue
        nid = str(n.get("id") or "")
        ntype = str(n.get("type") or "")
        data = n.get("data") if isinstance(n.get("data"), dict) else {}
        if not nid:
            errors.append("Node is missing an id.")
            continue
        if nid in node_ids:
            errors.append(f"Duplicate node id '{nid}'.")
        node_ids.add(nid)
        if ntype not in NODE_CATEGORIES:
            errors.append(f"Node '{nid}' has invalid type '{ntype}'.")
        if ntype == "trigger":
            triggers.append(n)
            tt = data.get("trigger_type")
            if tt and tt not in TRIGGER_TYPES:
                errors.append(f"Trigger node '{nid}' has invalid trigger_type '{tt}'.")
        elif ntype == "action":
            an = data.get("action_name")
            if not an or an not in ACTION_TYPES:
                errors.append(f"Action node '{nid}' has invalid action_name '{an}'.")

    if len(triggers) != 1:
        errors.append(f"Graph must have exactly 1 trigger node (found {len(triggers)}).")

    adj: dict[str, list[str]] = {nid: [] for nid in node_ids}
    for e in edges:
        if not isinstance(e, dict):
            errors.append("Every edge must be an object.")
            continue
        src = str(e.get("source") or "")
        tgt = str(e.get("target") or "")
        if src not in node_ids or tgt not in node_ids:
            errors.append(f"Edge '{e.get('id', '')}' references unknown node ('{src}' -> '{tgt}').")
            continue
        if src == tgt:
            errors.append(f"Self-loop detected on node '{src}'.")
        adj[src].append(tgt)

    # DFS cycle detection (0=unvisited, 1=visiting, 2=done)
    state: dict[str, int] = {nid: 0 for nid in node_ids}

    def _has_cycle(u: str) -> bool:
        state[u] = 1
        for v in adj.get(u, []):
            if state[v] == 1:
                return True
            if state[v] == 0 and _has_cycle(v):
                return True
        state[u] = 2
        return False

    for nid in node_ids:
        if state[nid] == 0 and _has_cycle(nid):
            errors.append("Graph contains a cycle (infinite loops are not permitted).")
            break

    return errors


def _get_field(data: dict[str, Any], path: str) -> Any:
    """Resolve dotted field path like 'call.outcome' or 'wants_quote'."""
    if not path:
        return None
    if path in data:
        return data[path]
    cur: Any = data
    for part in path.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def evaluate_condition(context: dict[str, Any], config: dict[str, Any]) -> bool:
    field = str(config.get("field") or "")
    op = str(config.get("operator") or "==")
    expected = config.get("value")
    actual = _get_field(context, field)

    if op == "exists":
        return actual is not None and actual != ""
    if op == "not_exists":
        return actual is None or actual == ""
    if op == "==":
        return (
            str(actual).lower() == str(expected).lower()
            if isinstance(actual, bool) or isinstance(expected, bool)
            else actual == expected
        )
    if op == "!=":
        return actual != expected
    if op == "contains":
        return str(expected or "").lower() in str(actual or "").lower()
    if op == "not_contains":
        return str(expected or "").lower() not in str(actual or "").lower()
    if op == "in":
        items = (
            expected if isinstance(expected, list) else [x.strip() for x in str(expected or "").split(",") if x.strip()]
        )
        return actual in items
    try:
        a_num = float(actual)
        e_num = float(expected)
        if op == ">":
            return a_num > e_num
        if op == ">=":
            return a_num >= e_num
        if op == "<":
            return a_num < e_num
        if op == "<=":
            return a_num <= e_num
    except (TypeError, ValueError):
        return False
    return False


def check_quiet_hours_ist(
    now_utc: datetime,
    *,
    start_hour: int = 21,
    end_hour: int = 8,
    release_hour: int = 8,
    release_minute: int = 30,
    simulated_hour_ist: int | None = None,
) -> tuple[bool, datetime | None]:
    """Return `(is_quiet, next_allowed_utc)` in IST (default 21:00–08:00 -> 08:30 AM IST)."""
    local = now_utc.astimezone(IST)
    hour = simulated_hour_ist if simulated_hour_ist is not None else local.hour

    if start_hour > end_hour:
        in_quiet = hour >= start_hour or hour < end_hour
    else:
        in_quiet = start_hour <= hour < end_hour

    if not in_quiet:
        return False, None

    target_date = local.date() + timedelta(days=1) if hour >= start_hour else local.date()
    release_local = datetime(
        target_date.year,
        target_date.month,
        target_date.day,
        release_hour,
        release_minute,
        0,
        tzinfo=IST,
    )
    return True, release_local.astimezone(UTC)


def _wait_delta(config: dict[str, Any]) -> timedelta:
    amount = max(0, float(config.get("amount") or 0))
    unit = str(config.get("unit") or "minutes").lower()
    if unit.startswith("day"):
        return timedelta(days=amount)
    if unit.startswith("hour"):
        return timedelta(hours=amount)
    return timedelta(minutes=amount)


def _index_graph(
    graph: dict[str, Any],
) -> tuple[dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]], dict[str, Any] | None]:
    nodes = {str(n["id"]): n for n in (graph.get("nodes") or []) if isinstance(n, dict) and n.get("id")}
    edges_from: dict[str, list[dict[str, Any]]] = {nid: [] for nid in nodes}
    for e in graph.get("edges") or []:
        src = str(e.get("source") or "")
        if src in edges_from:
            edges_from[src].append(e)
    trigger = next((n for n in nodes.values() if n.get("type") == "trigger"), None)
    return nodes, edges_from, trigger


def _next_edge(
    edges_from: dict[str, list[dict[str, Any]]], node_id: str, branch: str | None = None
) -> dict[str, Any] | None:
    outs = edges_from.get(node_id) or []
    if not outs:
        return None
    if branch is not None:
        want = "yes" if branch else "no"
        for e in outs:
            h = str(e.get("sourceHandle") or e.get("label") or "").strip().lower()
            if h == want:
                return e
        return None
    return outs[0]


def _log_step(
    db: Session,
    run: PlaybookRun,
    node: dict[str, Any],
    status: str,
    *,
    input_json: dict[str, Any] | None = None,
    output_json: dict[str, Any] | None = None,
    error_message: str | None = None,
) -> None:
    data = node.get("data") or {}
    db.add(
        PlaybookStepLog(
            id=str(uuid.uuid4()),
            tenant_id=run.tenant_id,
            run_id=run.id,
            playbook_id=run.playbook_id,
            node_id=str(node["id"]),
            node_type=str(node.get("type") or ""),
            action_name=data.get("action_name"),
            status=status,
            input_json=input_json or {},
            output_json=output_json or {},
            error_message=error_message,
            executed_at=_now(),
        )
    )


def execute_run(
    db: Session,
    playbook: Playbook,
    run: PlaybookRun,
    *,
    start_node_id: str | None = None,
) -> PlaybookRun:
    """Advance a persisted PlaybookRun until completion, wait/deferral, cancellation, or MAX_STEPS."""
    nodes, edges_from, trigger = _index_graph(playbook.graph_json or {})
    if trigger is None:
        run.status = "failed"
        run.completed_at = _now()
        db.flush()
        return run

    cur_id = start_node_id or run.current_node_id or str(trigger["id"])
    ctx = dict(run.context_json or {})

    while cur_id and cur_id in nodes:
        if run.step_count >= MAX_STEPS:
            run.status = "failed"
            run.cancel_reason = f"max_steps_exceeded ({MAX_STEPS})"
            run.completed_at = _now()
            db.flush()
            return run

        node = nodes[cur_id]
        ntype = str(node.get("type") or "")
        data = node.get("data") if isinstance(node.get("data"), dict) else {}
        cfg = data.get("config") if isinstance(data.get("config"), dict) else {}
        run.current_node_id = cur_id
        run.step_count += 1

        if ntype == "trigger":
            _log_step(db, run, node, "success", output_json={"trigger_type": playbook.trigger_type})
            edge = _next_edge(edges_from, cur_id)
            cur_id = str(edge["target"]) if edge else None
            continue

        if ntype == "wait":
            delta = _wait_delta(cfg)
            edge = _next_edge(edges_from, cur_id)
            next_id = str(edge["target"]) if edge else None
            # Store stop preferences directly on run context for auto-cancellation lookup
            ctx["_stop_on_reply"] = bool(cfg.get("stop_on_reply", False))
            ctx["_stop_on_booked"] = bool(cfg.get("stop_on_booked", False))
            run.context_json = ctx
            flag_modified(run, "context_json")
            run.status = "waiting"
            run.current_node_id = next_id
            run.next_run_at = _now() + delta
            _log_step(
                db,
                run,
                node,
                "deferred",
                input_json=cfg,
                output_json={"next_run_at": run.next_run_at.isoformat(), "resume_node_id": next_id},
            )
            db.flush()
            return run

        if ntype == "quiet_hours":
            is_quiet, next_allowed = check_quiet_hours_ist(
                _now(),
                start_hour=int(cfg.get("start_hour", 21)),
                end_hour=int(cfg.get("end_hour", 8)),
                release_hour=int(cfg.get("release_hour", 8)),
                release_minute=int(cfg.get("release_minute", 30)),
            )
            edge = _next_edge(edges_from, cur_id)
            next_id = str(edge["target"]) if edge else None
            if is_quiet and next_allowed is not None:
                run.status = "waiting"
                run.current_node_id = next_id
                run.next_run_at = next_allowed
                _log_step(
                    db,
                    run,
                    node,
                    "deferred",
                    input_json=cfg,
                    output_json={"reason": "quiet_hours_ist", "next_run_at": next_allowed.isoformat()},
                )
                db.flush()
                return run
            _log_step(db, run, node, "success", output_json={"within_allowed_hours": True})
            cur_id = next_id
            continue

        if ntype == "stop_if":
            if cfg.get("stop_on_booked") and ctx.get("booked"):
                run.status = "cancelled"
                run.cancel_reason = "guest_booked"
                run.completed_at = _now()
                _log_step(db, run, node, "skipped", output_json={"cancelled": True, "reason": "guest_booked"})
                db.flush()
                return run
            if cfg.get("stop_on_reply") and ctx.get("replied"):
                run.status = "cancelled"
                run.cancel_reason = "guest_replied"
                run.completed_at = _now()
                _log_step(db, run, node, "skipped", output_json={"cancelled": True, "reason": "guest_replied"})
                db.flush()
                return run
            _log_step(db, run, node, "success", output_json={"continued": True})
            edge = _next_edge(edges_from, cur_id)
            cur_id = str(edge["target"]) if edge else None
            continue

        if ntype == "condition":
            matched = evaluate_condition(ctx, cfg)
            _log_step(db, run, node, "success", input_json=cfg, output_json={"matched": matched})
            edge = _next_edge(edges_from, cur_id, branch=matched)
            cur_id = str(edge["target"]) if edge else None
            continue

        if ntype == "action":
            action_name = str(data.get("action_name") or "")
            res = playbook_actions.run_action(
                db,
                tenant_id=run.tenant_id,
                action_name=action_name,
                entity_type=run.entity_type,
                entity_id=run.entity_id,
                config=cfg,
                context=ctx,
                dry_run=False,
            )
            _log_step(
                db,
                run,
                node,
                res["status"],
                input_json=cfg,
                output_json=res.get("output") or {},
                error_message=res.get("error"),
            )
            if res["status"] == "failed" and cfg.get("halt_on_error"):
                run.status = "failed"
                run.cancel_reason = res.get("error")
                run.completed_at = _now()
                db.flush()
                return run
            edge = _next_edge(edges_from, cur_id)
            cur_id = str(edge["target"]) if edge else None
            continue

        # Unknown node safeguard
        cur_id = None

    run.status = "completed"
    run.next_run_at = None
    run.completed_at = _now()
    db.flush()
    return run


def cancel_runs_for_event(
    db: Session,
    tenant_id: str,
    entity_id: str,
    event_type: str,
) -> int:
    """Auto-cancel active waiting follow-up runs on `booking.confirmed` or `message.received`."""
    if event_type not in ("booking.confirmed", "message.received"):
        return 0
    waiting = (
        db.query(PlaybookRun)
        .filter(
            PlaybookRun.tenant_id == tenant_id,
            PlaybookRun.entity_id == entity_id,
            PlaybookRun.status == "waiting",
        )
        .all()
    )
    cancelled = 0
    for run in waiting:
        ctx = run.context_json if isinstance(run.context_json, dict) else {}
        if event_type == "booking.confirmed" and ctx.get("_stop_on_booked"):
            run.status = "cancelled"
            run.cancel_reason = "auto_cancelled_on_booking_confirmed"
            run.next_run_at = None
            run.completed_at = _now()
            cancelled += 1
        elif event_type == "message.received" and ctx.get("_stop_on_reply"):
            run.status = "cancelled"
            run.cancel_reason = "auto_cancelled_on_guest_reply"
            run.next_run_at = None
            run.completed_at = _now()
            cancelled += 1
    if cancelled:
        db.flush()
    return cancelled


def trigger_matches_filters(filters: dict[str, Any], payload: dict[str, Any]) -> bool:
    if not filters:
        return True
    sources = filters.get("sources")
    if isinstance(sources, list) and sources:
        src = str(payload.get("source") or "").lower()
        if src and src not in [str(s).lower() for s in sources]:
            return False
    return True


def simulate_playbook(
    db: Session,
    playbook: Playbook,
    *,
    entity_type: str = "lead",
    entity_id: str = "sim-lead-001",
    payload: dict[str, Any] | None = None,
    simulated_hour_ist: int | None = None,
) -> dict[str, Any]:
    """Walk the graph with `dry_run=True` and return the exact trace without external calls or DB writes."""
    nodes, edges_from, trigger = _index_graph(playbook.graph_json or {})
    if trigger is None:
        return {"status": "failed", "visited_nodes": [], "visited_edges": [], "steps": [], "error": "No trigger node."}

    ctx = dict(payload or {})
    cur_id: str | None = str(trigger["id"])
    visited_nodes: list[str] = []
    visited_edges: list[str] = []
    steps: list[dict[str, Any]] = []
    count = 0

    while cur_id and cur_id in nodes and count < MAX_STEPS:
        count += 1
        node = nodes[cur_id]
        ntype = str(node.get("type") or "")
        data = node.get("data") if isinstance(node.get("data"), dict) else {}
        cfg = data.get("config") if isinstance(data.get("config"), dict) else {}
        visited_nodes.append(cur_id)

        if ntype == "trigger":
            steps.append(
                {
                    "node_id": cur_id,
                    "label": data.get("label"),
                    "node_type": ntype,
                    "status": "success",
                    "detail": f"Triggered by {playbook.trigger_type}",
                }
            )
            edge = _next_edge(edges_from, cur_id)
        elif ntype == "wait":
            amt, unit = cfg.get("amount", 0), cfg.get("unit", "minutes")
            steps.append(
                {
                    "node_id": cur_id,
                    "label": data.get("label"),
                    "node_type": ntype,
                    "status": "deferred",
                    "detail": f"Would pause for {amt} {unit} (restart-safe in Postgres)",
                }
            )
            edge = _next_edge(edges_from, cur_id)
        elif ntype == "quiet_hours":
            is_quiet, next_dt = check_quiet_hours_ist(
                _now(),
                start_hour=int(cfg.get("start_hour", 21)),
                end_hour=int(cfg.get("end_hour", 8)),
                release_hour=int(cfg.get("release_hour", 8)),
                release_minute=int(cfg.get("release_minute", 30)),
                simulated_hour_ist=simulated_hour_ist,
            )
            steps.append(
                {
                    "node_id": cur_id,
                    "label": data.get("label"),
                    "node_type": ntype,
                    "status": "deferred" if is_quiet else "success",
                    "detail": f"Quiet hours active — would defer until {next_dt.astimezone(IST).strftime('%d %b %I:%M %p IST')}"
                    if (is_quiet and next_dt)
                    else "Within allowed IST calling hours",
                }
            )
            edge = _next_edge(edges_from, cur_id)
        elif ntype == "stop_if":
            if (cfg.get("stop_on_booked") and ctx.get("booked")) or (cfg.get("stop_on_reply") and ctx.get("replied")):
                steps.append(
                    {
                        "node_id": cur_id,
                        "label": data.get("label"),
                        "node_type": ntype,
                        "status": "skipped",
                        "detail": "Would auto-cancel remaining steps",
                    }
                )
                return {
                    "status": "cancelled",
                    "visited_nodes": visited_nodes,
                    "visited_edges": visited_edges,
                    "steps": steps,
                }
            steps.append(
                {
                    "node_id": cur_id,
                    "label": data.get("label"),
                    "node_type": ntype,
                    "status": "success",
                    "detail": "Condition clear — continuing",
                }
            )
            edge = _next_edge(edges_from, cur_id)
        elif ntype == "condition":
            matched = evaluate_condition(ctx, cfg)
            steps.append(
                {
                    "node_id": cur_id,
                    "label": data.get("label"),
                    "node_type": ntype,
                    "status": "success",
                    "detail": f"Evaluated {cfg.get('field')} {cfg.get('operator')} {cfg.get('value')} → {'Yes' if matched else 'No'}",
                }
            )
            edge = _next_edge(edges_from, cur_id, branch=matched)
        elif ntype == "action":
            res = playbook_actions.run_action(
                db,
                tenant_id=playbook.tenant_id,
                action_name=str(data.get("action_name") or ""),
                entity_type=entity_type,
                entity_id=entity_id,
                config=cfg,
                context=ctx,
                dry_run=True,
            )
            steps.append(
                {
                    "node_id": cur_id,
                    "label": data.get("label"),
                    "node_type": ntype,
                    "action_name": data.get("action_name"),
                    "status": res["status"],
                    "detail": (res.get("output") or {}).get("summary") or "Simulated action",
                }
            )
            edge = _next_edge(edges_from, cur_id)
        else:
            edge = None

        if edge:
            visited_edges.append(str(edge.get("id") or f"{cur_id}->{edge['target']}"))
            cur_id = str(edge["target"])
        else:
            cur_id = None

    return {
        "status": "completed",
        "visited_nodes": visited_nodes,
        "visited_edges": visited_edges,
        "steps": steps,
    }
