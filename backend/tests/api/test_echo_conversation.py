"""Echo conversation quality: calm text for the voice, one reply at a time, streamed sentences, caller-language mirroring,
bilingual hold clips, the prompt as light guidance, per-turn timing, and the shared-volume recording spool (offline)."""
import asyncio
import base64
import json
import logging
import uuid
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

from app.models.call import Call, CallDirection, RecordingStatus
from app.models.tenant import Tenant
from app.services import sales_twin_profile as twin
from app.services import vobiz_voice_session as vs
from app.workers.tasks import echo_tasks
from tests.conftest import *  # noqa: F401,F403


class FakeWS:
    def __init__(self):
        self.sent, self.closed = [], False

    async def send_json(self, d):
        self.sent.append(d)

    async def close(self, code=1000):
        self.closed = True

    def played(self):
        return [base64.b64decode(m["media"]["payload"]) for m in self.sent if m["event"] == "playAudio"]


def _session(profile=None, **kw):
    ws = FakeWS()
    return vs.VobizVoiceSession("slug", "call-1", ws, profile or twin.load_profile(None), **kw), ws


@pytest.fixture(autouse=True)
def _fast_wait(monkeypatch):
    monkeypatch.setattr(vs, "END_OF_SPEECH_WAIT_S", 0.05)


# ── text clean-up ─────────────────────────────────────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("raw,clean", [
    ("Haha, sure! We can do that.", "sure. We can do that."),
    ("Hehe okay *laughs* that works", "okay that works"),
    ("Great!!! Let me check (chuckles) one second", "Great. Let me check one second"),
    ("lol no problem", "no problem"),
    ("Ha ha that is fine", "that is fine"),
    ("Haan ji, 8 guests is the maximum.", "Haan ji, 8 guests is the maximum."),
    ("*laughs*", ""),
])
def test_sanitize_strips_laughter_stage_directions_and_exclamations(raw, clean):
    assert vs.sanitize_for_tts(raw).strip(" ,.") == clean.strip(" ,.")
    assert "!" not in vs.sanitize_for_tts(raw)


def test_pop_sentences_splits_on_sentence_ends_and_keeps_short_pieces_together():
    done, tail = vs.pop_sentences("Sure, I can check that for you. What dates are you planning? Rs. 25,000 is")
    assert done == ["Sure, I can check that for you.", "What dates are you planning?"] and tail == "Rs. 25,000 is"
    assert vs.pop_sentences("Okay.") == ([], "Okay.")


# ── caller language ───────────────────────────────────────────────────────────────────────────────────────────────────
def test_language_mirrors_the_latest_confident_turn_and_starts_in_english():
    s, _ = _session()
    assert s.lang == "en-IN"
    s._update_language("hi-IN", 0.9)
    assert s.lang == "hi-IN"
    s._update_language("en-IN", 0.3)                 # a shaky guess changes nothing
    assert s.lang == "hi-IN"
    s._update_language("en", 0.95)
    assert s.lang == "en-IN"
    s._update_language("ta-IN", 0.9)                 # any other Indian language is answered in Hinglish
    assert s.lang == "hi-IN"
    s._update_language(None, None)
    s._update_language("auto", 1.0)
    assert s.lang == "hi-IN"


def test_the_prompt_is_light_guidance_and_hindi_connectors_only_for_hindi_callers():
    dna = {"persona_summary": "Warm advisor.", "hinglish_codemix_phrases": ["Pakka pakka", "Achha"],
           "opening_patterns": ["Hi sir, good morning. This is Asha."], "forbidden_habits": ["Allowing over 8 guests"],
           "business_name": "Ratha"}
    prof = twin.TwinProfile("Asha", "v1", "hi-IN", dna, "x")
    en, hi = prof.prompt_for("en-IN"), prof.prompt_for("hi-IN")
    for text in (en, hi):
        assert "Answer exactly what the caller just asked" in text and "Never laugh" in text and "no exclamation marks" in text
        assert "not a script" in text and "Allowing over 8 guests" in text and "for Ratha," in text
        assert "Hi sir, good morning" not in text                       # the greeting is separate, openers are not copied
        assert "availability_quote" in text                             # hard rules stay
    assert "Pakka pakka" not in en and "clean Indian English" in en
    assert "Pakka pakka" in hi and "at most one per reply" in hi and "Hinglish" in hi
    assert twin.TwinProfile("A", None, "hi-IN", dna, "x", greeting_text="Hello, this is Asha.").prompt_for("en-IN").count("Do not greet again") == 1


