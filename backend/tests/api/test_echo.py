"""Phase 5 Step 2: HAIP Echo control-room API, Vobiz hangup persistence, spooling, and Sarvam error parsing."""
from __future__ import annotations

import asyncio
import base64
import json
import uuid
import wave
from pathlib import Path
from unittest.mock import patch

import pytest

from app.models.audit_event import AuditEvent
from app.models.call import Call
from app.models.tenant import Tenant
from app.models.user import UserRole
from app.services import echo_service
from app.services import sales_twin_profile as twin
from app.services import vobiz_voice_session as vs
from tests.conftest import *  # noqa: F401,F403
from tests.conftest import seed_capabilities
from tests.test_increment1_defect_specs import _h, _user


SECRET = "echo-url-secret"


def _connect_vobiz(db, tenant_id):
    from app.core.encryption import encrypt_credentials
    from app.models.integration import Integration
    db.add(Integration(tenant_id=tenant_id, kind="vobiz", status="active", config={},
                       credentials_kms_blob=encrypt_credentials({"webhook_secret": SECRET})))
    db.commit()


def _setup(db, *, slug=None):
    t = Tenant(
        id=str(uuid.uuid4()),
        name="Echo Test",
        slug=slug or f"echo-{uuid.uuid4().hex[:6]}",
        plan="growth",
        ivr_config={"did_number": "+918040001234", "forward_number": "+919845001122"},
    )
    db.add(t)
    db.commit()
    _connect_vobiz(db, t.id)
    seed_capabilities(db, t.id)
    owner = _h(_user(db, t.id, UserRole.OWNER))
    foh = _h(_user(db, t.id, UserRole.FOH))
    return t, owner, foh


def _make_wav(path: Path, seconds: float = 1.0, sr: int = 16000) -> None:
    frames = int(seconds * sr)
    pcm = b"\x00\x20" * frames
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm)


# ── 1. Fleet & Toggle ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_fleet_returns_four_cards_and_toggle_controls_answer_xml(client, db):
    t, owner, foh = _setup(db)
    r = client.get("/api/v1/echo/fleet", headers=owner)
    assert r.status_code == 200, r.text
    agents = {a["key"]: a for a in r.json()["agents"]}
    assert list(agents) == ["sales", "front_desk", "concierge", "care"]
    assert agents["sales"]["state"] == "live" and agents["sales"]["vobiz_number"].endswith("1234")
    assert all(agents[k]["state"] == "not_set_up" for k in ("front_desk", "concierge", "care"))

    # FOH cannot toggle
    assert client.patch("/api/v1/echo/agents/sales", json={"enabled": False}, headers=foh).status_code == 403
    # Cannot toggle unbuilt department
    assert client.patch("/api/v1/echo/agents/concierge", json={"enabled": True}, headers=owner).status_code == 404

    # Pausing sales reroutes Vobiz answer XML to polite <Dial>
    off = client.patch("/api/v1/echo/agents/sales", json={"enabled": False}, headers=owner)
    assert off.status_code == 200 and off.json()["state"] == "paused"
    ans = client.post(f"/api/v1/webhooks/vobiz/{t.slug}/echo/{SECRET}/answer", data={"CallUUID": "c-fwd"})
    assert ans.status_code == 200 and "<Dial><Number>+919845001122</Number></Dial>" in ans.text
    assert "<Stream" not in ans.text

    # Re-enable restores Stream XML
    assert client.patch("/api/v1/echo/agents/sales", json={"enabled": True}, headers=owner).json()["enabled"] is True
    ans2 = client.post(f"/api/v1/webhooks/vobiz/{t.slug}/echo/{SECRET}/answer", data={"CallUUID": "c-live"})
    assert ans2.status_code == 200 and "<Stream" in ans2.text

    # Stored in tenants.ai_features["echo"] (Option A, no migration)
    db.expire_all()
    assert db.get(Tenant, t.id).ai_features["echo"]["sales"]["enabled"] is True
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="echo.agent_toggled").count() == 2


# ── 2. Behavior validation & compiled prompt ──────────────────────────────────────────────────────────────────────────

