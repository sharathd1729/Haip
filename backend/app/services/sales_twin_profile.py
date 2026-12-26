"""Sales Voice Twin profile: style DNA, Sarvam cloned-voice id, pre-rendered filler clips, the spoken-Hinglish system prompt,
and the short-lived HMAC token that lets Vobiz's WebSocket in. Built offline by scripts/build_sales_twin.py. No DB, no network."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import date
import logging
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from app.core.config import settings

log = logging.getLogger(__name__)
MAX_FILLERS, MAX_FILLER_BYTES = 10, 512 * 1024
MAX_BACKCHANNELS, MAX_BACKCHANNEL_BYTES = 12, 40 * 1024      # 16 kHz s16le: 40 KB is 1.25 s; a backchannel is well under one second
# Only domain facts from style_dna.json reach the live prompt. Tone cues, opening lines, call-flow scripts, discovery questions and
# Hindi catchphrases are left out on purpose: the model repeated them as verbal tics and re-asked questions already answered.
_BACKGROUND = (
    ("objection_playbooks", "Domain facts and how to handle common objections (prices still come only from availability_quote)"),
    ("forbidden_habits", "Never do"),
)


@dataclass
class TwinProfile:
    rep_name: str
    voice_id: Optional[str]
    language: str
    style_dna: dict
    system_prompt: str
    fillers: list[bytes] = field(default_factory=list)      # raw 16 kHz mono s16le PCM
    loaded_from: Optional[str] = None
    allowed_tools: tuple[str, ...] = ("availability_quote", "negotiate", "send_hold_link")
    barge_in: int = 3
    prompt_version: int = 1
    persona_prompt: str = ""
    room_tone: bytes = b""                                                    # optional workspace room_tone.pcm; else a generated one
    backchannels_by_lang: dict[str, list[bytes]] = field(default_factory=dict)   # tiny "mm-hmm" clips played while the caller talks
    _bc_turn: int = 0
    fillers_by_lang: dict[str, list[bytes]] = field(default_factory=dict)   # "en-IN" / "hi-IN" -> clips; files without a prefix serve both
    tts_pace: float = 1.0                                                     # voice speed (sarvam_voice.json "tts_pace", 0.8-1.5)
    greeting_text: str = ""                                                   # spoken first, in English, before the caller says anything
    greeting_pcm: bytes = b""
    _filler_turn: int = 0

    def prompt_for(self, language: str, today: Optional[date] = None, facts: str = "") -> str:
        """The system prompt for the caller's current language, today's date and what the caller has already told us."""
        return compile_system_prompt(self.style_dna, rep_name=self.rep_name, persona_prompt=self.persona_prompt,
                                     allowed_tools=self.allowed_tools, language=language, greeting_text=self.greeting_text,
                                     today=today, facts=facts)

    def backchannel_for(self, language: str) -> Optional[bytes]:
        pool = self.backchannels_by_lang.get(language)
        if not pool:
            return None
        self._bc_turn += 1
        return pool[self._bc_turn % len(pool)]

    def filler_for(self, language: str) -> Optional[bytes]:
        """Next calm hold clip in the caller's language; any clip as a last resort; None when there are none."""
        pool = self.fillers_by_lang.get(language) or self.fillers
        if not pool:
            return None
        self._filler_turn += 1
        return pool[self._filler_turn % len(pool)]


def _lines(v) -> list[str]:
    items = v if isinstance(v, list) else ([v] if v else [])
    return [str(x if not isinstance(x, dict) else " - ".join(str(y) for y in x.values()))[:300] for x in items][:12]


HARD_RULES_TEXT = (
    "Hard rules: never invent a price, availability, discount or payment link. For any dates, rate or availability, call "
    "availability_quote. For any discount ask, call negotiate and say only what it returns. To hold dates and send a payment link "
    "on WhatsApp, call send_hold_link with the guest's number, and only after the guest agrees. If a tool returns an error or says "
    "pricing will be confirmed on WhatsApp, say that plainly. Ask for check-in and check-out dates and number of guests before quoting."
)


LIVE_CALL_RULES = (
    "Listen first. Answer exactly what the caller just asked, directly, in one or two short sentences (about 30 words at most), then "
    "ask at most one question, and never ask for something the caller already told you. "
    "You are speaking aloud: no bullet points, lists, markdown, symbols or abbreviations. Say prices, dates and specs the way a person "
    "says them: 'twenty-five thousand rupees a day', 'the twenty-eighth of December', 'eight guests', 'six amp and sixteen amp sockets'. "
    "Jump straight into the answer or the next question: never start or end a reply with a filler acknowledgment ('Got it', 'Alright', "
    "'Okay', 'Sure', 'I understand', 'Great'), and never open two replies in a row the same way. Acknowledge briefly only when the caller "
    "gives a major new detail or changes plans. "
    "Speak plainly and calmly. Never laugh and never write laughter (no 'haha', 'hehe', 'lol'), no stage directions or asterisks, and no "
    "exclamation-heavy fake enthusiasm: use no exclamation marks. Do not force catchphrases, fillers or mannerisms, and never repeat the "
    "same stock phrase or opener in consecutive turns. Do not pitch unless asked and do not invent urgency. The background notes below "
    "are light guidance on tone and domain facts, not a script; where a note and a rule here conflict, the rule here wins."
)


