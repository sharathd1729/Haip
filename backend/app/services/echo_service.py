"""HAIP Echo control-room service (Phase 5 Step 2).

Settings live under ``tenants.ai_features["echo"]`` keyed by department (Option A, no migration).
Echo call records live in the existing ``calls`` table with ``ivr_provider="echo"``.
No LLM or Sarvam network calls happen in any request handler here; twin builds and recording
finalisation run on Celery queue ``default``.
"""
from __future__ import annotations

import array
import json
import math
import os
import re
import struct
import uuid
import wave
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from typing import Any, Optional

from sqlalchemy import desc, or_
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import append_audit
from app.core.config import settings
from app.models.call import Call, CallDirection, RecordingStatus
from app.models.tenant import Tenant
from app.services import agent_orchestrator
from app.services import media_storage
from app.services import sales_twin_profile as twin

LIVE_AGENT = "sales"
DEPARTMENTS: tuple[tuple[str, str, str], ...] = (
    ("sales", "Echo Sales", "sales"),
    ("front_desk", "Echo Front Desk", "concierge"),
    ("concierge", "Echo Concierge", "concierge"),
    ("care", "Echo Care", "ops"),
)
DEPT_LABELS = {k: label for k, label, _ in DEPARTMENTS}

TOOL_DEFS: tuple[dict[str, str], ...] = (
    {
        "key": "availability_quote",
        "label": "Check availability & quote",
        "why": "Reads live availability and published pricing for the guest's dates.",
    },
    {
        "key": "negotiate",
        "label": "Negotiate within floor",
        "why": "Offers up to your workspace's max discount; never in peak season.",
    },
    {
        "key": "send_hold_link",
        "label": "Send hold & payment link",
        "why": "Holds dates and sends a Razorpay payment link on WhatsApp after the guest agrees.",
    },
)
TOOL_KEYS = tuple(t["key"] for t in TOOL_DEFS)
MONEY_TOOLS = ("negotiate", "send_hold_link")
OUTCOMES = ("quoted", "hold_sent", "escalated", "dropped")
ALLOWED_SOURCE_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".opus", ".flac", ".webm", ".aac"}
MAX_SOURCES = 20
MAX_PEAKS = 200
MAX_PERSONA_CHARS = 2000
MAX_DNA_CHARS = 24_000


def mask_phone(phone: Optional[str]) -> str:
    if not phone:
        return ""
    digits = re.sub(r"\D", "", str(phone))
    if len(digits) < 4:
        return "••••"
    return f"••••{digits[-4:]}"


def normalize_india_e164(phone: Optional[str]) -> str:
    raw = (phone or "").strip()
    if not raw:
        return ""
    digits = re.sub(r"\D", "", raw)
    if digits.startswith("91") and len(digits) == 12:
        return f"+{digits}"
    if digits.startswith("0") and len(digits) == 11:
        return f"+91{digits[1:]}"
    if len(digits) == 10 and digits[0] in "6789":
        return f"+91{digits}"
    if raw.startswith("+") and 10 <= len(digits) <= 15:
        return f"+{digits}"
    raise ValueError("Enter a valid Indian phone number (+91 followed by 10 digits).")


def validate_tenant_r2_key(tenant_id: str, r2_key: str) -> str:
    key = (r2_key or "").strip()
    if not key or "\x00" in key or "\\" in key or key.startswith("/"):
        raise ValueError("Invalid storage key.")
    parts = key.split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise ValueError("Invalid storage key.")
    if not key.startswith(f"{tenant_id}/"):
        raise ValueError("Storage key must belong to this workspace.")
    return key


def tenant_twin_dir(tenant_slug: str) -> Optional[Path]:
    base = settings.SALES_TWIN_DIR
    if not base or not tenant_slug:
        return None
    base_resolved = Path(base).resolve()
    candidate = (base_resolved / tenant_slug).resolve()
    try:
        candidate.relative_to(base_resolved)
    except ValueError:
        return None
    return candidate


