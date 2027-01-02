"""Tests for KB Auto-Learning Queue & Playbook Template #7 (whatsapp_high_intent_to_echo)."""
from __future__ import annotations

import uuid

from app.core.security import create_access_token, get_password_hash
from app.models.kb_unanswered import KbUnansweredQuestion
from app.models.knowledge import KnowledgeEntry
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import kb_autolearn_service as kb_svc
from app.services import playbook_templates as templates
from tests.conftest import seed_capabilities


def _make_tenant(db, prefix: str = "kba") -> Tenant:
    slug = f"{prefix}-{uuid.uuid4().hex[:6]}"
    t = Tenant(id=str(uuid.uuid4()), name=f"Tenant {slug}", slug=slug, plan="growth")
    db.add(t)
    db.commit()
    seed_capabilities(db, t.id)
    return t


def _make_user(db, tenant: Tenant, role: UserRole = UserRole.OWNER) -> dict[str, str]:
    u = User(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        name="Owner",
        email=f"{uuid.uuid4().hex[:6]}@kba.local",
        hashed_password=get_password_hash("StrongPass!123"),
        role=role,
        is_active=True,
    )
    db.add(u)
    db.flush()
    tok = create_access_token({"sub": u.id, "tenant_id": tenant.id, "role": role.value})
    return {"Authorization": f"Bearer {tok}"}


def test_unanswered_dedup_prefill_rls_and_approve(client, db):
    t1 = _make_tenant(db, "kba-t1")
    t2 = _make_tenant(db, "kba-t2")
    h1 = _make_user(db, t1)
    h2 = _make_user(db, t2)

    # First occurrence creates row with occurrence_count = 1
    q1 = kb_svc.record_unanswered_question(
        db, t1.id, "whatsapp", "Do you allow pets on the caravan?", thread_id="conv-1"
    )
    assert q1 is not None
    assert q1.occurrence_count == 1

    # Same question with different punctuation/case deduplicates & increments occurrence_count
    q2 = kb_svc.record_unanswered_question(
        db, t1.id, "guest_app", "do you allow pets on the caravan!", thread_id="conv-2"
    )
    assert q2 is not None
    assert q2.id == q1.id
    assert q2.occurrence_count == 2

    # Human reply in Unified Inbox pre-fills suggested_answer
    updated = kb_svc.prefill_suggested_answer(db, t1.id, "conv-1", "Yes, small pets are welcome with prior notice.")
    assert updated == 1
    db.refresh(q1)
    assert "small pets" in (q1.suggested_answer or "")

    # Cross-tenant isolation: Tenant 2 sees 0 items and gets 404 on approve/dismiss
    r2_list = client.get("/api/v1/kb/unanswered?status=pending", headers=h2)
    assert r2_list.status_code == 200
    assert r2_list.json()["count"] == 0
    assert client.post(f"/api/v1/kb/unanswered/{q1.id}/dismiss", headers=h2).status_code == 404

    # Tenant 1 lists queue sorted by occurrence_count DESC and approves with 1 click
    r1_list = client.get("/api/v1/kb/unanswered?status=pending", headers=h1)
    assert r1_list.status_code == 200
    assert r1_list.json()["pending_count"] == 1
    assert r1_list.json()["items"][0]["occurrence_count"] == 2

    r_approve = client.post(
        f"/api/v1/kb/unanswered/{q1.id}/approve",
        json={"title": "Pet Policy", "answer": "Yes, small well-behaved pets are welcome with prior notice.", "category": "policy"},
        headers=h1,
    )
    assert r_approve.status_code == 200
    kb_entry_id = r_approve.json()["kb_entry_id"]

    entry = db.query(KnowledgeEntry).filter_by(id=kb_entry_id, tenant_id=t1.id).first()
    assert entry is not None
    assert entry.is_active is True
    assert entry.review_status == "approved"
    assert entry.category == "policy"

    db.refresh(q1)
    assert q1.status == "approved"
    assert q1.approved_kb_entry_id == kb_entry_id

    # Badge count drops to 0
    assert client.get("/api/v1/kb/unanswered/count", headers=h1).json()["pending_count"] == 0

    # Dismiss flow
    q3 = kb_svc.record_unanswered_question(db, t1.id, "echo_voice", "Is early check-in free?")
    assert q3 is not None
    assert client.post(f"/api/v1/kb/unanswered/{q3.id}/dismiss", headers=h1).status_code == 200
    assert db.query(KbUnansweredQuestion).filter_by(id=q3.id).one().status == "dismissed"


def test_template7_whatsapp_high_intent_clone_and_dry_run(client, db):
    t1 = _make_tenant(db, "kba-pb")
    h1 = _make_user(db, t1)

    tpls = templates.list_templates()
    assert len(tpls) == 7
    assert any(t["key"] == "whatsapp_high_intent_to_echo" for t in tpls)

    rc = client.post("/api/v1/playbooks/from-template/whatsapp_high_intent_to_echo", headers=h1)
    assert rc.status_code == 201
    pb_id = rc.json()["id"]
    assert rc.json()["is_active"] is False

    # Branch 1: Missed call during quiet hours (22:00 IST) -> deferred quiet_hours + n6 fallback WhatsApp
    r_missed = client.post(
        f"/api/v1/playbooks/{pb_id}/simulate",
        json={"payload": {"channel": "whatsapp", "intent": "group_booking", "call": {"outcome": "missed"}}, "simulated_hour_ist": 22},
        headers=h1,
    )
    assert r_missed.status_code == 200
    sim_missed = r_missed.json()
    assert "n6" in sim_missed["visited_nodes"]
    assert "n8" not in sim_missed["visited_nodes"]
    assert any(st["node_type"] == "quiet_hours" and st["status"] == "deferred" for st in sim_missed["steps"])

    # Branch 2: Answered call wanting quote during daytime (11:00 IST) -> n7 -> n8 (quote) -> n9 (quoted stage)
    r_ans = client.post(
        f"/api/v1/playbooks/{pb_id}/simulate",
        json={"payload": {"channel": "whatsapp", "wants_quote": True, "call": {"outcome": "answered"}}, "simulated_hour_ist": 11},
        headers=h1,
    )
    assert r_ans.status_code == 200
    sim_ans = r_ans.json()
    assert "n8" in sim_ans["visited_nodes"]
    assert "n9" in sim_ans["visited_nodes"]
    assert "n6" not in sim_ans["visited_nodes"]