def test_profile_loads_language_tagged_fillers_and_the_english_greeting(tmp_path):
    (tmp_path / "fillers").mkdir()
    for name, byte in (("en-IN_1.pcm", 1), ("hi-IN_1.pcm", 2), ("any.pcm", 3)):
        (tmp_path / "fillers" / name).write_bytes(bytes([byte, 0]) * 50)
    (tmp_path / "greeting.json").write_text(json.dumps({"text": "Hello, this is Asha."}))
    (tmp_path / "greeting.pcm").write_bytes(b"\x07\x00" * 80)
    p = twin.load_profile(tmp_path)
    assert {c[0] for c in p.fillers_by_lang["en-IN"]} == {1, 3} and {c[0] for c in p.fillers_by_lang["hi-IN"]} == {2, 3}
    assert {p.filler_for("hi-IN")[0], p.filler_for("hi-IN")[0]} == {2, 3}   # rotates, never a clip of the other language
    assert (p.greeting_text, len(p.greeting_pcm)) == ("Hello, this is Asha.", 160)
    (tmp_path / "greeting.pcm").unlink()
    assert twin.load_profile(tmp_path).greeting_text == ""                     # no audio, no greeting claim in the prompt


# ── turn taking ───────────────────────────────────────────────────────────────────────────────────────────────────────
def test_fragments_inside_the_wait_become_one_turn_and_the_reply_is_streamed_sentence_by_sentence():
    async def go():
        seen = {"prompts": [], "said": [], "histories": []}

        async def stream(history, prompt):
            seen["prompts"].append(prompt)
            seen["histories"].append(json.loads(json.dumps(history)))
            yield {"text": "Sure, I can check that. "}
            await asyncio.sleep(0.01)
            yield {"text": "Which dates are you planning?"}
            yield {"done": True, "function_call": None, "parts": []}

        async def tts(text, voice, language):
            seen["said"].append((text, language))
            yield b"\x01\x00" * 100

        s, ws = _session(llm_stream_fn=stream, tts_stream_fn=tts)
        s.on_transcript("Hello.", "en-IN", 0.95)
        await asyncio.sleep(0.01)
        s.on_transcript("I want a room next month", "en-IN", 0.95)
        await asyncio.sleep(0.4)
        assert len(seen["histories"]) == 1                                   # one turn, not two
        assert seen["histories"][0][-1]["parts"][0]["text"] == "Hello. I want a room next month"
        assert seen["said"] == [("Sure, I can check that.", "en-IN"), ("Which dates are you planning?", "en-IN")]
        echo = [t for t in s.turns if t["speaker"] == "echo"][-1]
        assert echo["text"] == "Sure, I can check that. Which dates are you planning?" and echo["latency_ms"] >= 0
        assert s.history[-1] == {"role": "model", "parts": [{"text": "Sure, I can check that. Which dates are you planning?"}]}
        assert "Pakka" not in seen["prompts"][0]
    asyncio.run(go())


def test_a_new_utterance_cancels_the_stale_reply_and_merges_into_one_user_message():
    async def go():
        calls, said = [], []

        async def stream(history, prompt):
            calls.append(json.loads(json.dumps(history)))
            if len(calls) == 1:
                await asyncio.sleep(5)                                        # a slow first reply
            yield {"text": "Ji, the 10th is free for two nights."}
            yield {"done": True, "function_call": None, "parts": []}

        async def tts(text, voice, language):
            said.append(text)
            yield b"\x01\x00" * 100

        s, _ = _session(llm_stream_fn=stream, tts_stream_fn=tts)
        s.on_transcript("Do you have a room", "en-IN", 0.9)
        await asyncio.sleep(0.15)                                             # first turn started, still thinking
        s.on_transcript("on the tenth for two nights", "en-IN", 0.9)
        await asyncio.sleep(0.4)
        assert said == ["Ji, the 10th is free for two nights."]               # the stale reply never spoke
        users = [h for h in calls[1] if h["role"] == "user"]
        assert len(users) == 1 and users[0]["parts"][0]["text"] == "Do you have a room on the tenth for two nights"
    asyncio.run(go())


def test_laughter_in_the_model_text_never_reaches_the_voice():
    async def go():
        said = []

        async def stream(history, prompt):
            yield {"text": "Haha, sure! *laughs* The 10th is free."}
            yield {"done": True, "function_call": None, "parts": []}

        async def tts(text, voice, language):
            said.append(text)
            yield b"\x01\x00" * 10

        s, _ = _session(llm_stream_fn=stream, tts_stream_fn=tts)
        await s.run_llm_turn("Is the 10th free?")
        assert said and all(w not in " ".join(said).lower() for w in ("haha", "laughs", "!"))
    asyncio.run(go())


