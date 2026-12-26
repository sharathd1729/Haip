"""One live Vobiz call: Vobiz WebSocket <-> Sarvam realtime STT -> Gemini (function calling, in-process tools) -> Sarvam cloned
voice -> Vobiz. Every network piece is a pluggable callable so tests run offline. Tools call voice_tools_service directly in a
worker thread (never blocking the event loop); a pre-rendered filler clip plays while they run."""
from __future__ import annotations

import asyncio
import contextlib
import base64
import json
import logging
import os
import re
import tempfile
import time
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable, Optional

from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.database import SessionLocal
from app.models.tenant import Tenant
from app.services import voice_tools_service as tools
from app.services.sales_twin_profile import TwinProfile

log = logging.getLogger(__name__)
ACTIVE_SESSIONS: dict[str, "VobizVoiceSession"] = {}
ENDED_SUMMARIES: dict[str, dict[str, Any]] = {}
MAX_SPOOL_BYTES = 120 * 1024 * 1024   # ~62 min of 16 kHz mono s16le PCM safety cap
CHUNK = 3200                      # 100 ms of 16 kHz mono s16le
MAX_TOOL_ROUNDS = 4
GEMINI_MODEL = "gemini-3.6-flash"
END_OF_SPEECH_WAIT_S = 0.7        # wait for the caller's full thought; fragments inside the window merge into one turn
TTS_TEMPERATURE = 0.35            # Sarvam's default is 0.6; lower = steadier delivery, fewer invented laughs or inflections
LANG_MIN_CONFIDENCE = 0.6         # below this the STT's language guess is ignored and the previous language stays
OPENING_LANGUAGE = "en-IN"
FALLBACK_LINE = {"en-IN": "Sorry, could you say that once more?", "hi-IN": "Maaf kijiye, ek baar phir bataiye?"}
SPOOL_DIR = os.getenv("ECHO_SPOOL_DIR") or "/app/uploads/echo_spool"   # on the volume the api and worker containers share
_STR, _NUM, _INT = {"type": "string"}, {"type": "number"}, {"type": "integer"}
_DATE = {"type": "string", "description": "ISO date YYYY-MM-DD"}

GEMINI_TOOLS = [{"function_declarations": [
    {"name": "availability_quote", "description": "Check availability and get the published price for dates.",
     "parameters": {"type": "object", "required": ["check_in", "check_out"], "properties": {
         "check_in": _DATE, "check_out": _DATE, "adults": _INT, "children": _INT, "property_id": _STR}}},
    {"name": "negotiate", "description": "Ask whether a lower total can be offered. Say only what it returns.",
     "parameters": {"type": "object", "required": ["property_id", "check_in", "check_out", "base_total", "requested_total"], "properties": {
         "property_id": _STR, "check_in": _DATE, "check_out": _DATE, "base_total": _NUM, "requested_total": _NUM, "guest_phone": _STR}}},
    {"name": "send_hold_link", "description": "Hold the dates and WhatsApp a payment link. Only after the guest agrees.",
     "parameters": {"type": "object", "required": ["idempotency_key", "property_id", "check_in", "check_out", "guest_phone", "amount"],
                    "properties": {"idempotency_key": _STR, "property_id": _STR, "check_in": _DATE, "check_out": _DATE,
                                   "guest_phone": _STR, "guest_name": _STR, "amount": _NUM, "hold_hours": _INT}}},
]}]
_KNOWN = {"availability_quote": tools.availability_quote, "negotiate": tools.negotiate, "send_hold_link": tools.send_hold_link}