def resolve_reference_wav(tenant_slug: str) -> Optional[Path]:
    """Return tenant-scoped ``voice_reference_10_15s.wav`` path, or None. Never accepts client paths."""
    d = tenant_twin_dir(tenant_slug)
    if d is None or not d.is_dir():
        return None
    target = (d / "voice_reference_10_15s.wav").resolve()
    try:
        target.relative_to(d)
    except ValueError:
        return None
    return target if target.is_file() else None


def compute_peaks_from_pcm16(pcm_bytes: bytes, buckets: int = MAX_PEAKS) -> list[float]:
    if not pcm_bytes or len(pcm_bytes) < 2:
        return []
    usable = len(pcm_bytes) - (len(pcm_bytes) % 2)
    samples = array.array("h")
    samples.frombytes(pcm_bytes[:usable])
    total = len(samples)
    if total == 0:
        return []
    n = max(1, min(buckets, total))
    step = total / n
    raw: list[float] = []
    for i in range(n):
        start = int(i * step)
        end = max(start + 1, min(total, int((i + 1) * step)))
        stride = max(1, (end - start) // 256)
        peak = 0
        for j in range(start, end, stride):
            v = abs(samples[j])
            if v > peak:
                peak = v
        raw.append(peak / 32768.0)
    mx = max(raw) or 1.0
    return [round(min(1.0, v / mx), 3) if mx > 0.001 else 0.0 for v in raw]


def wav_meta_and_peaks(path: Path, buckets: int = MAX_PEAKS) -> tuple[float, int, list[float]]:
    try:
        with wave.open(str(path), "rb") as wf:
            frames = wf.getnframes()
            sr = wf.getframerate() or 16000
            width = wf.getsampwidth()
            channels = wf.getnchannels() or 1
            duration = round(frames / float(sr), 2) if sr > 0 else 0.0
            pcm = wf.readframes(min(frames, sr * 120))  # cap 120 s for reference peaks
            if width == 2 and channels == 1:
                peaks = compute_peaks_from_pcm16(pcm, buckets)
            elif width == 2 and channels > 1:
                arr = array.array("h")
                usable = len(pcm) - (len(pcm) % (2 * channels))
                arr.frombytes(pcm[:usable])
                mono = array.array("h", (arr[i] for i in range(0, len(arr), channels)))
                peaks = compute_peaks_from_pcm16(mono.tobytes(), buckets)
            else:
                peaks = []
            return duration, sr, peaks
    except Exception:  # noqa: BLE001
        return 0.0, 0, []


def pcm16_to_wav_bytes(pcm_bytes: bytes, sample_rate: int = 16000) -> bytes:
    buf = BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def format_sarvam_error(exc: Exception | str) -> str:
    """Turn Sarvam SDK/API errors into one clean human-readable line with no headers or tracebacks."""
    raw = str(exc) if not isinstance(exc, str) else exc
    # Extract nested JSON/dict message from sarvamai errors (`body: {'error': {'message': '...'}}`).
    msg = ""
    for pattern in (
        r"""['"]message['"]\s*:\s*['"]([^'"]{3,220})['"]""",
        r"""['"]detail['"]\s*:\s*['"]([^'"]{3,220})['"]""",
    ):
        m = re.search(pattern, raw)
        if m:
            msg = m.group(1).strip()
            break
    if not msg:
        first = raw.splitlines()[0].strip() if raw.splitlines() else "Build failed."
        first = re.sub(r"headers:\s*\{.*?\}\s*,?\s*", "", first)
        msg = first[:220] or "Build failed."
    low = msg.lower()
    if "maximum 20 files" in low or "too many files" in low:
        return "Sarvam accepts at most 20 recordings per build. Remove extra files and retry."
    if "no clean non-overlapping" in low or "no solo" in low:
        return "No clean solo-rep speech found. Upload calls with less speaker overlap or background noise."
    if "too short" in low or "duration" in low and ("short" in low or "minimum" in low):
        return f"Audio quality check failed: {msg}"
    if "noise" in low or "quality" in low or "silence" in low or "unclear" in low:
        return f"Audio quality check failed: {msg}"
    if "unsupported" in low and ("format" in low or "extension" in low or "codec" in low):
        return f"Unsupported audio format: {msg}"
    if "sarvam" in low and "key" in low:
        return "Sarvam API credentials are missing or invalid on the server."
    if "401" in low or "403" in low or "unauthorized" in low:
        return "Voice service rejected server credentials. Check server configuration."
    return msg[:220]


# ── Settings storage under tenants.ai_features["echo"] ────────────────────────────────────────────────────────────────

def _default_agent_cfg() -> dict[str, Any]:
    return {
        "enabled": True,
        "persona_prompt": "",
        "tools": {k: True for k in TOOL_KEYS},
        "barge_in": 3,
        "escalation_number": "",
        "prompt_version": 1,
        "sources": [],
        "build_job": None,
    }


def read_echo_config(tenant: Tenant, agent: str = LIVE_AGENT) -> dict[str, Any]:
    root = (tenant.ai_features or {}).get("echo") if isinstance(tenant.ai_features, dict) else None
    stored = root.get(agent) if isinstance(root, dict) and isinstance(root.get(agent), dict) else {}
    cfg = _default_agent_cfg()
    cfg["enabled"] = bool(stored.get("enabled", True))
    cfg["persona_prompt"] = str(stored.get("persona_prompt") or "")[:MAX_PERSONA_CHARS]
    raw_tools = stored.get("tools") if isinstance(stored.get("tools"), dict) else {}
    tools_map = {k: bool(raw_tools.get(k, True)) for k in TOOL_KEYS}
    if not tools_map["availability_quote"]:
        tools_map["negotiate"] = False
        tools_map["send_hold_link"] = False
    cfg["tools"] = tools_map
    try:
        cfg["barge_in"] = max(1, min(5, int(stored.get("barge_in", 3))))
    except (TypeError, ValueError):
        cfg["barge_in"] = 3
    cfg["escalation_number"] = str(stored.get("escalation_number") or "")
    try:
        cfg["prompt_version"] = max(1, int(stored.get("prompt_version", 1)))
    except (TypeError, ValueError):
        cfg["prompt_version"] = 1
    cfg["sources"] = list(stored.get("sources") or [])[:MAX_SOURCES]
    cfg["build_job"] = stored.get("build_job") if isinstance(stored.get("build_job"), dict) else None
    return cfg


def write_echo_config(tenant: Tenant, agent: str, patch: dict[str, Any]) -> dict[str, Any]:
    features = dict(tenant.ai_features or {})
    echo = dict(features.get("echo") or {})
    current = read_echo_config(tenant, agent)
    current.update(patch)
    echo[agent] = current
    features["echo"] = echo
    tenant.ai_features = features
    flag_modified(tenant, "ai_features")
    return current


def is_agent_enabled(tenant: Tenant, agent: str = LIVE_AGENT) -> bool:
    return read_echo_config(tenant, agent)["enabled"]


def escalation_number_for(tenant: Tenant, agent: str = LIVE_AGENT) -> str:
    cfg = read_echo_config(tenant, agent)
    if cfg["escalation_number"]:
        return cfg["escalation_number"]
    ivr_cfg = tenant.ivr_config if isinstance(tenant.ivr_config, dict) else {}
    return str(ivr_cfg.get("forward_number") or "")


# ── Fleet ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

def _echo_calls_query(db: Session, tenant_id: str):
    return db.query(Call).filter(Call.tenant_id == tenant_id, Call.ivr_provider == "echo")


def get_fleet(db: Session, tenant: Tenant, *, caps: Optional[set[str]] = None) -> dict[str, Any]:
    cfg = read_echo_config(tenant, LIVE_AGENT)
    profile = twin.load_profile(tenant_slug=tenant.slug, behavior=cfg)
    orch = agent_orchestrator.status(db, tenant, caps=caps)
    orch_map = {a["key"]: a for a in orch.get("agents", [])}

    now = datetime.now(timezone.utc)
    since = now - timedelta(hours=24)
    recent_calls = (
        _echo_calls_query(db, tenant.id)
        .filter(Call.created_at >= since)
        .order_by(desc(Call.created_at))
        .all()
    )
    calls_24h = len(recent_calls)
    escalations_24h = sum(1 for c in recent_calls if c.transfer_to_human)
    last_call = _echo_calls_query(db, tenant.id).order_by(desc(Call.created_at)).first()

    # 24 hourly buckets (oldest -> newest) for the quiet Sparkline.
    hourly = [0] * 24
    for c in recent_calls:
        ts = c.created_at
        if ts is None:
            continue
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        age_h = int((now - ts).total_seconds() // 3600)
        if 0 <= age_h < 24:
            hourly[23 - age_h] += 1

    ivr_cfg = tenant.ivr_config if isinstance(tenant.ivr_config, dict) else {}
    vobiz_number = str(ivr_cfg.get("did_number") or tenant.sip_trunk_number or "")

    cards = []
    for key, label, orch_key in DEPARTMENTS:
        if key == LIVE_AGENT:
            state = "live" if cfg["enabled"] else "paused"
            voice_status = "ready" if profile.voice_id else "none"
            cards.append({
                "key": key,
                "label": label,
                "state": state,
                "enabled": cfg["enabled"],
                "gear": (orch_map.get(orch_key) or {}).get("gear", "manual"),
                "vobiz_number": mask_phone(vobiz_number) if vobiz_number else "",
                "escalation_number": mask_phone(escalation_number_for(tenant, key)),
                "voice": {"name": profile.rep_name, "language": profile.language, "status": voice_status},
                "calls_24h": calls_24h,
                "escalations_24h": escalations_24h,
                "last_call_at": last_call.created_at.isoformat() if last_call and last_call.created_at else None,
                "hourly_24h": hourly,
            })
        else:
            cards.append({
                "key": key,
                "label": label,
                "state": "not_set_up",
                "enabled": False,
                "gear": (orch_map.get(orch_key) or {}).get("gear", "manual"),
                "vobiz_number": "",
                "escalation_number": "",
                "voice": {"name": "", "language": "", "status": "none"},
                "calls_24h": 0,
                "escalations_24h": 0,
                "last_call_at": None,
                "hourly_24h": [],
            })
    return {"agents": cards}


def toggle_agent(db: Session, tenant: Tenant, agent: str, enabled: bool, *, actor_user_id: str) -> dict[str, Any]:
    if agent != LIVE_AGENT:
        raise LookupError(f"Agent '{agent}' is not set up yet.")
    old = read_echo_config(tenant, agent)["enabled"]
    updated = write_echo_config(tenant, agent, {"enabled": bool(enabled)})
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_user_id,
        action="echo.agent_toggled",
        target_type="tenant",
        target_id=tenant.id,
        payload={"agent": agent, "old": old, "new": bool(enabled)},
    )
    return {
        "key": agent,
        "enabled": updated["enabled"],
        "state": "live" if updated["enabled"] else "paused",
        "escalation_number": mask_phone(escalation_number_for(tenant, agent)),
    }


# ── Voice Twin Studio ─────────────────────────────────────────────────────────────────────────────────────────────────

def _mask_voice_id(voice_id: Optional[str]) -> str:
    if not voice_id:
        return ""
    if len(voice_id) <= 8:
        return voice_id[:2] + "••••"
    return f"{voice_id[:4]}••••{voice_id[-4:]}"


def _read_json_safe(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def get_twin(tenant: Tenant) -> dict[str, Any]:
    cfg = read_echo_config(tenant, LIVE_AGENT)
    profile = twin.load_profile(tenant_slug=tenant.slug, behavior=cfg)
    d = tenant_twin_dir(tenant.slug)
    ref = resolve_reference_wav(tenant.slug)
    duration_s, sr, peaks = wav_meta_and_peaks(ref) if ref else (0.0, 0, [])

    sarvam_meta = _read_json_safe(d / "sarvam_voice.json") if d and d.is_dir() else {}
    created_at = sarvam_meta.get("created_at") or (
        datetime.fromtimestamp((d / "sarvam_voice.json").stat().st_mtime, tz=timezone.utc).isoformat()
        if d and (d / "sarvam_voice.json").is_file() else None
    )
    dna_raw = dict(profile.style_dna or {})
    if len(json.dumps(dna_raw, ensure_ascii=False)) > MAX_DNA_CHARS:
        dna_raw = {k: (v[:12] if isinstance(v, list) else v) for k, v in dna_raw.items()}

    job = cfg.get("build_job")
    clone_status = "ready" if profile.voice_id else ("failed" if job and job.get("status") == "failed" else "none")
    return {
        "rep_name": profile.rep_name,
        "language": profile.language,
        "reference": {
            "exists": ref is not None,
            "duration_s": duration_s,
            "sample_rate": sr,
            "url": "/api/v1/echo/twin/reference" if ref else None,
            "peaks": peaks,
        },
        "clone": {
            "voice_id": profile.voice_id or "",
            "voice_id_masked": _mask_voice_id(profile.voice_id),
            "status": clone_status,
            "created_at": created_at,
        },
        "style_dna": dna_raw,
        "fillers": len(profile.fillers),
        "sources": cfg["sources"],
        "build_job": job,
    }


def add_source_upload(
    db: Session,
    tenant: Tenant,
    *,
    filename: str,
    content: bytes,
    content_type: str,
    actor_user_id: str,
) -> dict[str, Any]:
    cfg = read_echo_config(tenant, LIVE_AGENT)
    if len(cfg["sources"]) >= MAX_SOURCES:
        raise ValueError(f"Maximum {MAX_SOURCES} source recordings allowed. Remove one first.")
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(filename or "recording.mp3"))[-100:] or "recording.mp3"
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_SOURCE_EXTS:
        raise ValueError(f"Unsupported audio format ({ext or 'unknown'}). Use MP3, WAV, M4A, OGG, FLAC, or WEBM.")
    if not content:
        raise ValueError("Uploaded file is empty.")

    source_id = uuid.uuid4().hex[:16]
    r2_key = f"{tenant.id}/echo/sources/{source_id}_{safe_name}"
    media_storage._put(r2_key, content, content_type or "audio/mpeg")
    item = {
        "source_id": source_id,
        "filename": safe_name,
        "r2_key": r2_key,
        "size_bytes": len(content),
        "status": "ready",
        "origin": "upload",
        "added_at": datetime.now(timezone.utc).isoformat(),
    }
    sources = [*cfg["sources"], item]
    write_echo_config(tenant, LIVE_AGENT, {"sources": sources})
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_user_id,
        action="echo.source_added",
        target_type="tenant",
        target_id=tenant.id,
        payload={"source_id": source_id, "origin": "upload", "size_bytes": len(content)},
    )
    return item