def test_behavior_saves_validates_and_keeps_hard_rules(client, db):
    t, owner, foh = _setup(db)
    url = "/api/v1/echo/behavior"
    assert client.put(url, json={"persona_prompt": "x"}, headers=foh).status_code == 403

    # Unknown tool key rejected
    bad_tool = client.put(
        url,
        json={"agent": "sales", "persona_prompt": "Hi", "tools": [{"key": "bogus", "enabled": True}], "barge_in": 3, "escalation_number": "+919845001122"},
        headers=owner,
    )
    assert bad_tool.status_code == 422

    # Persona over 2000 chars rejected
    too_long = client.put(
        url,
        json={"agent": "sales", "persona_prompt": "a" * 2001, "tools": [], "barge_in": 3, "escalation_number": ""},
        headers=owner,
    )
    assert too_long.status_code == 422

    # Money tool without escalation number rejected
    no_esc = client.put(
        url,
        json={
            "agent": "sales",
            "persona_prompt": "Warm host",
            "tools": [
                {"key": "availability_quote", "enabled": True},
                {"key": "negotiate", "enabled": True},
                {"key": "send_hold_link", "enabled": False},
            ],
            "barge_in": 4,
            "escalation_number": "",
        },
        headers=owner,
    )
    assert no_esc.status_code == 422

    # Valid save bumps prompt version, normalizes E.164, preserves hard rules above persona
    ok = client.put(
        url,
        json={
            "agent": "sales",
            "persona_prompt": "Speak like a warm Coorg resort host.",
            "tools": [
                {"key": "availability_quote", "enabled": True},
                {"key": "negotiate", "enabled": True},
                {"key": "send_hold_link", "enabled": True},
            ],
            "barge_in": 4,
            "escalation_number": "9845001122",
        },
        headers=owner,
    )
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["prompt_version"] == 2 and body["escalation_number"] == "+919845001122"
    preview = body["compiled_prompt_preview"]
    assert "Hard rules:" in preview
    assert preview.index("Hard rules:") < preview.index("Speak like a warm Coorg resort host.")

    # Turning off availability_quote disables negotiate & send_hold_link too
    off = client.put(
        url,
        json={
            "agent": "sales",
            "persona_prompt": "",
            "tools": [
                {"key": "availability_quote", "enabled": False},
                {"key": "negotiate", "enabled": True},
                {"key": "send_hold_link", "enabled": True},
            ],
            "barge_in": 2,
            "escalation_number": "",
        },
        headers=owner,
    )
    assert off.status_code == 200
    assert {x["key"]: x["enabled"] for x in off.json()["tools"]} == {
        "availability_quote": False,
        "negotiate": False,
        "send_hold_link": False,
    }


# ── 3. Twin Studio, path-traversal guard, Range reference streaming & Sarvam errors ──────────────────────────────────

def test_twin_reference_streaming_cross_tenant_and_traversal(client, db, tmp_path, monkeypatch):
    t1, owner1, foh1 = _setup(db)
    t2, owner2, _ = _setup(db)
    monkeypatch.setattr(echo_service.settings, "SALES_TWIN_DIR", str(tmp_path))

    d1 = tmp_path / t1.slug
    d1.mkdir()
    _make_wav(d1 / "voice_reference_10_15s.wav", seconds=1.0, sr=16000)
    (d1 / "style_dna.json").write_text(json.dumps({"rep_name": "Rishabh", "persona_summary": "Warm and clear"}))
    (d1 / "sarvam_voice.json").write_text(json.dumps({"voice_id": "svc-abcd1234"}))

    res = client.get("/api/v1/echo/twin", headers=owner1)
    assert res.status_code == 200, res.text
    twin_data = res.json()
    assert twin_data["reference"]["exists"] is True and len(twin_data["reference"]["peaks"]) > 0
    assert twin_data["clone"]["status"] == "ready" and twin_data["clone"]["voice_id_masked"] == "svc-••••1234"

    # Range-capable stream for tenant 1
    audio = client.get("/api/v1/echo/twin/reference", headers={**owner1, "Range": "bytes=0-100"})
    assert audio.status_code == 206 and audio.headers["content-range"].startswith("bytes 0-100/")
    assert len(audio.content) == 101

    # Tenant 2 has no reference wav -> 404 (cannot read tenant 1's file)
    assert client.get("/api/v1/echo/twin/reference", headers=owner2).status_code == 404

    # Path traversal & cross-tenant r2_key rejected
    for bad_key in (f"../{t1.slug}/calls/a.mp3", f"{t2.id}/calls/a.mp3", f"{t1.id}/../x.mp3", "/etc/passwd"):
        r = client.post("/api/v1/echo/twin/source", json={"r2_key": bad_key}, headers=owner1)
        assert r.status_code == 400, f"expected 400 for {bad_key}, got {r.status_code}"

    # Valid tenant-scoped R2 key accepted
    good = client.post("/api/v1/echo/twin/source", json={"r2_key": f"{t1.id}/calls/demo.mp3"}, headers=owner1)
    assert good.status_code == 200 and good.json()["origin"] == "r2"
    assert client.post("/api/v1/echo/twin/source", json={"r2_key": f"{t1.id}/calls/b.mp3"}, headers=foh1).status_code == 403


