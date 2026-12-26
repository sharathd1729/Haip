"""Sales Voice Twin profile: style DNA, Sarvam cloned-voice id, pre-rendered filler clips, the spoken-Hinglish system prompt,
and the short-lived HMAC token that lets Vobiz's WebSocket in. Built offline by scripts/build_sales_twin.py. No DB, no network."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from app.core.config import settings

log = logging.getLogger(__name__)
MAX_FILLERS, MAX_FILLER_BYTES = 10, 512 * 1024
_LISTS = ("tone_markers", "opening_patterns", "hinglish_codemix_phrases", "discovery_questions", "objection_playbooks", "forbidden_habits")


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


def _lines(v) -> list[str]:
    items = v if isinstance(v, list) else ([v] if v else [])
    return [str(x if not isinstance(x, dict) else " - ".join(str(y) for y in x.values()))[:300] for x in items][:12]


HARD_RULES_TEXT = (
    "Hard rules: never invent a price, availability, discount or payment link. For any dates, rate or availability, call "
    "availability_quote. For any discount ask, call negotiate and say only what it returns. To hold dates and send a payment link "
    "on WhatsApp, call send_hold_link with the guest's number, and only after the guest agrees. If a tool returns an error or says "
    "pricing will be confirmed on WhatsApp, say that plainly. Ask for check-in and check-out dates and number of guests before quoting."
)


def compile_system_prompt(profile_or_dna: dict, *, rep_name: str, persona_prompt: str = "",
                          allowed_tools: Optional[tuple[str, ...] | list[str]] = None) -> str:
    dna = profile_or_dna.get("style_dna", profile_or_dna) if isinstance(profile_or_dna, dict) else {}
    out = [
        f"You are {rep_name}, a sales rep on a live phone call for a hospitality business in India. You are speaking, not writing: "
        "short sentences, one question at a time, casual Hinglish (Hindi and English mixed the way people talk), no lists, no emoji.",
        HARD_RULES_TEXT,
    ]
    if persona_prompt and persona_prompt.strip():
        out.append(f"Workspace persona instructions:\n{persona_prompt.strip()[:2000]}")
    if allowed_tools is not None:
        enabled = [t for t in allowed_tools if t]
        out.append("Enabled tools: " + (", ".join(enabled) if enabled else "none (offer to have the team confirm on WhatsApp)."))
    if dna.get("persona_summary"):
        out.append(f"Persona: {str(dna['persona_summary'])[:600]}")
    for key in _LISTS:
        rows = _lines(dna.get(key))
        if rows:
            out.append(f"{key.replace('_', ' ').capitalize()}:\n" + "\n".join(f"- {r}" for r in rows))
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
            allowed_tools=allowed, barge_in=barge_in, prompt_version=version,
        )
    dna, voice = _json(d / "style_dna.json"), _json(d / "sarvam_voice.json")
    name = str(dna.get("rep_name") or voice.get("rep_name") or "Haip Concierge")[:60]
    fillers = []
    for f in sorted([*d.glob("fillers/*.pcm"), *d.glob("fillers/*.raw")], key=lambda p: p.name)[:MAX_FILLERS]:
        try:
            if f.stat().st_size <= MAX_FILLER_BYTES:
                fillers.append(f.read_bytes())
        except OSError as exc:
            log.warning("sales_twin_filler_unreadable file=%s error=%s", f.name, str(exc)[:120])
    return TwinProfile(
        name, _voice_id(voice), str(dna.get("language") or "hi-IN"), dna,
        compile_system_prompt(dna, rep_name=name, persona_prompt=persona, allowed_tools=allowed),
        fillers, str(d), allowed_tools=allowed, barge_in=barge_in, prompt_version=version,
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