def add_source_from_r2(db: Session, tenant: Tenant, r2_key: str, *, actor_user_id: str) -> dict[str, Any]:
    clean_key = validate_tenant_r2_key(tenant.id, r2_key)
    ext = Path(clean_key).suffix.lower()
    if ext not in ALLOWED_SOURCE_EXTS:
        raise ValueError(f"Unsupported audio format ({ext or 'unknown'}).")
    cfg = read_echo_config(tenant, LIVE_AGENT)
    if len(cfg["sources"]) >= MAX_SOURCES:
        raise ValueError(f"Maximum {MAX_SOURCES} source recordings allowed. Remove one first.")
    source_id = uuid.uuid4().hex[:16]
    item = {
        "source_id": source_id,
        "filename": os.path.basename(clean_key),
        "r2_key": clean_key,
        "size_bytes": None,
        "status": "ready",
        "origin": "r2",
        "added_at": datetime.now(timezone.utc).isoformat(),
    }
    sources = [*cfg["sources"], item]
    write_echo_config(tenant, LIVE_AGENT, {"sources": sources})
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_user_id,
        action="echo.source_added",
        target_type="tenant",
        target_id=tenant.id,
        payload={"source_id": source_id, "origin": "r2"},
    )
    return item


def remove_source(db: Session, tenant: Tenant, source_id: str, *, actor_user_id: str) -> dict[str, Any]:
    cfg = read_echo_config(tenant, LIVE_AGENT)
    kept = [s for s in cfg["sources"] if s.get("source_id") != source_id]
    if len(kept) == len(cfg["sources"]):
        raise LookupError("Source recording not found.")
    write_echo_config(tenant, LIVE_AGENT, {"sources": kept})
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_user_id,
        action="echo.source_removed",
        target_type="tenant",
        target_id=tenant.id,
        payload={"source_id": source_id},
    )
    return {"removed": source_id}


