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
    monkeypatch.setattr(vs, "COMPLETE_WAIT_S", 0.05)
    monkeypatch.setattr(vs, "HESITATION_WAIT_S", 0.2)
    monkeypatch.setattr(vs, "COMFORT_NOISE", False)             # tests that want room tone turn it on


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


def test_the_prompt_keeps_domain_facts_and_drops_every_verbal_tic():
    dna = {"persona_summary": "Warm advisor.", "hinglish_codemix_phrases": ["Pakka pakka", "Achha"], "tone_markers": ["says Haan ji a lot"],
           "ideal_call_flow": ["Open with a joke"], "discovery_questions": ["Which dates?"],
           "opening_patterns": ["Hi sir, good morning. This is Asha."], "forbidden_habits": ["Allowing over 8 guests"],
           "objection_playbooks": ["JLR tie-ups mean overnight parking with 6A/16A sockets"], "business_name": "Ratha"}
    prof = twin.TwinProfile("Asha", "v1", "hi-IN", dna, "x")
    for lang in ("en-IN", "hi-IN"):
        text = prof.prompt_for(lang)
        assert "Answer exactly what the caller just asked" in text and "Never laugh" in text and "no exclamation marks" in text
        assert "Allowing over 8 guests" in text and "6A/16A" in text and "for Ratha," in text and "availability_quote" in text
        for tic in ("Pakka", "Haan ji", "Warm advisor", "joke", "Which dates?", "good morning"):
            assert tic not in text
    assert "clean Indian English" in prof.prompt_for("en-IN") and "Hinglish" in prof.prompt_for("hi-IN")
    assert twin.TwinProfile("A", None, "hi-IN", dna, "x", greeting_text="Hello, this is Asha.").prompt_for("en-IN").count("Do not greet again") == 1


def test_the_prompt_carries_todays_ist_date_the_year_rule_and_what_the_caller_already_said():
    from datetime import date
    text = twin.TwinProfile("A", None, "hi-IN", {}, "x").prompt_for("en-IN", today=date(2026, 12, 26), facts="dates 2027-01-01 to 2027-01-02, 8 guests")
    assert "Today is Saturday, 26 December 2026" in text
    assert "never ask which year" in text and "before today" in text and "2027" in text
    assert "do not ask again): dates 2027-01-01 to 2027-01-02, 8 guests" in text
    assert "Today is" not in twin.TwinProfile("A", None, "hi-IN", {}, "x").prompt_for("en-IN")


def test_past_dates_roll_to_the_next_future_occurrence_keeping_the_stay_length():
    from datetime import date
    from app.services.voice_tools_service import roll_dates_forward as roll
    today = date(2026, 12, 26)
    assert roll(date(2026, 1, 1), date(2026, 1, 2), today) == (date(2027, 1, 1), date(2027, 1, 2), True)
    assert roll(date(2026, 12, 28), date(2026, 12, 30), today) == (date(2026, 12, 28), date(2026, 12, 30), False)
    assert roll(date(2026, 12, 20), date(2026, 12, 22), today) == (date(2027, 12, 20), date(2027, 12, 22), True)
    assert roll(date(2024, 2, 29), date(2024, 3, 2), date(2026, 12, 26)) == (date(2027, 2, 28), date(2027, 3, 2), True)
    assert roll(date(2026, 1, 5), date(2026, 1, 5), today) == (date(2026, 1, 5), date(2026, 1, 5), False)     # bad range is left to the tool