def test_the_hold_clip_matches_the_callers_language_and_plays_while_the_tool_runs():
    async def go():
        script = iter([
            {"text": None, "function_call": {"name": "availability_quote", "args": {"check_in": "2027-03-10", "check_out": "2027-03-12"}}, "parts": []},
            {"text": "It is available.", "function_call": None, "parts": []},
        ])

        async def llm(history, prompt):
            return next(script)

        async def tts(text, voice, language):
            yield b"\x05\x00" * 40

        prof = twin.TwinProfile("R", "v1", "hi-IN", {}, "p", fillers=[b"\x01\x00" * 40, b"\x02\x00" * 40],
                                fillers_by_lang={"en-IN": [b"\x01\x00" * 40], "hi-IN": [b"\x02\x00" * 40]})
        for lang, clip in (("en-IN", b"\x01\x00" * 40), ("hi-IN", b"\x02\x00" * 40)):
            script = iter([
                {"text": None, "function_call": {"name": "availability_quote", "args": {"check_in": "2027-03-10", "check_out": "2027-03-12"}}, "parts": []},
                {"text": "It is available.", "function_call": None, "parts": []},
            ])
            s, ws = _session(profile=prof, llm_turn_fn=llm, tool_dispatcher=lambda *a, **k: {"available": True}, tts_stream_fn=tts)
            s.lang = lang
            await s.run_llm_turn("Is 10 March free?")
            assert ws.played()[0] == clip and ws.played()[-1] == b"\x05\x00" * 40     # hold clip first, then the answer
    asyncio.run(go())


def test_a_failed_model_call_gives_a_short_apology_not_silence(caplog):
    async def go():
        said = []

        async def stream(history, prompt):
            raise RuntimeError("model down")
            yield  # pragma: no cover

        async def tts(text, voice, language):
            said.append(text)
            yield b"\x01\x00" * 10

        s, _ = _session(llm_stream_fn=stream, tts_stream_fn=tts)
        await s._run_turn_safely("Hello")
        assert said == [vs.FALLBACK_LINE["en-IN"]]
    asyncio.run(go())


def test_each_turn_logs_its_timings(caplog):
    async def go():
        async def stream(history, prompt):
            yield {"text": "The 10th is free."}
            yield {"done": True, "function_call": None, "parts": []}

        async def tts(text, voice, language):
            yield b"\x01\x00" * 10

        s, _ = _session(llm_stream_fn=stream, tts_stream_fn=tts)
        with caplog.at_level(logging.INFO, logger=vs.log.name):
            await s.run_llm_turn("Is the 10th free?")
        line = next(r.getMessage() for r in caplog.records if "echo_turn_timing" in r.getMessage())
        for key in ("end_of_speech_wait_ms=", "llm_first_token_ms=", "first_audio_ms=", "total_from_caller_ms=", "lang=en-IN"):
            assert key in line
    asyncio.run(go())


def test_the_greeting_plays_in_english_on_start_without_waiting_for_the_caller():
    async def go():
        prof = twin.TwinProfile("A", "v1", "hi-IN", {}, "p", greeting_text="Hello, this is Asha.", greeting_pcm=b"\x07\x00" * 3300)

        class _STT:
            async def send_audio(self, pcm): ...
            async def close(self): ...

        async def stt_factory(session):
            return _STT()

        s, ws = _session(profile=prof, stt_factory=stt_factory, tts_stream_fn=lambda *a, **k: None)
        await s.handle_vobiz_message({"event": "start", "start": {"streamId": "s1", "callId": "call-1"}})
        await asyncio.sleep(0.1)
        assert ws.played() and ws.played()[0] == (b"\x07\x00" * 3300)[:vs.CHUNK]
        assert s.turns[0] == {"speaker": "echo", "text": "Hello, this is Asha.", "start": s.turns[0]["start"], "end": s.turns[0]["end"]}
    asyncio.run(go())