def set_build_job(tenant: Tenant, job: dict[str, Any]) -> dict[str, Any]:
    write_echo_config(tenant, LIVE_AGENT, {"build_job": job})
    return job


def queue_twin_build(db: Session, tenant: Tenant, *, rep_name: Optional[str], language: str, actor_user_id: str) -> dict[str, Any]:
    cfg = read_echo_config(tenant, LIVE_AGENT)
    if not cfg["sources"]:
        raise ValueError("Add at least one call recording before rebuilding the twin.")
    job_id = uuid.uuid4().hex
    now = datetime.now(timezone.utc).isoformat()
    job = {
        "job_id": job_id,
        "status": "queued",
        "stage": "queued",
        "error": None,
        "rep_name": (rep_name or tenant.brand_name or tenant.name or "Echo Sales")[:60],
        "language": language or "hi-IN",
        "created_at": now,
        "updated_at": now,
    }
    set_build_job(tenant, job)
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_user_id,
        action="echo.twin_build_queued",
        target_type="tenant",
        target_id=tenant.id,
        payload={"job_id": job_id, "sources": len(cfg["sources"])},
    )
    return job


def get_build_job(tenant: Tenant, job_id: str) -> dict[str, Any]:
    cfg = read_echo_config(tenant, LIVE_AGENT)
    job = cfg.get("build_job")
    if not job or job.get("job_id") != job_id:
        raise LookupError("Build job not found.")
    return job


