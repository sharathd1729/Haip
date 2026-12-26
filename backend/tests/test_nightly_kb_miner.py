"""Nightly KB miner (Phase 3 Step 3): deterministic proposals, PII-free, pending only, deduped, capped, tenant-isolated."""
import uuid
from datetime import UTC, datetime, timedelta

from app.models.audit_event import AuditEvent
from app.models.conversation import ChannelType, Conversation, Message
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.knowledge import KnowledgeEntry
from app.models.ops import OpsItem
from app.models.score import CallScore
from app.services.learning import nightly_miner as nm
from tests.analyst_world import world

NOW = datetime.now(UTC)


def _chat(db, w, n=1, answered=True):
    g = w.guests[0]
    c = Conversation(id=str(uuid.uuid4()), tenant_id=w.t.id, guest_id=g.id, channel=ChannelType.WHATSAPP, is_open=True)
    db.add(c)
    db.flush()
    for i in range(n):
        t = NOW - timedelta(hours=3, minutes=-i * 2)
        db.add(Message(id=str(uuid.uuid4()), tenant_id=w.t.id, conversation_id=c.id, direction="inbound", channel="whatsapp",
                       body=f"Is breakfast included {i}? call me 9845612345 or a@b.com", created_at=t))
        if answered:
            db.add(Message(id=str(uuid.uuid4()), tenant_id=w.t.id, conversation_id=c.id, direction="outbound", channel="whatsapp",
                           sender_kind="human", body=f"Yes breakfast {i} is included, 8 to 10 am. Mail x@y.com", created_at=t + timedelta(minutes=1)))
    db.flush()


def _entries(db, tid):
    return db.query(KnowledgeEntry).filter_by(tenant_id=tid, source="mined").all()


def test_chat_mining_is_pending_redacted_and_deduped(db):
    w = world(db)
    _chat(db, w)
    r = nm.mine_tenant(db, w.t, now=NOW)
    assert r["status"] == "ok" and r["created"] == 1
    e = _entries(db, w.t.id)[0]
    assert (e.review_status, e.source, e.category) == ("pending", "mined", "faq")
    blob = f"{e.question} {e.content}"
    assert "9845612345" not in blob and "a@b.com" not in blob and "x@y.com" not in blob
    again = nm.mine_tenant(db, w.t, now=NOW)
    assert again["created"] == 0 and again["skipped_dupes"] == 1 and len(_entries(db, w.t.id)) == 1
    assert db.query(AuditEvent).filter_by(tenant_id=w.t.id, action="learning.nightly_mined").count() == 1


def test_unanswered_or_ai_answered_chats_are_not_mined(db):
    w = world(db)
    _chat(db, w, answered=False)
    assert nm.mine_tenant(db, w.t, now=NOW)["created"] == 0


def test_qa_override_win_loss_and_ops_causes(db):
    w = world(db)
    db.add(CallScore(id=str(uuid.uuid4()), tenant_id=w.t.id, call_id=str(uuid.uuid4()), rubric_id=str(uuid.uuid4()), rubric_snapshot={}, criterion_scores=[], model_used="m", analysis_version="v1",
                     total_score=1, max_score=2, percentage=50, is_overridden=True, overridden_at="2026-12-25",
                     override_reason="Agent was right to quote the festival rate; call 9845612345"))
    for i in range(2):
        db.add(Inquiry(id=str(uuid.uuid4()), tenant_id=w.t.id, guest_id=w.guests[0].id, adults=2, outcome_reason="price",
                       outcome_reason_note="Too costly, ring 9845612345"))
        db.add(OpsItem(id=str(uuid.uuid4()), tenant_id=w.t.id, status="resolved", source="staff", resolved_at=NOW - timedelta(hours=1),
                       cause="ac_fault", category="maintenance", summary=f"AC not cooling {i} a@b.com", title="AC", kind="request", severity="normal", duty="maintenance"))
    db.flush()
    r = nm.mine_tenant(db, w.t, now=NOW)
    es = {e.source_ref.split(":")[0]: e for e in _entries(db, w.t.id)}
    assert r["created"] == 3 and set(es) == {"qa_override", "outcome", "ops_cause"}
    assert all(e.review_status == "pending" for e in es.values())
    assert "9845612345" not in es["qa_override"].content and "9845612345" not in es["outcome"].content
    assert "a@b.com" not in es["ops_cause"].content


def test_daily_cap_pause_and_tenant_isolation(db):
    w, other = world(db), world(db)
    _chat(db, w, n=15)
    _chat(db, other, n=3)
    assert nm.mine_tenant(db, w.t, now=NOW)["created"] == nm.DAILY_CAP
    assert nm.mine_tenant(db, w.t, now=NOW)["status"] == "skipped"
    assert len(_entries(db, w.t.id)) == nm.DAILY_CAP
    assert all(e.tenant_id == w.t.id for e in _entries(db, w.t.id))
    assert len(_entries(db, other.t.id)) == 0                       # B's chats never ran for A, and B has not been mined yet
    other.t.brand_config = {"learning": {"paused": True}}
    assert nm.mine_tenant(db, other.t, now=NOW) == {"status": "skipped", "reason": "disabled", "created": 0}
    assert len(_entries(db, other.t.id)) == 0