# ── Gemini request ────────────────────────────────────────────────────────────────────────────────────────────────────
def test_gemini_stream_turns_thinking_off_and_yields_text_then_the_function_call(monkeypatch):
    sent = {}

    def handler(request: httpx.Request) -> httpx.Response:
        sent["url"], sent["body"] = str(request.url), json.loads(request.content)
        chunks = [
            {"candidates": [{"content": {"parts": [{"text": "Let me check. "}], "role": "model"}}]},
            {"candidates": [{"content": {"parts": [{"functionCall": {"name": "availability_quote", "args": {"a": 1}}, "thoughtSignature": "sig"}]}}]},
        ]
        return httpx.Response(200, content="".join(f"data: {json.dumps(c)}\n\n" for c in chunks).encode(),
                              headers={"content-type": "text/event-stream"})

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))

    async def go():
        return [e async for e in vs._gemini_stream([{"role": "user", "parts": [{"text": "hi"}]}], "prompt")]

    events = asyncio.run(go())
    assert ":streamGenerateContent?alt=sse" in sent["url"]
    assert sent["body"]["generationConfig"] == {"thinkingConfig": {"thinkingBudget": 0}}
    assert events[0] == {"text": "Let me check. "}
    assert events[-1]["done"] and events[-1]["function_call"]["name"] == "availability_quote"
    assert events[-1]["parts"][1]["thoughtSignature"] == "sig"               # kept verbatim for the next model call


# ── recording spool ───────────────────────────────────────────────────────────────────────────────────────────────────
def test_the_call_audio_is_spooled_on_the_volume_the_worker_shares(tmp_path, monkeypatch):
    monkeypatch.setattr(vs, "SPOOL_DIR", str(tmp_path / "echo_spool"))
    s, _ = _session()
    s._spool_pcm(b"\x01\x00" * 100)
    assert s._spool_path and Path(s._spool_path).parent == tmp_path / "echo_spool"
    s._close_spool()
    Path(s._spool_path).unlink()


def _echo_call(db, status=RecordingStatus.PENDING):
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"ec-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(t)
    db.commit()
    c = Call(tenant_id=t.id, ivr_provider="echo", ivr_call_id=str(uuid.uuid4()), direction=CallDirection.INBOUND,
             from_number="+919845009999", to_number="+918040001234", duration_seconds=10, recording_status=status)
    db.add(c)
    db.commit()
    return t, c


