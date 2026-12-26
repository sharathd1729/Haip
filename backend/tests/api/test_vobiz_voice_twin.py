"""Sales Voice Twin on Vobiz (offline: no Sarvam, Gemini or Vobiz calls)."""
import asyncio
import json
import uuid
from datetime import date
from unittest.mock import MagicMock, patch

import pytest
from starlette.websockets import WebSocketDisconnect

from app.models.tenant import Tenant
from app.services import sales_twin_profile as twin
from app.services import vobiz_voice_session as vs
from tests.conftest import *  # noqa: F401,F403


SECRET = "echo-url-secret"


def _connect_vobiz(db, tenant_id):
    from app.core.encryption import encrypt_credentials
    from app.models.integration import Integration
    db.add(Integration(tenant_id=tenant_id, kind="vobiz", status="active", config={},
                       credentials_kms_blob=encrypt_credentials({"webhook_secret": SECRET})))
    db.commit()


def _tenant(db):
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"vt-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(t)
    db.commit()
    _connect_vobiz(db, t.id)
    return t


class FakeWS:
    def __init__(self):
        self.sent, self.closed = [], False

    async def send_json(self, d):
        self.sent.append(d)

    async def close(self, code=1000):
        self.closed = True


def _session(**kw):
    prof = kw.pop("profile", twin.load_profile(None))
    ws = FakeWS()
    return vs.VobizVoiceSession("slug", "call-1", ws, prof, **kw), ws


# 1 ── profile loader
def test_profile_loads_files_and_compiles_the_prompt(tmp_path):
    (tmp_path / "fillers").mkdir()
    (tmp_path / "fillers" / "b.pcm").write_bytes(b"\x01\x00" * 100)
    (tmp_path / "fillers" / "a.pcm").write_bytes(b"\x02\x00" * 100)
    (tmp_path / "style_dna.json").write_text(json.dumps({"rep_name": "Asha", "persona_summary": "Warm and quick",
                                                         "forbidden_habits": ["no jargon"], "language": "hi-IN"}))
    (tmp_path / "sarvam_voice.json").write_text(json.dumps({"data": {"id": "voice-123"}}))
    p = twin.load_profile(tmp_path)
    assert (p.rep_name, p.voice_id, p.loaded_from) == ("Asha", "voice-123", str(tmp_path))
    # Live Sarvam /voices/create response shape: {"status": "success", "data": {"voice_id": "svc-..."}}
    (tmp_path / "sarvam_voice.json").write_text(json.dumps({"status": "success", "data": {"voice_id": "svc-live-9"}}))
    assert twin.load_profile(tmp_path).voice_id == "svc-live-9"
    assert p.fillers[0].startswith(b"\x02") and len(p.fillers) == 2                   # sorted by name
    assert "no jargon" in p.system_prompt and "Warm and quick" not in p.system_prompt   # tone text stays out; domain rules stay
    assert "never invent a price" in p.system_prompt and "availability_quote" in p.system_prompt and "send_hold_link" in p.system_prompt


def test_profile_falls_back_when_missing_or_corrupt(tmp_path):
    p = twin.load_profile(tmp_path / "nope")
    assert p.voice_id is None and p.fillers == [] and "availability_quote" in p.system_prompt
    (tmp_path / "style_dna.json").write_text("{not json")
    assert twin.load_profile(tmp_path).voice_id is None