def test_build_job_surfaces_clean_sarvam_audio_quality_error(client, db):
    t, owner, _ = _setup(db)
    client.post("/api/v1/echo/twin/source", json={"r2_key": f"{t.id}/calls/demo.mp3"}, headers=owner)
    with patch("app.workers.tasks.echo_tasks.build_twin.delay"):
        start = client.post("/api/v1/echo/twin/build", json={"rep_name": "Rishabh", "language": "hi-IN"}, headers=owner)
    assert start.status_code == 200
    job_id = start.json()["job_id"]

    raw_err = "headers: {'x-secret': 'leak'}, status_code: 400, body: {'error': {'message': 'Maximum 20 files per request.'}}"
    echo_service.set_build_job(t, {**echo_service.get_build_job(t, job_id), "status": "failed", "error": raw_err})
    db.commit()

    poll = client.get(f"/api/v1/echo/twin/build/{job_id}", headers=owner)
    assert poll.status_code == 200
    msg = poll.json()["error"]
    assert "x-secret" not in msg and "headers:" not in msg
    assert "20 recordings" in msg

    assert "Audio quality check failed" in echo_service.format_sarvam_error("Audio too short for cloning")
    assert "solo-rep" in echo_service.format_sarvam_error("No clean non-overlapping solo-rep segments found")


# ── 4. Hangup persistence (idempotent + spool offload) & call detail isolation ───────────────────────────────────────

def test_hangup_writes_idempotent_echo_call_with_turns_tools_and_enqueues_recording(client, db):
    t1, owner1, _ = _setup(db)
    t2, owner2, _ = _setup(db)

    class _FakeWS:
        async def send_json(self, d):
            pass

        async def close(self):
            pass

    async def _run_session():
        prof = twin.load_profile(None)
        s = vs.VobizVoiceSession(t1.slug, "echo-call-1", _FakeWS(), prof, from_number="+919845009999", to_number="+918040001234")
        s.turns.append({"speaker": "guest", "text": "Is March 10 free?", "start": 0.5, "end": 2.0})
        s.turns.append({"speaker": "echo", "text": "Ji, checking now.", "start": 2.4, "end": 4.0})
        s.tool_calls.append({"name": "availability_quote", "at": 2.2, "ok": True, "summary": "Available · ₹25000"})
        s._spool_pcm(b"\x01\x00" * 1600)
        vs.ACTIVE_SESSIONS["echo-call-1"] = s

    asyncio.run(_run_session())
    spool_file = vs.ACTIVE_SESSIONS["echo-call-1"]._spool_path

    try:
        with patch("app.workers.tasks.echo_tasks.finalize_call_recording.delay") as enqueue:
            h1 = client.post(f"/api/v1/webhooks/vobiz/{t1.slug}/echo/{SECRET}/hangup", data={"CallUUID": "echo-call-1"})
            h2 = client.post(f"/api/v1/webhooks/vobiz/{t1.slug}/echo/{SECRET}/hangup", data={"CallUUID": "echo-call-1"})
        assert h1.status_code == 200 and h1.json()["cleaned"] is True
        assert h2.status_code == 200 and h2.json()["cleaned"] is False
        assert enqueue.call_count == 1

        rows = db.query(Call).filter_by(tenant_id=t1.id, ivr_provider="echo").all()
        assert len(rows) == 1
        call = rows[0]
        assert "echo" in Call.OWN_PROVIDERS
        assert len(call.transcript_json) == 2

        # List + detail for tenant 1
        lst = client.get("/api/v1/echo/calls", headers=owner1)
        assert lst.status_code == 200 and lst.json()["total"] == 1
        assert lst.json()["items"][0]["outcome"] == "quoted"
        assert lst.json()["items"][0]["guest_phone_masked"] == "••••9999"

        detail = client.get(f"/api/v1/echo/calls/{call.id}", headers=owner1)
        assert detail.status_code == 200
        assert len(detail.json()["turns"]) == 2
        assert detail.json()["tool_calls"][0]["name"] == "availability_quote"

        # Cross-tenant detail returns 404
        assert client.get(f"/api/v1/echo/calls/{call.id}", headers=owner2).status_code == 404
    finally:
        if spool_file:
            Path(spool_file).unlink(missing_ok=True)


def test_transcribe_in_batches_enforces_sarvam_20_file_limit():
    from app.workers.tasks.echo_tasks import SARVAM_MAX_BATCH_FILES, transcribe_in_batches

    seen_sizes = []

    class _FakeBST:
        @staticmethod
        def transcribe_sarvam_batch(api_key, wav_paths, keyterms):
            assert api_key == "k"
            assert len(wav_paths) <= SARVAM_MAX_BATCH_FILES
            seen_sizes.append(len(wav_paths))
            return {p.stem: {"ok": True} for p in wav_paths}

    wavs = [Path(f"/tmp/call_{i:02d}.wav") for i in range(25)]
    out = transcribe_in_batches(_FakeBST, "k", wavs)
    assert SARVAM_MAX_BATCH_FILES == 20
    assert seen_sizes == [20, 5]
    assert len(out) == 25