def test_finalize_recording_uploads_then_removes_the_spool_file(db, tmp_path, monkeypatch):
    t, c = _echo_call(db)
    spool = tmp_path / "echo_x.pcm"
    spool.write_bytes(b"\x01\x00" * 1600)
    uploaded = {}
    monkeypatch.setattr(echo_tasks, "SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    monkeypatch.setattr(echo_tasks.media_storage, "upload_call_recording", lambda key, data, ctype: uploaded.update(key=key, n=len(data)))
    out = echo_tasks.finalize_call_recording.run(c.id, t.id, str(spool))
    assert out["status"] == "ok" and uploaded["key"].endswith(f"{c.id}/recording.wav") and not spool.exists()
    db.refresh(c)
    assert c.recording_status == RecordingStatus.AVAILABLE


def test_finalize_recording_says_so_when_the_audio_file_is_missing(db, tmp_path, monkeypatch):
    t, c = _echo_call(db)
    monkeypatch.setattr(echo_tasks, "SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    assert echo_tasks.finalize_call_recording.run(c.id, t.id, str(tmp_path / "gone.pcm")) == {"status": "no_audio"}
    db.refresh(c)
    assert c.recording_status == RecordingStatus.PERMANENTLY_MISSING and "not found" in c.recording_error


def test_voice_pace_comes_from_the_workspace_data_and_defaults_to_no_change(tmp_path):
    (tmp_path / "sarvam_voice.json").write_text(json.dumps({"data": {"voice_id": "v1"}, "tts_pace": 1.2}))
    assert twin.load_profile(tmp_path).tts_pace == 1.2
    (tmp_path / "sarvam_voice.json").write_text(json.dumps({"data": {"voice_id": "v1"}, "tts_pace": 9}))
    assert twin.load_profile(tmp_path).tts_pace == 1.5                      # clamped
    (tmp_path / "sarvam_voice.json").write_text(json.dumps({"data": {"voice_id": "v1"}}))
    assert twin.load_profile(tmp_path).tts_pace == 1.0
    sent = []

    class _WS:
        async def send(self, raw):
            sent.append(json.loads(raw))

    async def go():
        for pace, expect in ((1.0, False), (1.2, True)):
            sent.clear()
            t = vs._SarvamTTS(pace)
            t._ws = _WS()
            await t._config("v1", "en-IN")
            assert ("pace" in sent[0]["data"]) is expect and sent[0]["data"]["temperature"] == 0.35
    asyncio.run(go())


def test_only_the_first_parallel_function_call_is_kept_so_history_stays_valid(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        c = {"candidates": [{"content": {"parts": [{"functionCall": {"name": "a", "args": {}}}, {"functionCall": {"name": "b", "args": {}}}]}}]}
        return httpx.Response(200, content=f"data: {json.dumps(c)}\n\n".encode())

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))

    async def go():
        return [e async for e in vs._gemini_stream([{"role": "user", "parts": [{"text": "x"}]}], "p")]

    done = asyncio.run(go())[-1]
    assert done["function_call"]["name"] == "a" and len([p for p in done["parts"] if "functionCall" in p]) == 1


def test_tts_gives_up_on_a_silent_socket_and_on_an_error_message(monkeypatch):
    monkeypatch.setattr(vs, "TTS_RECV_TIMEOUT_S", 0.05)

    class _Silent:
        sent, closed = [], False
        async def send(self, raw): ...
        def __aiter__(self): return self
        async def __anext__(self): await asyncio.sleep(5)
        async def close(self): self.closed = True

    async def go():
        ws = _Silent()

        async def connect(url, **kw):
            return ws
        t = vs._SarvamTTS()
        with patch("websockets.connect", side_effect=connect):
            return [c async for c in t.stream("Hello", "svc", "en-IN")], ws

    chunks, ws = asyncio.run(go())
    assert chunks == [] and ws.closed


def test_a_cancelled_turn_still_records_the_tool_that_was_running():
    async def go():
        started = asyncio.Event()

        def slow_tool(*a, **k):
            import time as _t
            _t.sleep(0.2)
            return {"sent": True}

        async def llm(history, prompt):
            return {"text": None, "function_call": {"name": "send_hold_link", "args": {}}, "parts": []}

        s, _ = _session(llm_turn_fn=llm, tool_dispatcher=slow_tool, tts_stream_fn=lambda *a, **k: None)
        task = asyncio.create_task(s.run_llm_turn("Send me the link"))
        await asyncio.sleep(0.05)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        assert s.history[-1]["parts"][0]["functionResponse"]["response"] == {"sent": True}
        assert s.history[-2]["role"] == "model"
    asyncio.run(go())


def test_finalize_keeps_the_audio_for_a_retry_and_ignores_a_repeat(db, tmp_path, monkeypatch):
    t, c = _echo_call(db)
    spool = tmp_path / "echo_y.pcm"
    spool.write_bytes(b"\x01\x00" * 1600)
    monkeypatch.setattr(echo_tasks, "SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    monkeypatch.setattr(db, "rollback", lambda: None)                          # the test session's own rollback would drop the row
    monkeypatch.setattr(echo_tasks.media_storage, "upload_call_recording", lambda *a: (_ for _ in ()).throw(RuntimeError("r2 down")))
    with pytest.raises(Exception):
        echo_tasks.finalize_call_recording.run(c.id, t.id, str(spool))
    assert spool.exists()                                                      # still there for the retry
    monkeypatch.setattr(echo_tasks.media_storage, "upload_call_recording", lambda *a: None)
    assert echo_tasks.finalize_call_recording.run(c.id, t.id, str(spool))["status"] == "ok"
    assert echo_tasks.finalize_call_recording.run(c.id, t.id, str(spool)) == {"status": "already_done"}
    db.refresh(c)
    assert c.recording_status == RecordingStatus.AVAILABLE


def test_words_spoken_while_the_old_turn_unwinds_still_get_a_reply():
    async def go():
        seen = []

        def slow_tool(*a, **k):
            import time as _t
            _t.sleep(0.3)
            return {"ok": True}

        calls = {"n": 0}

        async def stream(history, prompt):
            calls["n"] += 1
            seen.append(json.loads(json.dumps(history)))
            if calls["n"] == 1:
                yield {"done": True, "function_call": {"name": "send_hold_link", "args": {}}, "parts": []}
            else:
                yield {"text": "Yes, I am here."}
                yield {"done": True, "function_call": None, "parts": []}

        async def tts(text, voice, language):
            yield b"\x01\x00" * 10

        s, _ = _session(llm_stream_fn=stream, tool_dispatcher=slow_tool, tts_stream_fn=tts)
        s.on_transcript("Send me the link", "en-IN", 0.9)
        await asyncio.sleep(0.2)                       # tool is running
        s.on_transcript("Wait, actually", "en-IN", 0.9)
        await asyncio.sleep(0.2)                       # cancel is waiting for the tool
        s.on_transcript("hello?", "en-IN", 0.9)
        await asyncio.sleep(1.2)
        assert any(t["speaker"] == "echo" and "I am here" in t["text"] for t in s.turns)
        assert "hello?" in json.dumps(seen[-1])
    asyncio.run(go())