# ── Behavior & Guardrails ─────────────────────────────────────────────────────────────────────────────────────────────

def get_behavior(tenant: Tenant, agent: str = LIVE_AGENT) -> dict[str, Any]:
    if agent != LIVE_AGENT:
        raise LookupError(f"Agent '{agent}' is not set up yet.")
    cfg = read_echo_config(tenant, agent)
    profile = twin.load_profile(tenant_slug=tenant.slug, behavior=cfg)
    tools_out = [
        {"key": t["key"], "label": t["label"], "why": t["why"], "enabled": bool(cfg["tools"].get(t["key"], False))}
        for t in TOOL_DEFS
    ]
    return {
        "agent": agent,
        "persona_prompt": cfg["persona_prompt"],
        "hard_rules": twin.HARD_RULES_TEXT,
        "tools": tools_out,
        "barge_in": cfg["barge_in"],
        "escalation_number": cfg["escalation_number"],
        "prompt_version": cfg["prompt_version"],
        "has_clone": bool(profile.voice_id),
        "compiled_prompt_preview": profile.system_prompt,
    }


def save_behavior(
    db: Session,
    tenant: Tenant,
    *,
    agent: str = LIVE_AGENT,
    persona_prompt: str,
    tools: list[dict[str, Any]],
    barge_in: int,
    escalation_number: str,
    actor_user_id: str,
) -> dict[str, Any]:
    if agent != LIVE_AGENT:
        raise LookupError(f"Agent '{agent}' is not set up yet.")
    if len(persona_prompt) > MAX_PERSONA_CHARS:
        raise ValueError(f"Persona prompt cannot exceed {MAX_PERSONA_CHARS} characters.")
    if not (1 <= barge_in <= 5):
        raise ValueError("Barge-in sensitivity must be between 1 and 5.")

    tools_map = {k: False for k in TOOL_KEYS}
    for row in tools:
        key = row.get("key")
        if key not in TOOL_KEYS:
            raise ValueError(f"Unknown tool key: {key}")
        tools_map[key] = bool(row.get("enabled"))
    if not tools_map["availability_quote"]:
        tools_map["negotiate"] = False
        tools_map["send_hold_link"] = False

    norm_phone = normalize_india_e164(escalation_number) if escalation_number.strip() else ""
    if any(tools_map[k] for k in MONEY_TOOLS) and not norm_phone:
        raise ValueError("Escalation phone number is required while Negotiate or Send Hold Link is enabled.")

    current = read_echo_config(tenant, agent)
    next_version = current["prompt_version"] + 1
    write_echo_config(
        tenant,
        agent,
        {
            "persona_prompt": persona_prompt.strip(),
            "tools": tools_map,
            "barge_in": barge_in,
            "escalation_number": norm_phone,
            "prompt_version": next_version,
        },
    )
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_user_id,
        action="echo.behavior_updated",
        target_type="tenant",
        target_id=tenant.id,
        payload={
            "agent": agent,
            "prompt_version": next_version,
            "tools": tools_map,
            "barge_in": barge_in,
            "has_escalation_number": bool(norm_phone),
        },
    )
    return get_behavior(tenant, agent)


