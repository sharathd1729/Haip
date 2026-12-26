"""One live Vobiz call: Vobiz WebSocket <-> Sarvam realtime STT -> Gemini (function calling, in-process tools) -> Sarvam cloned
voice -> Vobiz. Every network piece is a pluggable callable so tests run offline. Tools call voice_tools_service directly in a
worker thread (never blocking the event loop); a pre-rendered filler clip plays while they run."""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import tempfile
import time
from datetime import date, datetime, timezone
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


# ── default network pieces (replaced in tests) ────────────────────────────────────────────────────────────────────────
async def _gemini_turn(contents: list[dict], system_prompt: str) -> dict:
    import httpx
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"
    body = {"system_instruction": {"parts": [{"text": system_prompt}]}, "contents": contents, "tools": GEMINI_TOOLS}
    async with httpx.AsyncClient(timeout=20) as c:
        r = await c.post(url, json=body, headers={"x-goog-api-key": settings.GEMINI_API_KEY})
        r.raise_for_status()
    parts = (r.json().get("candidates") or [{}])[0].get("content", {}).get("parts") or []
    call = next((p["functionCall"] for p in parts if "functionCall" in p), None)
    return {"text": "".join(p.get("text", "") for p in parts).strip() or None, "function_call": call, "parts": parts}


async def _sarvam_tts(text: str, voice_id: Optional[str], language: str = "hi-IN") -> AsyncIterator[bytes]:
    if not voice_id:
        log.warning("sarvam_tts_skipped_no_voice_id")
        return
    import websockets
    async with websockets.connect("wss://api.sarvam.ai/voices/clone/ws",
                                  extra_headers={"api-subscription-key": settings.SARVAM_API_KEY}) as ws:
        await ws.send(json.dumps({
            "type": "config",
            "data": {
                "voice_id": voice_id,
                "target_language_code": language,
                "output_audio_codec": "linear16",
                "speech_sample_rate": 16000,
            },
        }))
        await ws.send(json.dumps({"type": "text", "data": {"text": text}}))
        await ws.send(json.dumps({"type": "flush"}))
        async for m in ws:
            if isinstance(m, bytes):
                yield m
                continue
            d = json.loads(m)
            data = d.get("data") if isinstance(d.get("data"), dict) else {}
            audio = data.get("audio") or d.get("audio")
            if audio:
                yield base64.b64decode(audio)
            if (
                d.get("type") in ("end", "done", "final")
                or data.get("event_type") == "final"
                or data.get("final")
            ):
                return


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
            text = (ev.get("text") if isinstance(ev, dict) else getattr(ev, "text", None)) or ""
            if text.strip():
                asyncio.create_task(self.session.run_llm_turn(text.strip()))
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
                 llm_turn_fn=None, tool_dispatcher=None, from_number: str = "", to_number: str = ""):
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
        self.tts_stream_fn = tts_stream_fn or _sarvam_tts
        self.llm_turn_fn = llm_turn_fn or _gemini_turn
        self.tool_dispatcher = tool_dispatcher or dispatch_tool

    def _elapsed(self) -> float:
        return round(max(0.0, time.monotonic() - self._start_mono), 2)

    def _spool_pcm(self, pcm: bytes) -> None:
        if not pcm or self._spool_bytes >= MAX_SPOOL_BYTES:
            return
        try:
            if self._spool_file is None:
                self._spool_file = tempfile.NamedTemporaryFile(prefix="echo_", suffix=".pcm", delete=False)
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
        await self.ws.send_json({"event": "clearAudio", "streamId": self.stream_id})

    async def play_pcm(self, pcm: bytes) -> None:
        for i in range(0, len(pcm), CHUNK):
            if self.cancel_tts.is_set() or self.closed:
                return
            await self.ws.send_json({"event": "playAudio", "media": {
                "contentType": "audio/x-l16", "sampleRate": 16000, "payload": base64.b64encode(pcm[i:i + CHUNK]).decode()}})
            await asyncio.sleep(0)

    async def _say(self, text: str) -> None:
        self.cancel_tts.clear()
        self.speaking = True
        try:
            async for chunk in self.tts_stream_fn(text, self.profile.voice_id, self.profile.language):
                if self.cancel_tts.is_set() or self.closed:
                    break
                await self.play_pcm(chunk)
        finally:
            self.speaking = False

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

    async def run_llm_turn(self, user_text: str) -> None:
        t0 = self._elapsed()
        self.turns.append({"speaker": "guest", "text": user_text, "start": t0, "end": t0})
        self.history.append({"role": "user", "parts": [{"text": user_text}]})
        for _ in range(MAX_TOOL_ROUNDS):
            if self.closed:
                return
            out = await self.llm_turn_fn(self.history, self.profile.system_prompt)
            call = out.get("function_call")
            if not call:
                if out.get("text"):
                    ts = self._elapsed()
                    self.turns.append({"speaker": "echo", "text": out["text"], "start": ts, "end": ts})
                    self.history.append({"role": "model", "parts": [{"text": out["text"]}]})
                    await self._say(out["text"])
                return
            name = call.get("name", "")
            self.history.append({"role": "model", "parts": out.get("parts") or [{"functionCall": call}]})
            if name not in getattr(self.profile, "allowed_tools", _KNOWN.keys()):
                result = {"error": f"Tool '{name}' is disabled for this workspace. Offer to have the team follow up on WhatsApp."}
            else:
                filler = asyncio.create_task(self.play_pcm(self.profile.fillers[0])) if self.profile.fillers else None
                result = await run_in_threadpool(self.tool_dispatcher, self.tenant_slug, name, dict(call.get("args") or {}),
                                                 call_id=self.call_id)
                if filler:
                    await filler
            ok, summary = self._summarize_tool_result(name, result)
            self.tool_calls.append({"name": name, "at": self._elapsed(), "ok": ok, "summary": summary})
            self.history.append({"role": "user", "parts": [{"functionResponse": {"name": name, "response": result}}]})

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        self.ended_at = datetime.now(timezone.utc).isoformat()
        self.cancel_tts.set()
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