def date_rules(today: date) -> str:
    return (f"Today is {today.strftime('%A')}, {today.day} {today.strftime('%B %Y')} (India time). The caller's dates always mean the "
            "next upcoming occurrence: never ask which year for an upcoming date, and never send a date before today to any tool. "
            f"Examples with today as {today.isoformat()}: pick the nearest future year, so a month and day that already passed this "
            f"year means {today.year + 1}. Send dates to tools as YYYY-MM-DD.")


def compile_system_prompt(profile_or_dna: dict, *, rep_name: str, persona_prompt: str = "",
                          allowed_tools: Optional[tuple[str, ...] | list[str]] = None, language: str = "en-IN",
                          greeting_text: str = "", today: Optional[date] = None, facts: str = "") -> str:
    dna = profile_or_dna.get("style_dna", profile_or_dna) if isinstance(profile_or_dna, dict) else {}
    hindi = str(language or "").lower().startswith("hi")
    biz = str(dna.get("business_name") or "").strip()[:80]
    out = [
        f"You are {rep_name}, a sales rep on a live phone call for {biz + ', ' if biz else ''}a hospitality business in India. "
        "You are speaking, not writing: no lists, no emoji.",
        LIVE_CALL_RULES,
        HARD_RULES_TEXT,
        *([date_rules(today)] if today else []),
        *([f"Already given by the caller on this call (do not ask again): {facts}"] if facts else []),
        ("Language: the caller is speaking Hindi or Hinglish, so reply in Hinglish (Hindi and English mixed, Roman letters), the way "
         "they do. Switch to clean English the moment they switch."
         if hindi else
         "Language: reply in clean Indian English. If the caller switches to Hindi or Hinglish, reply in Hinglish; otherwise stay in English."),
    ]
    if greeting_text:
        out.append(f'You already greeted the caller with: "{greeting_text[:300]}". Do not greet again.')
    if persona_prompt and persona_prompt.strip():
        out.append(f"Workspace persona instructions:\n{persona_prompt.strip()[:2000]}")
    if allowed_tools is not None:
        enabled = [t for t in allowed_tools if t]
        out.append("Enabled tools: " + (", ".join(enabled) if enabled else "none (offer to have the team confirm on WhatsApp)."))
    for key, heading in _BACKGROUND:
        rows = _lines(dna.get(key))
        if rows:
            out.append(f"{heading}:\n" + "\n".join(f"- {r}" for r in rows))
    return "\n\n".join(out)


def _json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        log.warning("sales_twin_json_unreadable file=%s error=%s", path.name, str(exc)[:120])
        return {}


def _voice_id(d: dict) -> Optional[str]:
    data = d.get("data") if isinstance(d.get("data"), dict) else {}
    for v in (d.get("voice_id"), d.get("id"), data.get("voice_id"), data.get("id")):
        if isinstance(v, str) and v.strip():
            return v.strip()
    return None


def _dir(twin_dir, tenant_slug) -> Optional[Path]:
    if twin_dir:
        p = Path(twin_dir)
        return p if p.is_dir() else None
    base = settings.SALES_TWIN_DIR
    if not base:
        return None
    if tenant_slug and (Path(base) / tenant_slug).is_dir():
        return Path(base) / tenant_slug
    return Path(base) if Path(base).is_dir() else None


def _behavior_overrides(behavior: Optional[dict]) -> tuple[str, tuple[str, ...], int, int]:
    default_tools = ("availability_quote", "negotiate", "send_hold_link")
    if not isinstance(behavior, dict):
        return "", default_tools, 3, 1
    persona = str(behavior.get("persona_prompt") or "")[:2000]
    raw_tools = behavior.get("tools")
    if isinstance(raw_tools, dict):
        allowed = tuple(k for k in default_tools if raw_tools.get(k, True))
    elif isinstance(raw_tools, list):
        allowed = tuple(t["key"] for t in raw_tools if isinstance(t, dict) and t.get("key") in default_tools and t.get("enabled"))
    else:
        allowed = default_tools
    if "availability_quote" not in allowed:
        allowed = ()
    try:
        barge_in = max(1, min(5, int(behavior.get("barge_in", 3))))
    except (TypeError, ValueError):
        barge_in = 3
    try:
        version = max(1, int(behavior.get("prompt_version", 1)))
    except (TypeError, ValueError):
        version = 1
    return persona, allowed, barge_in, version