def test_the_caller_dates_and_guest_count_are_remembered_and_sent_to_the_model_every_turn():
    s, _ = _session()
    s._note_facts_from_speech("So, total 8 guests.")
    assert s.facts["guests"] == 8
    s._note_facts_from_speech("we are four people")
    assert s.facts["guests"] == 4
    s._note_facts_from_tool({"check_in": "2026-01-01", "check_out": "2026-01-02", "adults": 4},
                            {"dates_used": {"check_in": "2027-01-01", "check_out": "2027-01-02"}})
    prompt = s._prompt()
    assert "dates 2027-01-01 to 2027-01-02, 4 guests" in prompt and "Today is" in prompt
    s._note_facts_from_tool({"check_in": "2030-01-01", "check_out": "2030-01-02", "adults": 9}, {"error": "x"})   # a failed call changes nothing
    assert s.facts["check_in"] == "2027-01-01" and s.facts["guests"] == 4
    s._note_facts_from_tool({"adults": 2, "children": "1"}, {"ok": True})           # odd argument types never raise
    assert s.facts["guests"] == 3
    s._note_facts_from_tool({"adults": None, "children": {}}, {"ok": True})
    s._note_facts_from_speech("2 adults and 6 kids, 8 in all")
    assert s.facts["guests"] == 8                                                  # a stated total wins
    s._note_facts_from_speech("2 adults and 6 kids")
    s._note_facts_from_speech("2 people per room")
    assert s.facts["guests"] == 8                                                  # mixed phrases are left to the tool call
    s._note_facts_from_tool({"check_in": "2020-01-01", "check_out": "2020-01-02"}, {"ok": True})     # negotiate: no dates_used, raw args ignored
    assert s.facts["check_in"] == "2027-01-01"


def test_the_real_timings_and_voice_temperature(monkeypatch):
    monkeypatch.undo()                                  # drop the suite's shortened waits to see the real defaults
    assert (vs.COMPLETE_WAIT_S, vs.HESITATION_WAIT_S, vs.BARGE_IN_MIN_SPEECH_S, vs.BARGE_IN_MIN_WORDS) == (0.35, 1.1, 0.45, 2)
    assert vs.TTS_TEMPERATURE == 0.35 and vs.COMFORT_NOISE_DBFS == -48.0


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


# ── backchannels ──────────────────────────────────────────────────────────────────────────────────────────────────────
def _bc_profile(**kw):
    return twin.TwinProfile("R", "v1", "hi-IN", {}, "p", backchannels_by_lang={"en-IN": [b"\x01\x00" * 50, b"\x02\x00" * 50],
                                                                               "hi-IN": [b"\x03\x00" * 50]}, **kw)