# ── Call Logs & Transcript Inspector ──────────────────────────────────────────────────────────────────────────────────

def _echo_meta(call: Call) -> dict[str, Any]:
    insights = call.ai_insights if isinstance(call.ai_insights, dict) else {}
    return insights.get("echo") if isinstance(insights.get("echo"), dict) else {}


def _derive_outcome(call: Call, meta: dict[str, Any]) -> str:
    if meta.get("outcome") in OUTCOMES:
        return meta["outcome"]
    if call.transfer_to_human:
        return "escalated"
    tool_calls = meta.get("tool_calls") or []
    names = {t.get("name") for t in tool_calls if isinstance(t, dict) and t.get("ok")}
    if "send_hold_link" in names:
        return "hold_sent"
    if "availability_quote" in names or "negotiate" in names:
        return "quoted"
    return "dropped"


def _serialize_echo_call_row(call: Call) -> dict[str, Any]:
    meta = _echo_meta(call)
    outcome = _derive_outcome(call, meta)
    tool_calls = meta.get("tool_calls") if isinstance(meta.get("tool_calls"), list) else []
    guest_name = call.guest.name if call.guest and call.guest.name else None
    summary = call.ai_summary or meta.get("summary") or ""
    if not summary and isinstance(call.transcript_json, list) and call.transcript_json:
        first_guest = next((t.get("text", "") for t in call.transcript_json if isinstance(t, dict) and t.get("speaker") == "guest"), "")
        summary = first_guest[:120]
    return {
        "id": call.id,
        "agent": meta.get("agent") or LIVE_AGENT,
        "guest_name": guest_name,
        "guest_phone_masked": mask_phone(call.from_number),
        "lead_id": call.inquiry_id,
        "started_at": call.started_at or (call.created_at.isoformat() if call.created_at else None),
        "duration_s": int(call.duration_seconds or 0),
        "outcome": outcome,
        "escalated": bool(call.transfer_to_human),
        "tool_call_count": len(tool_calls),
        "summary": summary,
    }


