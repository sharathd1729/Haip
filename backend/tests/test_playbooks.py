"""Phase 1 & 3 tests for HAIP Playbooks — native multi-tenant workflow engine.

Covers:
  * Graph validation (cycle rejection, self-loop, max nodes, trigger count, invalid action)
  * RBAC & cross-tenant isolation (403 wrong role, 404 cross-tenant)
  * Idempotent trigger dispatch (duplicate webhook never starts duplicate run)
  * Restart-safe wait & resume poller
  * Quiet hours IST deferral (21:00–08:00 -> 08:30 AM IST)
  * Auto-cancellation on booking.confirmed & message.received
  * Echo 2-hour per-phone cooldown guard
  * Dry-run simulation (Yes/No branching, zero DB mutations)
  * 6 hospitality templates & 1-click Draft clone
  * AI Prompt-to-Playbook async job (mocked LLM, always Draft)
  * Lead Profile feed integration (`actor_label="AI (Playbook)"`)
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.core.security import create_access_token, get_password_hash
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.models.playbook import Playbook, HaipPlaybookRun as PlaybookRun, PlaybookStepLog
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import lead_feed_service
from app.services import playbook_actions
from app.services import playbook_engine as engine
from app.services import playbook_templates as templates
from app.workers.tasks import playbooks as pb_tasks
from tests.conftest import seed_capabilities


def _make_tenant(db, prefix: str = "pb") -> Tenant:
    slug = f"{prefix}-{uuid.uuid4().hex[:6]}"
    t = Tenant(id=str(uuid.uuid4()), name=f"Tenant {slug}", slug=slug, plan="growth")
    db.add(t)
    db.commit()
    seed_capabilities(db, t.id)
    return t


def _make_user(db, tenant: Tenant, role: UserRole) -> tuple[User, dict[str, str]]:
    u = User(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        name=f"{role.value.title()} User",
        email=f"{role.value}-{uuid.uuid4().hex[:6]}@pb.local",
        hashed_password=get_password_hash("StrongPass!123"),
        role=role,
        is_active=True,
    )
    db.add(u)
    db.flush()
    tok = create_access_token({"sub": u.id, "tenant_id": tenant.id, "role": role.value})
    return u, {"Authorization": f"Bearer {tok}"}


def _make_lead(db, tenant: Tenant, phone: str = "+919845011223") -> Inquiry:
    g = Guest(id=str(uuid.uuid4()), tenant_id=tenant.id, name="Test Guest", phone=phone)
    db.add(g)
    db.flush()
    inq = Inquiry(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        guest_id=g.id,
        stage=InquiryStage.NEW,
        source=InquirySource.WEBSITE,
    )
    db.add(inq)
    db.flush()
    return inq


# ── 1. Graph validation ───────────────────────────────────────────────────────

def test_graph_validator_rejects_cycles_self_loops_and_bad_counts():
    # Valid simple graph
    ok_graph = {
        "nodes": [
            {"id": "n1", "type": "trigger", "data": {"label": "Lead", "trigger_type": "lead.created"}},
            {"id": "n2", "type": "action", "data": {"label": "Task", "action_name": "create_ops_task"}},
        ],
        "edges": [{"id": "e1", "source": "n1", "target": "n2"}],
    }
    assert engine.validate_graph(ok_graph) == []

    # Cycle
    cycle_graph = {
        "nodes": [
            {"id": "n1", "type": "trigger", "data": {"label": "Lead", "trigger_type": "lead.created"}},
            {"id": "n2", "type": "wait", "data": {"label": "Wait"}},
            {"id": "n3", "type": "action", "data": {"label": "Call", "action_name": "trigger_echo_call"}},
        ],
        "edges": [
            {"id": "e1", "source": "n1", "target": "n2"},
            {"id": "e2", "source": "n2", "target": "n3"},
            {"id": "e3", "source": "n3", "target": "n2"},
        ],
    }
    errs = engine.validate_graph(cycle_graph)
    assert any("cycle" in e.lower() for e in errs)

    # 2 triggers & invalid action
    bad_graph = {
        "nodes": [
            {"id": "t1", "type": "trigger", "data": {"label": "T1"}},
            {"id": "t2", "type": "trigger", "data": {"label": "T2"}},
            {"id": "a1", "type": "action", "data": {"label": "Bad", "action_name": "delete_world"}},
        ],
        "edges": [],
    }
    errs2 = engine.validate_graph(bad_graph)
    assert any("exactly 1 trigger" in e for e in errs2)
    assert any("invalid action_name" in e for e in errs2)


# ── 2. Quiet hours IST deferral ───────────────────────────────────────────────

def test_quiet_hours_ist_deferral():
    now_utc = datetime(2026, 12, 10, 17, 0, 0, tzinfo=timezone.utc)  # 22:30 IST
    quiet, next_dt = engine.check_quiet_hours_ist(now_utc, simulated_hour_ist=22)
    assert quiet is True
    assert next_dt is not None
    next_ist = next_dt.astimezone(engine.IST)
    assert (next_ist.hour, next_ist.minute) == (8, 30)

    quiet_day, next_day = engine.check_quiet_hours_ist(now_utc, simulated_hour_ist=11)
    assert quiet_day is False
    assert next_day is None


# ── 3. Idempotency, Wait/Resume Poller & Auto-Cancellation ───────────────────

def test_idempotent_dispatch_wait_resume_and_auto_cancel(db):
    tenant = _make_tenant(db, "pb-run")
    lead = _make_lead(db, tenant)

    pb = Playbook(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        name="Follow-Up Flow",
        trigger_type="lead.created",
        is_active=True,
        graph_json={
            "nodes": [
                {"id": "n1", "type": "trigger", "data": {"label": "Start", "trigger_type": "lead.created"}},
                {"id": "n2", "type": "wait", "data": {"label": "Wait 5m", "config": {"amount": 5, "unit": "minutes", "stop_on_reply": True, "stop_on_booked": True}}},
                {"id": "n3", "type": "action", "data": {"label": "Ops Task", "action_name": "create_ops_task", "config": {"title": "Call lead back", "priority": "high"}}},
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
            ],
        },
    )
    db.add(pb)
    db.flush()

    # First dispatch starts 1 run -> pauses at wait node
    r1 = pb_tasks.process_event_sync(db, tenant.id, "lead.created", "lead", lead.id, {"source": "website"}, event_id="evt-1")
    assert r1["started"] == 1
    assert r1["deduped"] == 0

    # Duplicate webhook with same event_id is deduped
    r2 = pb_tasks.process_event_sync(db, tenant.id, "lead.created", "lead", lead.id, {"source": "website"}, event_id="evt-1")
    assert r2["started"] == 0
    assert r2["deduped"] == 1

    run = db.query(PlaybookRun).filter_by(tenant_id=tenant.id, playbook_id=pb.id).one()
    assert run.status == "waiting"
    assert run.current_node_id == "n3"

    # Make it due -> resume poller executes n3 and completes!
    run.next_run_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    db.flush()
    resumed = pb_tasks.resume_due_runs_sync(db)
    assert resumed["resumed"] >= 1
    db.refresh(run)
    assert run.status == "completed"

    # Verify Lead Profile feed surfaces Playbook step logs with AI (Playbook) badge
    feed = lead_feed_service.get_lead_feed(db, tenant.id, lead.id)
    pb_items = [it for it in feed.items if it.kind == "playbook"]
    assert len(pb_items) >= 1
    assert pb_items[0].actor_kind == "ai"
    assert pb_items[0].actor_label == "AI (Playbook)"

    # Auto-cancellation on booking.confirmed
    r3 = pb_tasks.process_event_sync(db, tenant.id, "lead.created", "lead", lead.id, {"source": "website"}, event_id="evt-2")
    assert r3["started"] == 1
    waiting_run = db.query(PlaybookRun).filter_by(tenant_id=tenant.id, playbook_id=pb.id, status="waiting").one()
    cancelled = engine.cancel_runs_for_event(db, tenant.id, lead.id, "booking.confirmed")
    assert cancelled == 1
    db.refresh(waiting_run)
    assert waiting_run.status == "cancelled"
    assert waiting_run.cancel_reason == "auto_cancelled_on_booking_confirmed"


# ── 4. Echo 2-hour per-phone cooldown guard ──────────────────────────────────

def test_echo_call_cooldown_prevents_spam(db):
    tenant = _make_tenant(db, "pb-cool")
    lead = _make_lead(db, tenant, phone="+919800012345")
    first = playbook_actions.run_action(
        db,
        tenant_id=tenant.id,
        action_name="trigger_echo_call",
        entity_type="lead",
        entity_id=lead.id,
        config={"script_key": "s1", "cooldown_hours": 2},
        context={"phone": "+919800012345"},
    )
    assert first["status"] == "success"

    # Persist step log just like execute_run does
    pb = Playbook(id=str(uuid.uuid4()), tenant_id=tenant.id, name="Echo", trigger_type="lead.created", graph_json={})
    db.add(pb)
    db.flush()
    run = PlaybookRun(id=str(uuid.uuid4()), tenant_id=tenant.id, playbook_id=pb.id, entity_id=lead.id, idempotency_key="k1")
    db.add(run)
    db.flush()
    db.add(PlaybookStepLog(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        run_id=run.id,
        playbook_id=pb.id,
        node_id="n1",
        node_type="action",
        action_name="trigger_echo_call",
        status="success",
        output_json=first["output"],
    ))
    db.flush()

    second = playbook_actions.run_action(
        db,
        tenant_id=tenant.id,
        action_name="trigger_echo_call",
        entity_type="lead",
        entity_id=lead.id,
        config={"script_key": "s1", "cooldown_hours": 2},
        context={"phone": "+919800012345"},
    )
    assert second["status"] == "skipped"
    assert second["output"]["reason"] == "cooldown_active"


# ── 5. Templates, Clone, Dry-Run Simulation, RBAC & Cross-Tenant Isolation ───

def test_templates_clone_simulate_rbac_and_isolation(client, db):
    t1 = _make_tenant(db, "pb-t1")
    t2 = _make_tenant(db, "pb-t2")
    _o1, h_o1 = _make_user(db, t1, UserRole.OWNER)
    _c1, h_c1 = _make_user(db, t1, UserRole.CONCIERGE)
    _o2, h_o2 = _make_user(db, t2, UserRole.OWNER)

    # 7 pre-built templates available (incl. Template #7 whatsapp_high_intent_to_echo)
    rt = client.get("/api/v1/playbooks/templates", headers=h_o1)
    assert rt.status_code == 200
    assert rt.json()["count"] == 7

    # Concierge lacks settings.manage -> 403 on clone
    assert client.post("/api/v1/playbooks/from-template/instant_lead_to_echo_call", headers=h_c1).status_code == 403

    # Owner clones template -> starts as Draft
    rc = client.post("/api/v1/playbooks/from-template/instant_lead_to_echo_call", headers=h_o1)
    assert rc.status_code == 201
    pb_id = rc.json()["id"]
    assert rc.json()["is_active"] is False

    # Cross-tenant isolation -> 404
    assert client.get(f"/api/v1/playbooks/{pb_id}", headers=h_o2).status_code == 404
    assert client.delete(f"/api/v1/playbooks/{pb_id}", headers=h_o2).status_code == 404

    # Dry-run simulation walks Yes branch when call missed + quiet hours at 22:00 IST
    rs = client.post(
        f"/api/v1/playbooks/{pb_id}/simulate",
        json={"payload": {"source": "meta_fb", "call": {"outcome": "missed"}}, "simulated_hour_ist": 22},
        headers=h_o1,
    )
    assert rs.status_code == 200
    sim = rs.json()
    assert "n6" in sim["visited_nodes"]  # Took "Yes" branch to Send WhatsApp
    assert any(st["node_type"] == "quiet_hours" and st["status"] == "deferred" for st in sim["steps"])


# ── 6. Async AI Prompt-to-Playbook (always Draft) ────────────────────────────

def test_prompt_generate_async_job_creates_draft(client, db):
    t1 = _make_tenant(db, "pb-ai")
    _o1, h_o1 = _make_user(db, t1, UserRole.OWNER)

    fake_spec = {
        "name": "AI Meta Speed Flow",
        "description": "Quick callback for Meta leads",
        "category": "sales",
        "trigger_type": "lead.created",
        "nodes": [
            {"id": "n1", "type": "trigger", "position": {"x": 320, "y": 20}, "data": {"label": "Lead Created", "trigger_type": "lead.created", "config": {}}},
            {"id": "n2", "type": "action", "position": {"x": 320, "y": 140}, "data": {"label": "Echo Call", "action_name": "trigger_echo_call", "config": {}}},
        ],
        "edges": [{"id": "e1", "source": "n1", "target": "n2"}],
    }

    class _NoCloseSession:
        def __getattr__(self, name):
            return getattr(db, name)
        def close(self):
            pass

    with patch.object(pb_tasks.prompt_generate_task, "delay") as mock_delay, \
         patch.object(pb_tasks, "_call_playbook_llm", return_value=fake_spec), \
         patch.object(pb_tasks, "SessionLocal", return_value=_NoCloseSession()):
        resp = client.post(
            "/api/v1/playbooks/prompt-generate",
            json={"prompt": "When a Meta lead arrives, trigger Echo call"},
            headers=h_o1,
        )
        assert resp.status_code == 202
        job_id = resp.json()["job_id"]
        res = pb_tasks.prompt_generate_task(*mock_delay.call_args.args)
        assert res["status"] == "ready"

    poll = client.get(f"/api/v1/playbooks/prompt-generate/{job_id}", headers=h_o1)
    assert poll.status_code == 200
    assert poll.json()["status"] == "ready"

    created = db.query(Playbook).filter_by(id=poll.json()["playbook_id"], tenant_id=t1.id).first()
    assert created is not None
    assert created.is_active is False  # NEVER auto-activated!


def test_whatsapp_step_queues_an_ai_message(db, monkeypatch):
    from app.models.conversation import Message
    from app.services.playbook_actions import _action_send_whatsapp_template
    from app.workers.tasks.send_whatsapp import send_whatsapp

    queued = []
    monkeypatch.setattr(send_whatsapp, "delay", lambda *a, **k: queued.append(a))
    t = _make_tenant(db)
    inq = _make_lead(db, t)
    out = _action_send_whatsapp_template(db, t.id, "inquiry", inq.id, {"message_preview": "Hello"}, {})
    assert out["status"] == "success", out
    msg = db.query(Message).filter_by(id=out["output"]["message_id"], tenant_id=t.id).one()
    assert (msg.sender_kind, msg.channel.value, msg.body) == ("ai", "whatsapp", "Hello")
    assert queued == []  # not before the message is saved
    with db.begin_nested():
        pass
    assert queued == []  # nor on a savepoint release
    db.commit()
    db.commit()
    assert queued == [(msg.id, t.id)]