def dispatch_tool(tenant_slug: str, name: str, args: dict, *, call_id: str, db_factory=SessionLocal) -> dict:
    """Sync (run it in a thread). Never raises: an error comes back as {"error": ...} for the model to say politely."""
    fn = _KNOWN.get(name)
    if fn is None:
        return {"error": f"Unknown tool: {name}"}
    db = db_factory()
    try:
        tenant = db.query(Tenant).filter_by(slug=tenant_slug, is_active=True).first()
        if tenant is None:
            return {"error": "Workspace not found"}
        kw = dict(args or {})
        for k in ("check_in", "check_out"):
            if isinstance(kw.get(k), str):
                kw[k] = date.fromisoformat(kw[k])
        return fn(db, tenant, call_id=call_id, **kw)
    except (ValueError, LookupError, TypeError, tools.ConflictError, tools.UpstreamError) as exc:
        db.rollback()
        return {"error": str(exc)}
    except Exception:  # noqa: BLE001 -- a bad tool call must never end the call
        db.rollback()
        log.exception("voice_tool_failed tool=%s", name)
        return {"error": "That did not work. Say the team will confirm on WhatsApp."}
    finally:
        db.close()


# ── text clean-up before it reaches the voice ────────────────────────────────────────────────────────────────────────────
_STAGE_RE = re.compile(r"\*[^*\n]{0,80}\*|\([^)\n]{0,40}(?:laugh|chuckl|giggl|sigh|smil|pause)[^)\n]*\)|\[[^\]\n]{0,40}(?:laugh|chuckl|giggl|sigh|smil|pause)[^\]\n]*\]", re.I)
_LAUGH_RE = re.compile(r"\b(?:ha(?:[\s,.-]*ha)+h?|he(?:[\s,.-]*he)+h?|hah|lol|lmao|rofl)\b", re.I)
_SENT_RE = re.compile(r"(?<=[.!?।])\s+")
MIN_SENTENCE_CHARS = 15           # shorter pieces ("Rs.", "Mr.") join the next one instead of being spoken alone