# 2 ── answer XML
def test_answer_returns_stream_xml_with_a_valid_token(client, db):
    t = _tenant(db)
    r = client.post(f"/api/v1/webhooks/vobiz/{t.slug}/echo/{SECRET}/answer", data={"CallUUID": "abc-123"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/xml")
    for needle in ('<Stream', 'bidirectional="true"', 'keepCallAlive="true"', "16000", f"/ws/vobiz/{t.slug}?token="):
        assert needle in r.text
    token = r.text.split("token=")[1].split("<")[0]
    assert twin.verify_ws_token(token, t.slug) == "abc-123"
    assert client.post("/api/v1/webhooks/vobiz/ghost/echo/x/answer").status_code == 404
    assert client.post(f"/api/v1/webhooks/vobiz/{t.slug}/echo/wrong/answer", data={"CallUUID": "a"}).status_code == 401
    assert client.post(f"/api/v1/webhooks/vobiz/{t.slug}/answer", data={"CallUUID": "a"}).status_code in (404, 405)


# 3 ── WS token rejection
def test_ws_rejects_bad_tokens_with_4401(client):
    good = twin.sign_ws_token("slug-a", "c1")
    expired = twin.sign_ws_token("slug-a", "c1", ttl_seconds=-5)
    forged = good[:-4] + "0000"
    for slug, token in (("slug-a", None), ("slug-a", forged), ("slug-a", expired), ("slug-b", good)):
        url = f"/ws/vobiz/{slug}" + (f"?token={token}" if token else "")
        with pytest.raises(WebSocketDisconnect) as e:
            with client.websocket_connect(url):
                pass
        assert e.value.code == 4401


def test_ws_accepts_a_good_token_registers_and_cleans_up(client):
    token = twin.sign_ws_token("slug-a", "c-live")
    with patch.object(vs, "_SarvamSTT") as stt:
        stt.return_value.open = MagicMock(side_effect=RuntimeError("offline"))
        with client.websocket_connect(f"/ws/vobiz/slug-a?token={token}") as ws:
            ws.send_json({"event": "start", "start": {"streamId": "s1", "callId": "c-live"}})
            ws.send_json({"event": "stop"})
    assert "c-live" not in vs.ACTIVE_SESSIONS


# 4 ── barge-in
def test_barge_in_clears_audio_and_stops_playback():
    async def go():
        s, ws = _session()
        s.stream_id = "stream-9"
        s.speaking = True
        task = asyncio.create_task(s.play_pcm(b"\x00" * vs.CHUNK * 50))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        await s.handle_barge_in()
        await task
        plays = [m for m in ws.sent if m["event"] == "playAudio"]
        assert s.cancel_tts.is_set() and not s.speaking and 0 < len(plays) < 50
        assert ws.sent[-1] == {"event": "clearAudio", "streamId": "stream-9"} or {"event": "clearAudio", "streamId": "stream-9"} in ws.sent
        n = len(ws.sent)
        await s.play_pcm(b"\x00" * vs.CHUNK)
        assert len(ws.sent) == n                                  # nothing plays while cancelled
        s2, ws2 = _session()
        await s2.handle_barge_in()                                # not speaking: no clearAudio
        assert ws2.sent == []
    asyncio.run(go())


# 5 ── in-process tool dispatch + filler + spoken reply
def test_llm_turn_calls_the_tool_in_process_plays_filler_then_speaks():
    async def go():
        seen = {}
        script = iter([
            {"text": None, "function_call": {"name": "availability_quote", "args": {"check_in": "2027-03-10", "check_out": "2027-03-12"}}, "parts": []},
            {"text": "Ji, available hai.", "function_call": None, "parts": []},
        ])

        async def llm(history, prompt):
            seen["history"] = list(history)
            return next(script)

        def dispatcher(slug, name, args, *, call_id, **_):
            seen["call"] = (slug, name, args, call_id)
            return {"available": True}

        async def tts(text, voice, language="hi-IN"):
            seen["spoken"] = text
            seen["language"] = language
            yield b"\x05\x00" * 400

        prof = twin.TwinProfile("R", "v1", "hi-IN", {}, "prompt", fillers=[b"\x09\x00" * 400])
        s, ws = _session(profile=prof, llm_turn_fn=llm, tool_dispatcher=dispatcher, tts_stream_fn=tts)
        await s.run_llm_turn("Is 10 March free?")
        assert seen["call"] == ("slug", "availability_quote", {"check_in": "2027-03-10", "check_out": "2027-03-12"}, "call-1")
        assert seen["spoken"] == "Ji, available hai."
        plays = [m["media"]["payload"] for m in ws.sent if m["event"] == "playAudio"]
        assert len(plays) >= 2                                          # filler, then the reply
        assert s.history[-2]["parts"][0]["functionResponse"]["response"] == {"available": True}
    asyncio.run(go())


@pytest.mark.parametrize("name,args", [
    ("availability_quote", {"check_in": "2027-03-10", "check_out": "2027-03-12", "adults": 2}),
    ("negotiate", {"property_id": "p", "check_in": "2027-03-10", "check_out": "2027-03-12", "base_total": 100, "requested_total": 90}),
    ("send_hold_link", {"idempotency_key": "k" * 8, "property_id": "p", "check_in": "2027-03-10", "check_out": "2027-03-12",
                        "guest_phone": "+919845612345", "amount": 50}),
])
def test_dispatch_tool_calls_the_exact_service_and_never_raises(db, name, args):
    t = _tenant(db)
    with patch(f"app.services.voice_tools_service.{name}", return_value={"ok": 1}) as fn:
        vs._KNOWN[name] = fn
        out = vs.dispatch_tool(t.slug, name, args, call_id="c9", db_factory=lambda: db)
    assert out == {"ok": 1} and fn.call_args.kwargs["call_id"] == "c9"
    if "check_in" in args:
        assert fn.call_args.kwargs["check_in"] == date(2027, 3, 10)
    boom = MagicMock(side_effect=vs.tools.ConflictError("Those dates are no longer available."))
    vs._KNOWN[name] = boom
    assert vs.dispatch_tool(t.slug, name, args, call_id="c9", db_factory=lambda: db) == {"error": "Those dates are no longer available."}
    assert vs.dispatch_tool(t.slug, "nope", {}, call_id="c9")["error"].startswith("Unknown tool")
    assert vs.dispatch_tool("ghost", name, args, call_id="c9", db_factory=lambda: db) == {"error": "Workspace not found"}


@pytest.fixture(autouse=True)
def _restore_tools():
    saved = dict(vs._KNOWN)
    yield
    vs._KNOWN.clear()
    vs._KNOWN.update(saved)


# 6 ── hangup
def test_hangup_closes_and_removes_the_session_idempotently(client, db):
    t = _tenant(db)
    s, ws = _session()
    vs.ACTIVE_SESSIONS["call-1"] = s
    url = f"/api/v1/webhooks/vobiz/{t.slug}/echo/{SECRET}/hangup"
    assert client.post(url, data={"CallUUID": "call-1"}).json() == {"status": "ok", "cleaned": True}
    assert s.closed and ws.closed and "call-1" not in vs.ACTIVE_SESSIONS
    assert client.post(url, data={"CallUUID": "call-1"}).json() == {"status": "ok", "cleaned": False}
    assert client.post("/api/v1/webhooks/vobiz/ghost/echo/x/hangup", data={"CallUUID": "x"}).status_code == 404


# 7 ── Sarvam 0.1.33 wire format guards
def test_sarvam_stt_uses_real_sdk_wire_format():
    async def go():
        sent, calls, barge = [], [], []
        s, _ = _session()

        async def _barge():
            barge.append(True)

        s.handle_barge_in = _barge
        s.on_transcript = lambda text, language=None, confidence=None: calls.append((text, language, confidence))
        stt = vs._SarvamSTT(s)

        class _FakeConn:
            async def send_realtime_audio_input(self, msg):
                sent.append(msg)

        stt._conn = _FakeConn()
        await stt.send_audio(b"\x01\x02")
        assert sent[0].event == "audio_input" and sent[0].audio == "AQI="

        from sarvamai.types.realtime_vad_speech_start import RealtimeVadSpeechStart
        from sarvamai.types.realtime_transcript_partial import RealtimeTranscriptPartial
        from sarvamai.types.realtime_transcript_final import RealtimeTranscriptFinal
        from sarvamai.types.realtime_error import RealtimeError

        await stt._handle_event(RealtimeVadSpeechStart(utterance_idx=0))
        await stt._handle_event(RealtimeTranscriptPartial(utterance_idx=0, text="partial ignore"))
        await stt._handle_event(RealtimeTranscriptFinal(utterance_idx=0, text="Hello ji", language="hi-IN", language_confidence=0.9))
        await stt._handle_event(RealtimeError(code="invalid_config", is_fatal=False, message="ignored"))
        await asyncio.sleep(0)
        assert barge == [] and calls == [("Hello ji", "hi-IN", 0.9)]      # Echo is silent here, so nothing to cut off
    asyncio.run(go())


class _CloneWS:
    """A scripted Sarvam clone socket: each flush is answered with the next scripted reply."""
    def __init__(self, replies, fail_first_send=False):
        self.sent, self.closed, self._replies, self._out, self._fail = [], False, list(replies), [], fail_first_send

    async def send(self, raw):
        if self._fail:
            self._fail = False
            raise ConnectionError("dropped")
        msg = json.loads(raw)
        self.sent.append(msg)
        if msg["type"] == "flush" and self._replies:
            self._out.extend(self._replies.pop(0))

    def __aiter__(self):
        return self

    async def __anext__(self):
        if not self._out:
            raise StopAsyncIteration
        return self._out.pop(0)

    async def close(self):
        self.closed = True


def _audio(b):
    import base64 as b64
    return json.dumps({"type": "audio", "data": {"audio": b64.b64encode(b).decode()}})


_FINAL = json.dumps({"type": "event", "data": {"event_type": "final"}})


def _connector(sockets):
    made = []

    async def _connect(url, **kw):
        ws = sockets[len(made)]
        made.append((url, kw.get("extra_headers"), ws))
        return ws
    return _connect, made


def test_tts_keeps_one_connection_and_sends_config_only_when_the_language_changes():
    async def go():
        ws = _CloneWS([[_audio(b"\x03\x04"), _FINAL], [_audio(b"\x05\x06"), _FINAL], [_audio(b"\x07\x08"), _FINAL]])
        connect, made = _connector([ws])
        tts = vs._SarvamTTS()
        with patch("websockets.connect", side_effect=connect):
            one = [c async for c in tts.stream("Hello there", "svc-1", "en-IN")]
            two = [c async for c in tts.stream("Anything else", "svc-1", "en-IN")]
            three = [c async for c in tts.stream("Haan ji", "svc-1", "hi-IN")]
        assert (one, two, three) == ([b"\x03\x04"], [b"\x05\x06"], [b"\x07\x08"])
        assert len(made) == 1 and made[0][0] == "wss://api.sarvam.ai/voices/clone/ws" and "api-subscription-key" in made[0][1]
        configs = [m for m in ws.sent if m["type"] == "config"]
        assert [c["data"]["target_language_code"] for c in configs] == ["en-IN", "hi-IN"]
        assert configs[0]["data"] == {"voice_id": "svc-1", "target_language_code": "en-IN", "output_audio_codec": "linear16",
                                      "speech_sample_rate": 16000, "temperature": 0.35}
        assert [m["type"] for m in ws.sent][:3] == ["config", "text", "flush"]
        with patch("websockets.connect", side_effect=AssertionError("should not connect")):
            assert [c async for c in tts.stream("Namaste", None, "hi-IN")] == []     # no voice id: nothing, no socket
    asyncio.run(go())


def test_tts_reconnects_once_when_the_socket_drops_before_any_audio():
    async def go():
        bad, good = _CloneWS([], fail_first_send=True), _CloneWS([[_audio(b"\x01\x02"), _FINAL]])
        connect, made = _connector([bad, good])
        tts = vs._SarvamTTS()
        with patch("websockets.connect", side_effect=connect):
            chunks = [c async for c in tts.stream("Hello", "svc-1", "en-IN")]
        assert chunks == [b"\x01\x02"] and len(made) == 2 and bad.closed
    asyncio.run(go())


def test_tts_drops_the_socket_after_an_interrupted_reply_so_stale_audio_is_never_replayed():
    async def go():
        first = _CloneWS([[_audio(b"\x01\x02"), _audio(b"\x03\x04"), _FINAL]])
        second = _CloneWS([[_audio(b"\x09\x09"), _FINAL]])
        connect, made = _connector([first, second])
        tts = vs._SarvamTTS()
        with patch("websockets.connect", side_effect=connect):
            gen = tts.stream("A long answer", "svc-1", "en-IN")
            assert await gen.__anext__() == b"\x01\x02"
            await gen.aclose()                                    # barge-in: the caller spoke over it
            assert first.closed
            assert [c async for c in tts.stream("Next", "svc-1", "en-IN")] == [b"\x09\x09"]
        assert len(made) == 2
    asyncio.run(go())