def list_echo_calls(
    db: Session,
    tenant: Tenant,
    *,
    agent: Optional[str] = None,
    outcome: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    has_tool: Optional[bool] = None,
    q: Optional[str] = None,
    page: int = 1,
    page_size: int = 25,
) -> dict[str, Any]:
    query = _echo_calls_query(db, tenant.id).order_by(desc(Call.created_at))
    if date_from:
        try:
            dt = datetime.fromisoformat(date_from.replace("Z", "+00:00"))
            query = query.filter(Call.created_at >= dt)
        except ValueError:
            pass
    if date_to:
        try:
            dt = datetime.fromisoformat(date_to.replace("Z", "+00:00"))
            if len(date_to) == 10:
                dt = dt + timedelta(days=1)
            query = query.filter(Call.created_at < dt)
        except ValueError:
            pass
    if q and q.strip():
        needle = f"%{q.strip()}%"
        query = query.filter(or_(Call.from_number.ilike(needle), Call.ai_summary.ilike(needle)))
    rows = query.limit(500).all()
    items = []
    for c in rows:
        row = _serialize_echo_call_row(c)
        if agent and row["agent"] != agent:
            continue
        if outcome and row["outcome"] != outcome:
            continue
        if has_tool is True and row["tool_call_count"] == 0:
            continue
        if has_tool is False and row["tool_call_count"] > 0:
            continue
        items.append(row)
    total = len(items)
    page = max(1, page)
    page_size = max(1, min(100, page_size))
    start = (page - 1) * page_size
    return {"items": items[start : start + page_size], "total": total, "page": page, "page_size": page_size}