def sanitize_for_tts(text: str) -> str:
    """No laughter tokens, stage directions, asterisks or exclamation marks reach the voice."""
    t = _STAGE_RE.sub(" ", text or "")
    t = _LAUGH_RE.sub(" ", t).replace("*", " ").replace("!", ".")
    t = re.sub(r"\.{2,}", ".", t)
    t = re.sub(r"\s+([.,?])", r"\1", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t if re.search(r"[A-Za-z0-9\u0900-\u097F]", t) else ""


def pop_sentences(buf: str) -> tuple[list[str], str]:
    """Complete sentences in `buf` and the unfinished tail. Pieces under MIN_SENTENCE_CHARS wait for the next one."""
    pieces, out, carry = _SENT_RE.split(buf), [], ""
    for piece in pieces[:-1]:
        carry = f"{carry} {piece}".strip()
        if len(carry) >= MIN_SENTENCE_CHARS:
            out.append(carry)
            carry = ""
    return out, f"{carry} {pieces[-1]}".strip() if carry else pieces[-1]


# ── default network pieces (replaced in tests) ────────────────────────────────────────────────────────────────────────
async def _gemini_stream(contents: list[dict], system_prompt: str) -> AsyncIterator[dict]:
    """Streams {"text": chunk} as Gemini writes, then one {"done": True, "function_call", "parts"}. Thinking is off: for a spoken
    turn it only added latency (measured: ~325 thinking tokens and 2.8 s by default, 1.3 s with a zero budget)."""
    import httpx
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:streamGenerateContent?alt=sse"
    body = {"system_instruction": {"parts": [{"text": system_prompt}]}, "contents": contents, "tools": GEMINI_TOOLS,
            "generationConfig": {"thinkingConfig": {"thinkingBudget": 0}}}
    parts_all: list[dict] = []
    call = None
    async with httpx.AsyncClient(timeout=20) as c:
        async with c.stream("POST", url, json=body, headers={"x-goog-api-key": settings.GEMINI_API_KEY}) as r:
            r.raise_for_status()
            async for line in r.aiter_lines():
                if not line.startswith("data:"):
                    continue
                try:
                    chunk = json.loads(line[5:].strip())
                except ValueError:
                    continue
                for p in ((chunk.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []:
                    if "functionCall" in p:
                        if call is not None:
                            continue                    # one call per round: a second one would have no response in the history
                        call = p["functionCall"]
                    parts_all.append(p)
                    if "functionCall" in p:
                        continue
                    if p.get("text") and not p.get("thought"):
                        yield {"text": p["text"]}
    yield {"done": True, "function_call": call, "parts": parts_all}


TTS_RECV_TIMEOUT_S = 8.0


async def _with_timeout(aiter, seconds: float):
    """Iterates a websocket but gives up when nothing arrives for `seconds` (a stuck socket must not hold the TTS lock)."""
    it = aiter.__aiter__()
    while True:
        try:
            yield await asyncio.wait_for(it.__anext__(), seconds)
        except StopAsyncIteration:
            return


class _SarvamTTS:
    """One Sarvam cloned-voice WebSocket per call, reused for every reply (config is re-sent only when the language changes).
    It is dropped and reopened on a failure, and after an interrupted reply so stale audio is never played into the next one."""
    URL = "wss://api.sarvam.ai/voices/clone/ws"

    def __init__(self, pace: float = 1.0):
        self._ws, self._lang, self._lock, self._pace = None, None, asyncio.Lock(), pace

    async def _open(self) -> None:
        import websockets
        self._ws = await websockets.connect(self.URL, extra_headers={"api-subscription-key": settings.SARVAM_API_KEY})
        self._lang = None

    async def _config(self, voice_id: str, language: str) -> None:
        data = {"voice_id": voice_id, "target_language_code": language, "output_audio_codec": "linear16",
                "speech_sample_rate": 16000, "temperature": TTS_TEMPERATURE}
        if self._pace != 1.0:
            data["pace"] = self._pace
        await self._ws.send(json.dumps({"type": "config", "data": data}))
        self._lang = language

    async def _drop(self) -> None:
        ws, self._ws, self._lang = self._ws, None, None
        if ws is not None:
            try:
                await ws.close()
            except Exception:  # noqa: BLE001 -- already gone
                pass

    async def warm(self, voice_id: Optional[str], language: str) -> None:
        if not voice_id:
            return
        async with self._lock:
            try:
                if self._ws is None:
                    await self._open()
                if self._lang != language:
                    await self._config(voice_id, language)
            except Exception:  # noqa: BLE001 -- the first reply simply connects itself
                await self._drop()
                log.warning("sarvam_tts_warm_failed")

    async def stream(self, text: str, voice_id: Optional[str], language: str = "hi-IN") -> AsyncIterator[bytes]:
        if not voice_id:
            log.warning("sarvam_tts_skipped_no_voice_id")
            return
        async with self._lock:
            finished, got_audio = False, False
            try:
                for attempt in (0, 1):
                    try:
                        if self._ws is None:
                            await self._open()
                        if self._lang != language:
                            await self._config(voice_id, language)
                        await self._ws.send(json.dumps({"type": "text", "data": {"text": text}}))
                        await self._ws.send(json.dumps({"type": "flush"}))
                        async for m in _with_timeout(self._ws, TTS_RECV_TIMEOUT_S):
                            if isinstance(m, bytes):
                                got_audio = True
                                yield m
                                continue
                            d = json.loads(m)
                            if d.get("type") == "error":
                                raise ConnectionError(f"sarvam tts error: {str(d.get('data'))[:120]}")
                            data = d.get("data") if isinstance(d.get("data"), dict) else {}
                            audio = data.get("audio") or d.get("audio")
                            if audio:
                                got_audio = True
                                yield base64.b64decode(audio)
                            if d.get("type") in ("end", "done", "final") or data.get("event_type") == "final" or data.get("final"):
                                finished = True
                                return
                        raise ConnectionError("sarvam tts closed before the final event")
                    except Exception as exc:  # noqa: BLE001 -- websockets' ConnectionClosed is neither ConnectionError nor OSError
                        await self._drop()
                        if attempt == 1 or got_audio:       # mid-reply failure: no replay, the caller already heard part of it
                            log.warning("sarvam_tts_failed error=%s", str(exc)[:120])
                            return
                        log.info("sarvam_tts_reconnecting")
            finally:
                if not finished:
                    await self._drop()

    async def close(self) -> None:
        await self._drop()


class _SarvamSTT:
    """Sarvam saaras:v4-realtime STT (sarvamai 0.1.33 wire format):
    outbound `RealtimeAudioInput(event='audio_input', audio=<b64>)`;
    inbound `event == 'vad.speech_start'` (barge-in), `'transcript.final'` (`ev.text`), `'error'`."""
    def __init__(self, session: "VobizVoiceSession"):
        self.session, self._cm, self._conn, self._task = session, None, None, None

    async def open(self) -> "_SarvamSTT":
        from sarvamai import AsyncSarvamAI
        client = AsyncSarvamAI(api_subscription_key=settings.SARVAM_API_KEY)
        self._cm = client.speech_to_text_realtime_streaming.connect(
            language_code="auto", model="saaras:v4", mode="codemix", endpointing="vad", encoding="linear16",
            sample_rate="16000", api_subscription_key=settings.SARVAM_API_KEY)
        self._conn = await self._cm.__aenter__()
        self._task = asyncio.create_task(self._read())
        return self

    async def _handle_event(self, ev: Any) -> None:
        event = ev.get("event") if isinstance(ev, dict) else getattr(ev, "event", None)
        if event == "vad.speech_start":
            await self.session.handle_barge_in()
        elif event == "transcript.final":
            get = (lambda k: ev.get(k)) if isinstance(ev, dict) else (lambda k: getattr(ev, k, None))
            if (get("text") or "").strip():
                self.session.on_transcript(get("text"), get("language"), get("language_confidence"))
        elif event == "error":
            code = ev.get("code") if isinstance(ev, dict) else getattr(ev, "code", None)
            msg = ev.get("message") if isinstance(ev, dict) else getattr(ev, "message", None)
            fatal = ev.get("is_fatal") if isinstance(ev, dict) else getattr(ev, "is_fatal", False)
            log.warning("sarvam_stt_error call=%s code=%s fatal=%s msg=%s", self.session.call_id, code, fatal, msg)

    async def _read(self) -> None:
        try:
            async for ev in self._conn:
                await self._handle_event(ev)
        except Exception:  # noqa: BLE001
            log.exception("sarvam_stt_reader_failed call=%s", self.session.call_id)

    async def send_audio(self, pcm: bytes) -> None:
        from sarvamai.types.realtime_audio_input import RealtimeAudioInput
        await self._conn.send_realtime_audio_input(RealtimeAudioInput(audio=base64.b64encode(pcm).decode()))

    async def close(self) -> None:
        if self._task:
            self._task.cancel()
        if self._cm:
            await self._cm.__aexit__(None, None, None)


class VobizVoiceSession:
    def __init__(self, tenant_slug: str, call_id: str, ws, profile: TwinProfile, *, stt_factory=None, tts_stream_fn=None,
                 llm_turn_fn=None, llm_stream_fn=None, tool_dispatcher=None, from_number: str = "", to_number: str = ""):
        self.tenant_slug, self.call_id, self.ws, self.profile = tenant_slug, call_id, ws, profile
        self.stream_id: Optional[str] = None
        self.history: list[dict] = []
        self.turns: list[dict] = []
        self.tool_calls: list[dict] = []
        self.from_number = from_number
        self.to_number = to_number
        self.escalated = False
        self.transfer_reason: Optional[str] = None
        self._start_mono = time.monotonic()
        self.started_at = datetime.now(timezone.utc).isoformat()
        self.ended_at: Optional[str] = None
        self._spool_file = None
        self._spool_path: Optional[str] = None
        self._spool_bytes = 0
        self.closed = self.speaking = self.started = False
        self.cancel_tts = asyncio.Event()
        self.stt: Any = None
        self.stt_factory: Callable[["VobizVoiceSession"], Awaitable[Any]] = stt_factory or (lambda s: _SarvamSTT(s).open())
        self._tts = None if tts_stream_fn else _SarvamTTS(getattr(profile, "tts_pace", 1.0))
        self.tts_stream_fn = tts_stream_fn or self._tts.stream
        self.llm_turn_fn = llm_turn_fn                       # tests: one whole reply per call; default is the streaming path
        self.llm_stream_fn = llm_stream_fn or _gemini_stream
        self.tool_dispatcher = tool_dispatcher or dispatch_tool
        self.lang = OPENING_LANGUAGE
        self._pending: list[str] = []                        # caller fragments waiting out END_OF_SPEECH_WAIT_S
        self._last_final = 0.0
        self._debounce_task: Optional[asyncio.Task] = None
        self._turn_task: Optional[asyncio.Task] = None

    def _elapsed(self) -> float:
        return round(max(0.0, time.monotonic() - self._start_mono), 2)

    def _spool_pcm(self, pcm: bytes) -> None:
        if not pcm or self._spool_bytes >= MAX_SPOOL_BYTES:
            return
        try:
            if self._spool_file is None:
                try:
                    Path(SPOOL_DIR).mkdir(parents=True, exist_ok=True)
                    spool_dir = SPOOL_DIR
                except OSError:
                    spool_dir = None                          # no shared volume (dev/tests): the system temp dir
                self._spool_file = tempfile.NamedTemporaryFile(prefix="echo_", suffix=".pcm", delete=False, dir=spool_dir)
                self._spool_path = self._spool_file.name
            remaining = MAX_SPOOL_BYTES - self._spool_bytes
            chunk = pcm[:remaining]
            self._spool_file.write(chunk)
            self._spool_bytes += len(chunk)
        except OSError:
            log.warning("voice_spool_write_failed call=%s", self.call_id)

    def _close_spool(self) -> None:
        if self._spool_file is not None:
            try:
                self._spool_file.flush()
                self._spool_file.close()
            except OSError:
                pass
            self._spool_file = None

    def snapshot(self) -> dict[str, Any]:
        return {
            "call_id": self.call_id,
            "tenant_slug": self.tenant_slug,
            "from_number": self.from_number,
            "to_number": self.to_number,
            "started_at": self.started_at,
            "ended_at": self.ended_at or datetime.now(timezone.utc).isoformat(),
            "duration_seconds": int(round(self._elapsed())),
            "turns": list(self.turns),
            "tool_calls": list(self.tool_calls),
            "escalated": self.escalated,
            "transfer_reason": self.transfer_reason,
            "spool_path": self._spool_path if self._spool_bytes > 0 else None,
        }

    async def handle_vobiz_message(self, msg: dict) -> None:
        event = msg.get("event")
        if event == "start":
            info = msg.get("start") if isinstance(msg.get("start"), dict) else msg
            self.stream_id = info.get("streamId") or msg.get("streamId") or self.stream_id
            self.call_id = info.get("callId") or self.call_id
            self.from_number = str(info.get("from") or self.from_number or "")
            self.to_number = str(info.get("to") or self.to_number or "")
            self.started = True
            if self._tts is not None:
                asyncio.create_task(self._tts.warm(self.profile.voice_id, self.lang))
            if self.profile.greeting_pcm:
                asyncio.create_task(self._greet())
            try:
                self.stt = await self.stt_factory(self)
            except Exception:  # noqa: BLE001 -- the call stays up (silent) rather than dropping
                log.exception("voice_stt_open_failed call=%s", self.call_id)
        elif event == "media" and self.stt is not None and not self.closed:
            media = msg.get("media") if isinstance(msg.get("media"), dict) else msg
            payload = media.get("payload")
            if payload:
                pcm = base64.b64decode(payload)
                self._spool_pcm(pcm)
                await self.stt.send_audio(pcm)
        elif event == "stop":
            await self.close()

    async def handle_barge_in(self) -> None:
        if not self.speaking:
            return
        self.cancel_tts.set()
        self.speaking = False
        self._cancel_turn()
        await self.ws.send_json({"event": "clearAudio", "streamId": self.stream_id})

    async def play_pcm(self, pcm: bytes) -> None:
        for i in range(0, len(pcm), CHUNK):
            if self.cancel_tts.is_set() or self.closed:
                return
            await self.ws.send_json({"event": "playAudio", "media": {
                "contentType": "audio/x-l16", "sampleRate": 16000, "payload": base64.b64encode(pcm[i:i + CHUNK]).decode()}})
            await asyncio.sleep(0)

    async def _greet(self) -> None:
        """The pre-rendered English opening, played at once so the caller never meets silence."""
        self.cancel_tts.clear()
        self.speaking = True
        ts = self._elapsed()
        try:
            await self.play_pcm(self.profile.greeting_pcm)
        finally:
            self.speaking = False
        self.turns.append({"speaker": "echo", "text": self.profile.greeting_text, "start": ts, "end": self._elapsed()})

    async def _say(self, text: str, timing: Optional[dict] = None) -> bool:
        """Plays one sentence; False when it was cut short (barge-in / new turn / hang-up)."""
        self.cancel_tts.clear()
        self.speaking = True
        try:
            async with contextlib.aclosing(self.tts_stream_fn(text, self.profile.voice_id, self.lang)) as chunks:
                async for chunk in chunks:
                    if self.cancel_tts.is_set() or self.closed:
                        return False
                    if timing is not None and timing.get("audio") is None:
                        timing["audio"] = time.monotonic()
                    await self.play_pcm(chunk)
            return not self.cancel_tts.is_set()
        finally:
            self.speaking = False

    # ── turn taking ───────────────────────────────────────────────────────────────────────────────────────────────────
    def _update_language(self, language: Optional[str], confidence: Any) -> None:
        code = str(language or "").strip().lower()
        try:
            conf = float(confidence) if confidence is not None else 1.0
        except (TypeError, ValueError):
            conf = 1.0
        if not code or code in ("auto", "unknown") or conf < LANG_MIN_CONFIDENCE:
            return
        self.lang = "en-IN" if code.startswith("en") else "hi-IN"      # every Indian language is answered in Hinglish

    def on_transcript(self, text: str, language: Optional[str] = None, confidence: Any = None) -> None:
        """A final transcript from the STT. Fragments inside END_OF_SPEECH_WAIT_S of each other become one turn."""
        text = (text or "").strip()
        if not text or self.closed:
            return
        self._update_language(language, confidence)
        self._pending.append(text)
        self._last_final = time.monotonic()
        if self._debounce_task is None or self._debounce_task.done():
            self._debounce_task = asyncio.create_task(self._wait_then_start())

    async def _wait_then_start(self) -> None:
        while True:
            remaining = self._last_final + END_OF_SPEECH_WAIT_S - time.monotonic()
            if remaining <= 0:
                break
            await asyncio.sleep(remaining)
        text, self._pending = " ".join(self._pending), []
        old = self._turn_task
        self._cancel_turn()                                   # a stale reply to the earlier fragment must not talk over this one
        if old is not None and not old.done():
            await asyncio.gather(old, return_exceptions=True)  # let it finish writing history before the new turn reads it
        self._turn_task = asyncio.create_task(self._run_turn_safely(text))
        if self._pending:                                     # the caller spoke again while the old turn unwound
            self._debounce_task = asyncio.create_task(self._wait_then_start())

    def _cancel_turn(self) -> None:
        task = self._turn_task
        if task is not None and not task.done():
            task.cancel()
            self.cancel_tts.set()
            if self.speaking:
                self.speaking = False
                asyncio.create_task(self.ws.send_json({"event": "clearAudio", "streamId": self.stream_id}))

    async def _run_turn_safely(self, text: str) -> None:
        try:
            await self.run_llm_turn(text)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 -- one bad turn must not end the call; the caller hears a short apology
            log.exception("echo_turn_failed call=%s", self.call_id)
            try:
                await self._say(FALLBACK_LINE.get(self.lang, FALLBACK_LINE["en-IN"]))
            except Exception:  # noqa: BLE001
                pass

    def _summarize_tool_result(self, name: str, result: dict) -> tuple[bool, str]:
        if not isinstance(result, dict):
            return True, ""
        if result.get("error"):
            return False, str(result["error"])[:180]
        if name == "availability_quote":
            total = result.get("total") or result.get("price") or result.get("quote_total")
            avail = result.get("available")
            parts = []
            if avail is False:
                parts.append("Unavailable")
            elif avail is True:
                parts.append("Available")
            if total is not None:
                parts.append(f"₹{total}")
            return True, " · ".join(parts) or "Checked availability"
        if name == "negotiate":
            counter = result.get("counter_total") or result.get("offered_total") or result.get("floor_total")
            return True, f"counter ₹{counter}" if counter is not None else str(result.get("decision") or "Reviewed")[:120]
        if name == "send_hold_link":
            return True, "Hold & payment link sent" if result.get("sent") or result.get("payment_link_id") else "Hold processed"
        return True, "Completed"

    async def _llm_events(self, prompt: str) -> AsyncIterator[dict]:
        if self.llm_turn_fn is not None:                      # whole-reply function (tests): adapt it to the same events
            out = await self.llm_turn_fn(self.history, prompt)
            if out.get("text"):
                yield {"text": out["text"]}
            yield {"done": True, "function_call": out.get("function_call"), "parts": out.get("parts")}
            return
        async for ev in self.llm_stream_fn(self.history, prompt):
            yield ev

    async def _speak_queue(self, q: "asyncio.Queue", spoken: list[str], timing: dict) -> None:
        """Speaks sentences as the model writes them (and hold clips as raw PCM), strictly in order."""
        while True:
            item = await q.get()
            if item is None:
                return
            if isinstance(item, bytes):
                await self.play_pcm(item)
                continue
            text = sanitize_for_tts(item)
            if text and await self._say(text, timing):
                spoken.append(text)

    def _log_timing(self, timing: dict) -> None:
        if timing.get("audio") is None:
            return
        ms = lambda a, b: int(round((timing[b] - timing[a]) * 1000)) if timing.get(a) and timing.get(b) else None   # noqa: E731
        log.info("echo_turn_timing call=%s lang=%s end_of_speech_wait_ms=%s llm_first_token_ms=%s first_audio_ms=%s total_from_caller_ms=%s",
                 self.call_id, self.lang, ms("final", "start"), ms("start", "llm_first"), ms("start", "audio"), ms("final", "audio"))

    async def run_llm_turn(self, user_text: str) -> None:
        timing: dict = {"final": self._last_final or time.monotonic(), "start": time.monotonic(), "llm_first": None, "audio": None}
        t0 = self._elapsed()
        self.turns.append({"speaker": "guest", "text": user_text, "start": t0, "end": t0})
        last = self.history[-1] if self.history else None
        if last and last.get("role") == "user" and len(last.get("parts") or []) == 1 and "text" in last["parts"][0]:
            last["parts"][0]["text"] += " " + user_text       # an earlier fragment was never answered: one user message, not two
        else:
            self.history.append({"role": "user", "parts": [{"text": user_text}]})
        prompt = self.profile.prompt_for(self.lang)
        q: asyncio.Queue = asyncio.Queue()
        spoken_all: list[str] = []
        round_spoken: list[str] = []
        speaker = asyncio.create_task(self._speak_queue(q, spoken_all, timing))
        round_start = 0
        try:
            for _ in range(MAX_TOOL_ROUNDS):
                if self.closed:
                    return
                buf, call, parts = "", None, None
                round_start = len(spoken_all)
                async for ev in self._llm_events(prompt):
                    if ev.get("text"):
                        timing["llm_first"] = timing["llm_first"] or time.monotonic()
                        buf += ev["text"]
                        sentences, buf = pop_sentences(buf)
                        for sentence in sentences:
                            q.put_nowait(sentence)
                    if ev.get("done"):
                        call, parts = ev.get("function_call"), ev.get("parts")
                if buf.strip():
                    q.put_nowait(buf)
                if not call:
                    q.put_nowait(None)
                    await speaker
                    round_spoken = spoken_all[round_start:]
                    return
                name = call.get("name", "")
                if name not in getattr(self.profile, "allowed_tools", _KNOWN.keys()):
                    result = {"error": f"Tool '{name}' is disabled for this workspace. "
                                       "Offer to have the team follow up on WhatsApp."}
                else:
                    hold = self.profile.filler_for(self.lang)
                    if hold:
                        q.put_nowait(hold)                    # plays after any words already queued, while the tool runs
                    tool = asyncio.ensure_future(run_in_threadpool(
                        self.tool_dispatcher, self.tenant_slug, name, dict(call.get("args") or {}), call_id=self.call_id))
                    try:
                        result = await asyncio.shield(tool)
                    except asyncio.CancelledError:             # the side effect still happens: record it so the model knows
                        self.history.append({"role": "model", "parts": parts or [{"functionCall": call}]})
                        fr = {"name": name, "response": {"error": "interrupted"}}
                        self.history.append({"role": "user", "parts": [{"functionResponse": fr}]})
                        res = await asyncio.gather(tool, return_exceptions=True)
                        if isinstance(res[0], dict):
                            fr["response"] = res[0]
                        raise
                ok, summary = self._summarize_tool_result(name, result)
                self.tool_calls.append({"name": name, "at": self._elapsed(), "ok": ok, "summary": summary})
                # call and response go in together: a reply cancelled mid-lookup must not leave a call without its answer
                self.history.append({"role": "model", "parts": parts or [{"functionCall": call}]})
                self.history.append({"role": "user",
                                     "parts": [{"functionResponse": {"name": name, "response": result}}]})
            q.put_nowait(None)
            await speaker
        except asyncio.CancelledError:
            speaker.cancel()
            round_spoken = spoken_all[round_start:]
            raise
        finally:
            if not speaker.done():
                speaker.cancel()
                try:
                    await asyncio.wait_for(asyncio.shield(speaker), 2)   # its cleanup must not land after the next turn starts
                except BaseException:  # noqa: BLE001 -- cancelled/timeout/error: the speaker is being torn down either way
                    pass
            if spoken_all:
                end = self._elapsed()
                first = round(end - (time.monotonic() - timing["audio"]), 2) if timing.get("audio") else end
                latency = int(round((timing["audio"] - timing["final"]) * 1000)) if timing.get("audio") else None
                echo_turn = {"speaker": "echo", "text": " ".join(spoken_all), "start": first, "end": end}
                if latency is not None:
                    echo_turn["latency_ms"] = latency
                self.turns.append(echo_turn)
                if round_spoken:                              # the model remembers what the caller actually heard
                    self.history.append({"role": "model", "parts": [{"text": " ".join(round_spoken)}]})
                self._log_timing(timing)

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        self.ended_at = datetime.now(timezone.utc).isoformat()
        self.cancel_tts.set()
        for task in (self._debounce_task, self._turn_task):
            if task is not None and not task.done():
                task.cancel()
        if self._tts is not None:
            await self._tts.close()
        self._close_spool()
        ENDED_SUMMARIES[self.call_id] = self.snapshot()
        # Keep bounded in-memory summary buffer in case hangup arrives after WS close.
        if len(ENDED_SUMMARIES) > 200:
            oldest = next(iter(ENDED_SUMMARIES))
            ENDED_SUMMARIES.pop(oldest, None)
        if ACTIVE_SESSIONS.get(self.call_id) is self:
            ACTIVE_SESSIONS.pop(self.call_id, None)
        for sink in (self.stt,):
            if sink is not None:
                try:
                    await sink.close()
                except Exception:  # noqa: BLE001
                    log.warning("voice_stt_close_failed call=%s", self.call_id)
        try:
            await self.ws.close()
        except Exception:  # noqa: BLE001 -- already closed by the peer
            pass


async def cleanup_call(call_id: str) -> bool:
    session = ACTIVE_SESSIONS.pop(call_id, None)
    if session is None:
        return False
    await session.close()
    return True


async def finalize_call(call_id: str) -> tuple[bool, Optional[dict[str, Any]]]:
    """Close active session (if still open) and pop its snapshot for the hangup DB writer."""
    cleaned = False
    session = ACTIVE_SESSIONS.pop(call_id, None)
    if session is not None:
        cleaned = True
        await session.close()
    summary = ENDED_SUMMARIES.pop(call_id, None)
    return cleaned, summary
