"""Four domain agents held to their Automation gears: status, tick gating, dry run, skips, auth, tenant isolation."""
import uuid
from unittest.mock import MagicMock, patch

import pytest

from app.models.audit_event import AuditEvent
from app.models.lead_autopilot import LeadAutopilotEvent
from app.services import automation_gears
from tests.analyst_world import world
from tests.test_increment1_defect_specs import _h

U = "/api/v1/agents"
GEAR = {"sales": "lead_autopilot", "ops": "ops_auto_work", "concierge": "concierge_replies", "marketing_web": "marketing_agency"}
TARGET = {
    "sales": ["app.services.lead_autopilot_service.sweep_tenant"],
    "ops": ["app.services.ops_follow.sync_all_files", "app.services.ops_jobs.sync_tenant_jobs"],
    "concierge": ["app.services.ops_auto_messages.run_tenant"],
    "marketing_web": ["app.services.marketing_agency_run.start_run"],
}


def _set(db, w, agent, gear):
    automation_gears.update_gears(db, w.t, w.owner.id, {GEAR[agent]: gear})
    db.commit()


def _patch(agent, **ret):
    return [patch(t, return_value=ret.get(t, {})) for t in TARGET[agent]]


def _audits(db, w):
    return db.query(AuditEvent).filter_by(tenant_id=w.t.id, action="agent_orchestrator.tick").all()


def test_status_lists_four_agents_with_live_gears_counts_and_runs(client, db):
    w = world(db)
    _set(db, w, "sales", "autopilot")
    _set(db, w, "ops", "autopilot")
    db.add(LeadAutopilotEvent(id=str(uuid.uuid4()), tenant_id=w.t.id, inquiry_id=w.inqs[0].id, to_stage_id=str(uuid.uuid4()), source="rule",
                              rule="dates_passed", reason="r", status="suggested", mode="suggest"))
    db.commit()
    with patch("app.services.lead_autopilot_service.sweep_tenant", return_value=0):
        assert client.post(f"{U}/sales/tick", headers=_h(w.owner), json={}).status_code == 200
    rows = {a["key"]: a for a in client.get(f"{U}/status", headers=_h(w.owner)).json()["agents"]}
    assert list(rows) == ["sales", "ops", "concierge", "marketing_web"]
    assert rows["sales"]["gear"] == "autopilot" and rows["sales"]["pending_approvals"] == 1 and rows["sales"]["runs_24h"] == 1
    assert rows["sales"]["last_outcome"] == "ran" and rows["sales"]["last_run_at"]
    assert rows["ops"]["gear"] == "autopilot" and rows["ops"]["runs_24h"] == 0 and rows["ops"]["last_run_at"] is None
    assert rows["marketing_web"]["gear"] == "suggest"      # the module's own default


def test_manual_blocks_and_suggest_only_counts(client, db):
    w = world(db)
    _set(db, w, "concierge", "manual")
    _set(db, w, "sales", "suggest")
    for agent, gear, outcome in (("concierge", "manual", "blocked_manual"), ("sales", "suggest", "suggested")):
        ps = [p.start() for p in _patch(agent)]
        try:
            r = client.post(f"{U}/{agent}/tick", headers=_h(w.owner), json={})
        finally:
            patch.stopall()
        assert r.status_code == 200 and r.json()["outcome"] == outcome and r.json()["gear"] == gear
        assert not any(m.called for m in ps)
    assert "pending_approvals" in client.post(f"{U}/sales/tick", headers=_h(w.owner)).json()
    assert {a.payload["outcome"] for a in _audits(db, w)} == {"blocked_manual", "suggested"}


@pytest.mark.parametrize("agent", list(GEAR))
def test_autopilot_calls_the_exact_domain_services_and_dry_run_does_not(client, db, agent):
    w = world(db)
    _set(db, w, agent, "autopilot")
    extra = []
    if agent == "marketing_web":
        extra = [patch("app.services.marketing_agency_run.module_enabled", return_value=True),
                 patch("app.services.marketing_agency_run.running", return_value=None)]
    ps = [p.start() for p in _patch(agent) + extra]
    mocks = ps[: len(TARGET[agent])]
    try:
        dry = client.post(f"{U}/{agent}/tick", headers=_h(w.owner), json={"dry_run": True})
        assert dry.json()["outcome"] == "dry_run" and not any(m.called for m in mocks)
        r = client.post(f"{U}/{agent}/tick", headers=_h(w.owner), json={})
    finally:
        patch.stopall()
    assert r.status_code == 200 and r.json()["outcome"] == "ran" and all(m.called for m in mocks)
    assert [a.payload["outcome"] for a in sorted(_audits(db, w), key=lambda a: a.created_at)] == ["dry_run", "ran"]


@pytest.mark.parametrize("module,running", [(False, None), (True, MagicMock())])
def test_marketing_web_skips_when_module_off_or_already_running(client, db, module, running):
    w = world(db)
    _set(db, w, "marketing_web", "autopilot")
    with patch("app.services.marketing_agency_run.module_enabled", return_value=module), \
         patch("app.services.marketing_agency_run.running", return_value=running), \
         patch("app.services.marketing_agency_run.start_run") as start:
        r = client.post(f"{U}/marketing_web/tick", headers=_h(w.owner), json={})
    assert r.json()["outcome"] == "skipped" and not start.called


def test_unknown_agent_and_wrong_role(client, db):
    w = world(db)
    assert client.post(f"{U}/nobody/tick", headers=_h(w.owner), json={}).status_code == 404
    assert client.post(f"{U}/sales/tick", headers=_h(w.foh), json={}).status_code == 403
    assert client.get(f"{U}/status", headers=_h(w.foh)).status_code == 403
    assert client.post(f"{U}/sales/tick", headers=_h(w.owner), json={"bogus": 1}).status_code == 422


def test_tenant_isolation(client, db):
    a, b = world(db), world(db)
    _set(db, a, "sales", "suggest")
    db.add(LeadAutopilotEvent(id=str(uuid.uuid4()), tenant_id=a.t.id, inquiry_id=a.inqs[0].id, to_stage_id=str(uuid.uuid4()), source="rule",
                              rule="dates_passed", reason="r", status="suggested", mode="suggest"))
    db.commit()
    assert client.post(f"{U}/sales/tick", headers=_h(a.owner), json={}).json()["pending_approvals"] == 1
    rows = {x["key"]: x for x in client.get(f"{U}/status", headers=_h(b.owner)).json()["agents"]}
    assert rows["sales"]["pending_approvals"] == 0 and rows["sales"]["runs_24h"] == 0