def test_backchannel_clips_load_by_language_and_oversize_ones_are_dropped(tmp_path):
    (tmp_path / "backchannels").mkdir()
    for name, size in (("en-IN_1.pcm", 100), ("hi-IN_1.pcm", 100), ("noprefix.pcm", 100), ("en-IN_9.pcm", 100_000)):
        (tmp_path / "backchannels" / name).write_bytes(b"\x01\x00" * (size // 2))
    p = twin.load_profile(tmp_path)
    assert {k: len(v) for k, v in p.backchannels_by_lang.items()} == {"en-IN": 1, "hi-IN": 1}
    assert p.backchannel_for("hi-IN") and twin.load_profile(None).backchannel_for("en-IN") is None


def test_backchannel_only_after_a_long_unbroken_stretch_and_then_not_again_for_a_while():
    async def go():
        s, ws = _session(profile=_bc_profile())
        now = vs.time.monotonic()
        assert not s._backchannel_due(now)                                  # nobody is talking
        s.note_speech_started()
        t0 = s._speech_started_at
        assert not s._backchannel_due(t0 + 2.0)                             # short turn: stay quiet
        assert s._backchannel_due(t0 + vs.BACKCHANNEL_MIN_TALK_S + 0.1)
        s._last_backchannel = t0 + 3.5
        assert not s._backchannel_due(t0 + 3.6 + vs.BACKCHANNEL_COOLDOWN_S - 1)     # cooldown
        assert s._backchannel_due(t0 + 3.5 + vs.BACKCHANNEL_COOLDOWN_S + 0.1)
        s.note_speech_ended()
        assert not s._backchannel_due(t0 + 60)                              # the caller stopped
        s.note_speech_started()
        s.speaking = True
        assert not s._backchannel_due(s._speech_started_at + 5)             # Echo is speaking
        s.speaking = False
        s._pending = ["hello"]
        assert not s._backchannel_due(s._speech_started_at + 5)             # a reply is about to start
        s._pending = []
        s._turn_task = asyncio.create_task(asyncio.sleep(5))
        assert not s._backchannel_due(s._speech_started_at + 5)             # a reply is being made
        s._turn_task.cancel()
        s.closed = True
        assert not s._backchannel_due(s._speech_started_at + 5)
        s._speech_started_at = vs.time.monotonic() - vs.BACKCHANNEL_MAX_SPEECH_S - 1
        s.closed = False
        s._turn_task = None
        assert not s._backchannel_due(vs.time.monotonic())                  # a stuck "talking" flag is ignored
    asyncio.run(go())


def test_a_backchannel_plays_in_the_callers_language_and_leaves_history_and_turns_alone(monkeypatch):
    async def go():
        monkeypatch.setattr(vs, "BACKCHANNEL_MIN_TALK_S", 0.05)
        s, ws = _session(profile=_bc_profile(), tts_stream_fn=lambda *a, **k: None)
        s.lang = "hi-IN"
        s.history.append({"role": "user", "parts": [{"text": "earlier"}]})
        s._backchannel_task = asyncio.create_task(s._backchannel_loop())
        s.note_speech_started()
        s.cancel_tts.set()                                   # a stale barge-in flag must not mute it
        await asyncio.sleep(0.6)
        s.closed = True
        s._backchannel_task.cancel()
        assert ws.played() == [b"\x03\x00" * 50]            # one clip (cooldown), Hindi
        assert s.history == [{"role": "user", "parts": [{"text": "earlier"}]}] and s.turns == [] and s.stt is None
    asyncio.run(go())


def test_a_hold_clip_can_be_cancelled_by_the_caller_talking():
    async def go():
        s, ws = _session(profile=_bc_profile(), tts_stream_fn=lambda *a, **k: None)
        q: asyncio.Queue = asyncio.Queue()
        q.put_nowait(b"\x01\x00" * 40_000)
        q.put_nowait(None)
        task = asyncio.create_task(s._speak_queue(q, [], {}))
        await asyncio.sleep(0)
        assert s.speaking is True                            # barge-in now sees something to cancel
        await task
        assert s.speaking is False
    asyncio.run(go())


# ── turn-taking, barge-in filter, room tone, spoken-first text ───────────────────────────────────────────────────────────
@pytest.mark.parametrize("text,hesitant", [
    ("So I was thinking, um", True), ("We want to go for", True), ("and", True), ("Maybe", True), ("It is about", True),
    ("Is the caravan available on the twenty eighth?", False), ("Yes, eight guests.", False), ("Thank you", False),
    ("Take the 1st and... ", True), ("", True),
])
def test_a_trailing_hesitation_waits_longer_than_a_finished_thought(text, hesitant, monkeypatch):
    monkeypatch.undo()
    assert vs.wait_after(text) == (vs.HESITATION_WAIT_S if hesitant else vs.COMPLETE_WAIT_S)


def test_the_reply_waits_the_longer_time_after_a_hesitation_and_the_short_one_after_a_full_answer():
    async def go():
        starts = []

        async def stream(history, prompt):
            starts.append(vs.time.monotonic())
            yield {"text": "Sure thing here."}
            yield {"done": True, "function_call": None, "parts": []}

        async def tts(text, voice, language):
            yield b"\x01\x00" * 10

        s, _ = _session(llm_stream_fn=stream, tts_stream_fn=tts)
        t0 = vs.time.monotonic()
        s.on_transcript("Is it free on the tenth?", "en-IN", 0.9)
        await asyncio.sleep(0.5)
        quick = starts[0] - t0
        t1 = vs.time.monotonic()
        s.on_transcript("And we are also looking at, um", "en-IN", 0.9)
        await asyncio.sleep(0.5)
        slow = starts[1] - t1
        assert quick < 0.15 and slow >= 0.19
    asyncio.run(go())


@pytest.mark.parametrize("text,cue", [("okay", True), ("Yeah", True), ("hmm", True), ("haan ji", True), ("yes", True),
                                      ("okay but wait", False), ("no actually four of us", False), ("", False)])
def test_listener_cues_are_one_or_two_throwaway_words(text, cue):
    assert vs.is_listener_cue(text) is cue


def test_listener_cues_and_short_noises_do_not_cut_echo_off_but_real_speech_does():
    async def go():
        s, ws = _session()
        s.speaking = True
        await s.note_partial("okay")                                    # one word / cue
        await s.note_partial("hmm")
        assert s.speaking is True
        s.on_transcript("yeah", "en-IN", 0.9)                           # a cue while Echo talks starts no turn
        assert s._pending == []
        await s.note_partial("wait I have a question")                  # 2+ real words
        assert s.speaking is False and ws.sent[-1]["event"] == "clearAudio"
        # sustained speech > 450 ms cancels; a blip that ends sooner does not
        s.speaking = True
        s.note_speech_started()
        await asyncio.sleep(vs.BARGE_IN_MIN_SPEECH_S / 3)
        s.note_speech_ended()
        await asyncio.sleep(vs.BARGE_IN_MIN_SPEECH_S)
        assert s.speaking is True
        s.note_speech_started()
        await asyncio.sleep(vs.BARGE_IN_MIN_SPEECH_S + 0.15)
        assert s.speaking is False
    asyncio.run(go())


def test_the_room_tone_is_quiet_seamless_and_streamed_only_in_silent_gaps(monkeypatch):
    import array
    import math
    tone = vs.make_room_tone()
    a = array.array("h")
    a.frombytes(tone)
    rms_db = 20 * math.log10(math.sqrt(sum(x * x for x in a) / len(a)) / 32767)
    assert -50 < rms_db < -46 and len(tone) % 2 == 0
    assert abs(a[0] - a[-1]) < 40                                       # loop point has no jump

    async def go():
        monkeypatch.setattr(vs, "COMFORT_CHUNK_S", 0.02)
        s, ws = _session()
        s.stream_id = "s1"
        task = asyncio.create_task(s._comfort_noise_loop())
        await asyncio.sleep(0.25)
        n_quiet = len(ws.sent)
        assert n_quiet >= 3 and all(m["event"] == "playAudio" for m in ws.sent)
        s.speaking = True                                                # Echo talking: no noise
        await asyncio.sleep(0.1)
        n_before = len(ws.sent)
        await asyncio.sleep(0.2)
        assert len(ws.sent) == n_before
        s.speaking = False
        s._turn_task = asyncio.create_task(asyncio.sleep(5))             # a reply is being prepared: line stays free
        await asyncio.sleep(0.1)
        n2 = len(ws.sent)
        await asyncio.sleep(0.2)
        assert len(ws.sent) == n2
        s._turn_task.cancel()
        s.closed = True
        task.cancel()
    asyncio.run(go())


@pytest.mark.parametrize("raw,spoken", [
    ("- The rate is ₹25,000 per day", "The rate is 25,000 rupees per day"),
    ("1. Pay 20% now & the rest later", "Pay 20 percent now and the rest later"),
    ("Use `6A/16A` sockets", "Use 6A/16A sockets"),
    ("It costs Rs. 4,500 – fine", "It costs 4,500 rupees, fine"),
    ("**Great** choice", "Great choice"),
])
def test_text_is_made_speakable_before_it_reaches_the_voice(raw, spoken):
    assert vs.sanitize_for_tts(raw) == spoken


def test_the_prompt_asks_for_spoken_first_wording():
    text = twin.TwinProfile("A", None, "hi-IN", {}, "x").prompt_for("en-IN")
    assert "no bullet points" in text and "markdown" in text and "twenty-five thousand rupees" in text and "one or two short sentences" in text


# ── review fixes: audio still playing at Vobiz, a "yes" that answers a question, speakable-text edge cases ─────────────────────
def test_echo_counts_as_talking_while_vobiz_is_still_playing_what_was_already_sent():
    async def go():
        s, ws = _session()
        s.stream_id = "s1"
        await s.play_pcm(b"\x01\x00" * 16000 * 2)               # 2 s of speech sent in an instant
        assert s.speaking is False and s._playing() is True      # frames are out, but the caller still hears them
        s.note_speech_started()
        assert s._barge_task is not None                         # barge-in is watching
        await s.note_partial("wait a second please")
        assert ws.sent[-1]["event"] == "clearAudio" and s._playing() is False
        await s.play_pcm(b"\x01\x00" * 800, cancellable=False)   # a backchannel is not Echo's speech
        assert s._playing() is False
    asyncio.run(go())


def test_no_backchannel_queues_behind_echos_buffered_speech():
    async def go():
        s, _ = _session(profile=_bc_profile())
        await s.play_pcm(b"\x01\x00" * 16000 * 2)
        s.note_speech_started()
        assert not s._backchannel_due(s._speech_started_at + 5)
    asyncio.run(go())


def test_a_yes_that_answers_echos_question_is_kept_but_a_plain_cue_is_not():
    async def go():
        s, _ = _session()
        s.speaking = True
        s._last_spoken = "Shall I hold those dates for you?"
        s.on_transcript("yes", "en-IN", 0.9)
        assert s._pending == ["yes"]                              # it is the answer
        s._pending = []
        s._last_spoken = "The rate is twenty-five thousand rupees a day."
        s.on_transcript("okay", "en-IN", 0.9)
        assert s._pending == []                                   # just listening
        await s.note_partial("yeah yeah yeah")                    # three cue words are still only cues
        assert s.speaking is True
    asyncio.run(go())


def test_a_question_is_a_finished_thought_even_if_its_last_word_is_a_connector(monkeypatch):
    monkeypatch.undo()
    assert vs.wait_after("What is this about?") == vs.COMPLETE_WAIT_S
    assert vs.wait_after("I need it for.") == vs.HESITATION_WAIT_S          # the STT adds full stops to hesitations


@pytest.mark.parametrize("raw,spoken", [
    ("28/12/2026 and 24/7 support", "28/12/2026 and 24/7 support"),
    ("Jan 1–2 or 5,000–6,000", "Jan 1 to 2 or 5,000 to 6,000"),
    ("this is *not* available", "this is not available"),
    ("₹25,000, plus tax", "25,000 rupees, plus tax"),
])
def test_speakable_text_keeps_dates_ranges_and_emphasis_intact(raw, spoken):
    assert vs.sanitize_for_tts(raw) == spoken


def test_the_greeting_question_and_an_earlier_question_in_the_reply_keep_their_yes():
    async def go():
        prof = twin.TwinProfile("A", "v", "hi-IN", {}, "p", greeting_text="Hello, how can I help?", greeting_pcm=b"\x01\x00" * 100)
        s, _ = _session(profile=prof)
        await s._greet()
        assert s._last_spoken.endswith("?")
        s.speaking = True
        s.on_transcript("haan ji", "hi-IN", 0.9)
        assert s._pending == ["haan ji"]

        async def tts(text, voice, language):
            yield b"\x01\x00" * 10

        s2, _ = _session(tts_stream_fn=tts)
        q: asyncio.Queue = asyncio.Queue()
        for sentence in ("Shall I hold the dates?", "I will need your name."):
            q.put_nowait(sentence)
        q.put_nowait(None)
        await s2._speak_queue(q, [], {})
        assert s2._last_spoken == "Shall I hold the dates?"                 # the question still counts
        s2.speaking = True
        s2.on_transcript("yes", "en-IN", 0.9)
        assert s2._pending == ["yes"]
    asyncio.run(go())


def test_rupee_amounts_with_lakh_and_crore_read_naturally():
    assert vs.sanitize_for_tts("It is ₹1.5 lakh in total") == "It is 1.5 lakh rupees in total"
    assert vs.sanitize_for_tts("Rs. 2 crore deal") == "2 crore rupees deal"


# ── phone capture, rarer backchannels, no filler acknowledgments ─────────────────────────────────────────────────────────
@pytest.mark.parametrize("spoken,e164", [
    ("98450 12345", "+919845012345"), ("+91-98450-12345", "+919845012345"), ("091 98450 12345", "+919845012345"),
    ("nine eight four five zero one two three four five", "+919845012345"),
    ("nine eight four five double zero one two three four", "+919845001234"),
    ("ek do teen char paanch", None), ("12345", None), ("", None), (None, None), ("call me tomorrow", None),
    ("nine eight four five zero one two three four five five five", None), ("double five 9845012345", None),     # extra digits: never abroad
    ("98450 12345 5", None), ("0091 98450 12345", "+919845012345"), ("91 98450 12345", "+919845012345"),
    ("nine eight four five o one two three four five", "+919845012345"), ("+1 415 555 2671", "+14155552671"),
])
def test_spoken_indian_numbers_become_e164(spoken, e164):
    from app.services.voice_tools_service import spoken_phone_to_e164
    assert spoken_phone_to_e164(spoken) == e164


def test_the_guest_is_the_end_of_the_call_that_is_not_our_own_line_and_never_a_guess():
    from app.services.voice_tools_service import guest_number_on_call as g
    assert g("919845012345", "918071581336", "+918071581336") == "+919845012345"       # inbound: From
    assert g("918071581336", "919845012345", "918071581336") == "+919845012345"        # outbound test call: To
    assert g("919845012345", "", "918071581336") == "+919845012345"                    # one end missing, the other is not ours
    assert g("919845012345", "", None) is None                                         # our own line unknown: ask, do not guess
    assert g("", "918071581336", "918071581336") is None                               # only our own line known
    assert g("919845012345", "919811112222", "918071581336") is None                   # two foreign ends (a staff leg?): ask
    assert g("", "", "918071581336") is None
    assert g("9845012345", "918071581336", "918071581336") == "+919845012345"          # bare ten digits from the webhook
    assert g("14155552671", "918071581336", "918071581336") == "+14155552671"          # international digits without a "+"


def test_send_hold_link_uses_the_number_on_the_call_unless_the_caller_gives_another(db):
    from app.core.encryption import encrypt_credentials
    from app.models.integration import Integration
    t = _echo_call(db)[0]
    db.add(Integration(tenant_id=t.id, kind="vobiz", credentials_kms_blob=encrypt_credentials({"did_number": "918071581336"})))
    db.commit()
    seen = []
    base = {"idempotency_key": "k" * 8, "property_id": "p", "check_in": "2027-03-10", "check_out": "2027-03-12", "amount": 50}
    vs._KNOWN["send_hold_link"] = lambda db_, t_, **kw: seen.append(kw["guest_phone"]) or {"ok": 1}
    try:
        for extra in ({}, {"guest_phone": "98450 12345"}):
            vs.dispatch_tool(t.slug, "send_hold_link", {**base, **extra}, call_id="c1", from_number="918071581336",
                             to_number="918179631737", db_factory=lambda: db)
    finally:
        vs._KNOWN["send_hold_link"] = vs.tools.send_hold_link
    assert seen == ["+918179631737", "+919845012345"]                           # no number said -> To; a spoken number wins
    out = vs.dispatch_tool(t.slug, "send_hold_link", {**base, "guest_phone": "garbled words"}, call_id="c1",
                           from_number="918071581336", to_number="918179631737", db_factory=lambda: db)
    assert "not a usable phone number" in out["error"] and len(seen) == 2          # a number the caller gave is never swapped
    out = vs.dispatch_tool(t.slug, "send_hold_link", dict(base), call_id="c1", from_number="", to_number="", db_factory=lambda: db)
    assert "Ask the caller for their ten-digit" in out["error"] and len(seen) == 2  # nothing known: ask, never guess


def test_the_prompt_says_the_number_is_known_and_the_schema_no_longer_requires_it():
    s, _ = _session(from_number="919845012345", to_number="918071581336")
    assert "never ask for it" in s._prompt() and "guest_phone" in s._prompt()
    fn = next(f for f in vs.GEMINI_TOOLS[0]["function_declarations"] if f["name"] == "send_hold_link")
    assert "guest_phone" not in fn["parameters"]["required"]


def test_backchannels_are_rare_and_filler_acknowledgments_are_forbidden(monkeypatch):
    monkeypatch.undo()
    assert vs.BACKCHANNEL_MIN_TALK_S == 5.0 and vs.BACKCHANNEL_COOLDOWN_S == 20.0
    text = twin.TwinProfile("A", None, "hi-IN", {}, "x").prompt_for("en-IN")
    assert "never start or end a reply with a filler acknowledgment" in text and "Got it" in text and "the same way" in text