def get_echo_call_detail(db: Session, tenant: Tenant, call_id: str) -> dict[str, Any]:
    call = _echo_calls_query(db, tenant.id).filter(Call.id == call_id).first()
    if call is None:
        raise LookupError("Call not found.")
    meta = _echo_meta(call)
    raw_turns = call.transcript_json if isinstance(call.transcript_json, list) else []
    turns = [
        {
            "speaker": "echo" if t.get("speaker") in ("echo", "agent", "rep", "model") else "guest",
            "text": str(t.get("text") or ""),
            "start": round(float(t.get("start") or 0.0), 2),
            "end": round(float(t.get("end") or 0.0), 2),
        }
        for t in raw_turns
        if isinstance(t, dict) and t.get("text")
    ]
    tool_calls = [
        {
            "name": str(tc.get("name") or ""),
            "at": round(float(tc.get("at") or 0.0), 2),
            "ok": bool(tc.get("ok", True)),
            "summary": str(tc.get("summary") or "")[:240],
        }
        for tc in (meta.get("tool_calls") or [])
        if isinstance(tc, dict)
    ]
    rec_exists = bool(call.recording_s3_key)
    base = _serialize_echo_call_row(call)
    return {
        **base,
        "turns": turns,
        "tool_calls": tool_calls,
        "recording": {
            "exists": rec_exists,
            "url": f"/api/v1/echo/calls/{call.id}/recording" if rec_exists else None,
        },
        "peaks": list(meta.get("peaks") or []),
        "transfer_reason": call.transfer_reason,
    }


def write_echo_call_record(
    db: Session,
    tenant: Tenant,
    *,
    ivr_call_id: str,
    from_number: str = "",
    to_number: str = "",
    duration_seconds: int = 0,
    started_at: Optional[str] = None,
    ended_at: Optional[str] = None,
    turns: Optional[list[dict[str, Any]]] = None,
    tool_calls: Optional[list[dict[str, Any]]] = None,
    escalated: bool = False,
    transfer_reason: Optional[str] = None,
    agent: str = LIVE_AGENT,
) -> tuple[Call, bool]:
    """Idempotent upsert by ``ivr_call_id`` so repeated hangup webhooks never duplicate a row."""
    existing = db.query(Call).filter_by(ivr_call_id=ivr_call_id).first()
    if existing is not None:
        return existing, False
    turns_list = list(turns or [])
    tools_list = list(tool_calls or [])
    names = {t.get("name") for t in tools_list if isinstance(t, dict) and t.get("ok")}
    if escalated:
        outcome = "escalated"
    elif "send_hold_link" in names:
        outcome = "hold_sent"
    elif "availability_quote" in names or "negotiate" in names:
        outcome = "quoted"
    else:
        outcome = "dropped"

    call = Call(
        tenant_id=tenant.id,
        ivr_provider="echo",
        ivr_call_id=ivr_call_id,
        direction=CallDirection.INBOUND,
        from_number=(from_number or "unknown")[:20],
        to_number=(to_number or "echo")[:20],
        duration_seconds=max(0, int(duration_seconds or 0)),
        started_at=started_at,
        ended_at=ended_at,
        recording_status=RecordingStatus.PENDING,
        transcription_status="done" if turns_list else "pending",
        ai_score_status="pending",
        transcript_json=turns_list,
        ai_insights={
            "echo": {
                "agent": agent,
                "outcome": outcome,
                "tool_calls": tools_list,
                "peaks": [],
            }
        },
        transfer_to_human=bool(escalated),
        transfer_reason=(transfer_reason or None),
        voice_platform="echo",
    )
    db.add(call)
    db.flush()
    return call, True
