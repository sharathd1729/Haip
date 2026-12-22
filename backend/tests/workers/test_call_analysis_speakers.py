"""The transcript's AGENT / GUEST labels are only "who spoke first": the call read turns them over when they are wrong."""

import json

from app.models.guest import Guest
from app.models.transcript import Transcript
from tests.workers.call_analysis_harness import ScriptedLLM, answer, call, run, tenant

WRONG_WAY = [
    {"speaker": "agent", "t0": 0.0, "t1": 2.0, "text": "Hi, my name is Dev. Is the caravan free next weekend?"},
    {"speaker": "guest", "t0": 2.0, "t1": 6.0, "text": "Good afternoon, this is Ratha, yes it is."},
]


def _labels(db, c):
    return [t["speaker"] for t in json.loads(db.query(Transcript).filter_by(call_id=c.id).one().turns)]


def test_swapped_speakers_are_turned_over_and_the_caller_gets_their_own_name(db):
    t = tenant(db)
    guest = Guest(id="g-" + t.id[:8], tenant_id=t.id, name=None, phone="+919800000001")
    db.add(guest)
    db.commit()
    c = call(db, t.id, turns=WRONG_WAY, guest_id=guest.id)

    run(db, t.id, c.id, ScriptedLLM(answer(speakers_swapped=True, guest_name="Dev")))

    assert _labels(db, c) == ["guest", "agent"]
    assert db.get(Guest, guest.id).name == "Dev"
    db.refresh(c)
    assert c.ai_insights["speakers_swapped"] is True


def test_right_way_round_is_left_alone(db):
    t = tenant(db)
    c = call(db, t.id)
    run(db, t.id, c.id, ScriptedLLM(answer(speakers_swapped=False)))
    assert _labels(db, c) == ["agent", "guest"]


def test_the_backfill_turns_old_calls_over_once_and_only_on_apply(db, monkeypatch):
    from scripts import fix_call_speakers as script

    class Fake:
        async def complete(self, **kw):
            return {"tool_use": {"speakers_swapped": True, "customer_name": "Dev", "summary": "Dev asked about the caravan."}}

    monkeypatch.setattr(script, "get_llm", lambda *a, **k: Fake())
    t = tenant(db)
    guest = Guest(id="g-" + t.id[:8], tenant_id=t.id, name="Teamperson", phone="+919800000001")
    db.add(guest)
    db.commit()
    c = call(db, t.id, turns=WRONG_WAY, guest_id=guest.id, ai_insights={"heard_name": "Teamperson"})

    assert script.fix(db, t.id, 7, apply=False) == {"calls": 1, "swapped": 1, "renamed": 1, "failed": 0}
    assert _labels(db, c) == ["agent", "guest"] and db.get(Guest, guest.id).name == "Teamperson"

    script.fix(db, t.id, 7, apply=True)
    db.expire_all()
    assert _labels(db, c) == ["guest", "agent"] and db.get(Guest, guest.id).name == "Dev"
    assert script.fix(db, t.id, 7, apply=True)["calls"] == 0  # fixed once, never turned back