def load_profile(twin_dir=None, *, tenant_slug: Optional[str] = None, behavior: Optional[dict] = None) -> TwinProfile:
    persona, allowed, barge_in, version = _behavior_overrides(behavior)
    d = _dir(twin_dir, tenant_slug)
    if d is None:
        name = "Haip Concierge"
        dna = {"persona_summary": "A polite, warm concierge who keeps answers short.",
               "tone_markers": ["warm", "respectful", "to the point"], "hinglish_codemix_phrases": ["ji bilkul", "main check karke batati hoon"]}
        return TwinProfile(
            name, None, "hi-IN", dna,
            compile_system_prompt(dna, rep_name=name, persona_prompt=persona, allowed_tools=allowed),
            allowed_tools=allowed, barge_in=barge_in, prompt_version=version, persona_prompt=persona,
        )
    dna, voice = _json(d / "style_dna.json"), _json(d / "sarvam_voice.json")
    name = str(dna.get("rep_name") or voice.get("rep_name") or "Haip Concierge")[:60]
    fillers, by_lang = [], {}
    for f in sorted([p for p in [*d.glob("fillers/*.pcm"), *d.glob("fillers/*.raw")] if not p.name.startswith(".")],
                    key=lambda p: p.name)[:MAX_FILLERS]:
        try:
            if f.stat().st_size > MAX_FILLER_BYTES:
                continue
            clip = f.read_bytes()
        except OSError as exc:
            log.warning("sales_twin_filler_unreadable file=%s error=%s", f.name, str(exc)[:120])
            continue
        fillers.append(clip)
        langs = [code for code in ("en-IN", "hi-IN") if f.name.startswith(code)] or ["en-IN", "hi-IN"]
        for code in langs:
            by_lang.setdefault(code, []).append(clip)
    backchannels: dict[str, list[bytes]] = {}
    for f in sorted([p for p in d.glob("backchannels/*.pcm") if not p.name.startswith(".")], key=lambda p: p.name)[:MAX_BACKCHANNELS]:
        try:
            if f.stat().st_size > MAX_BACKCHANNEL_BYTES:        # a long clip would talk over the caller
                log.warning("sales_twin_backchannel_too_long file=%s", f.name)
                continue
            clip = f.read_bytes()
        except OSError as exc:
            log.warning("sales_twin_backchannel_unreadable file=%s error=%s", f.name, str(exc)[:120])
            continue
        for code in [c for c in ("en-IN", "hi-IN") if f.name.startswith(c)]:     # unprefixed clips are ignored: they need a language
            backchannels.setdefault(code, []).append(clip)
    if backchannels:
        log.info("sales_twin_backchannels_loaded en=%d hi=%d", len(backchannels.get("en-IN", [])), len(backchannels.get("hi-IN", [])))
    room_tone = b""
    try:
        rt = d / "room_tone.pcm"
        if rt.is_file() and 3200 <= rt.stat().st_size <= 2 * 1024 * 1024:
            room_tone = rt.read_bytes()[: (rt.stat().st_size // 2) * 2]
    except OSError:
        pass
    greeting = _json(d / "greeting.json")
    greeting_text, greeting_pcm = str(greeting.get("text") or "")[:300], b""
    try:
        gp = d / "greeting.pcm"
        if greeting_text and gp.is_file() and gp.stat().st_size <= MAX_FILLER_BYTES * 2:
            greeting_pcm = gp.read_bytes()
    except OSError as exc:
        log.warning("sales_twin_greeting_unreadable error=%s", str(exc)[:120])
    if not greeting_pcm:
        greeting_text = ""
    try:
        pace = max(0.8, min(1.5, float(voice.get("tts_pace", 1.0))))
    except (TypeError, ValueError):
        pace = 1.0
    return TwinProfile(
        name, _voice_id(voice), str(dna.get("language") or "hi-IN"), dna,
        compile_system_prompt(dna, rep_name=name, persona_prompt=persona, allowed_tools=allowed, greeting_text=greeting_text),
        fillers, str(d), allowed_tools=allowed, barge_in=barge_in, prompt_version=version, persona_prompt=persona,
        fillers_by_lang=by_lang, backchannels_by_lang=backchannels, room_tone=room_tone, greeting_text=greeting_text, greeting_pcm=greeting_pcm, tts_pace=pace,
    )


# ── short-lived WebSocket token ───────────────────────────────────────────────────────────────────────────────────────
def _mac(payload: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), payload.encode(), hashlib.sha256).hexdigest()


def sign_ws_token(tenant_slug: str, call_id: str, *, ttl_seconds: int = 120) -> str:
    payload = base64.urlsafe_b64encode(f"{tenant_slug}|{call_id}|{int(time.time()) + ttl_seconds}".encode()).decode()
    return f"{payload}.{_mac(payload)}"


def verify_ws_token(token: Optional[str], expected_tenant_slug: str, *, now: Optional[int] = None) -> Optional[str]:
    """The call id when the token is genuine, unexpired and for this tenant; else None."""
    try:
        payload, mac = (token or "").split(".", 1)
        if not hmac.compare_digest(mac, _mac(payload)):
            return None
        slug, rest = base64.urlsafe_b64decode(payload.encode()).decode().split("|", 1)
        call_id, exp = rest.rsplit("|", 1)
        if slug != expected_tenant_slug or int(exp) < (now if now is not None else int(time.time())) or not call_id:
            return None
        return call_id
    except (ValueError, UnicodeDecodeError):
        return None
