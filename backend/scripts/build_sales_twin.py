"""Offline Sales Executive Voice Twin builder.

Pipeline:
  1. ffmpeg normalize recordings -> mono 16 kHz PCM WAV
  2. Sarvam saaras:v4 diarized codemix batch STT (via official `sarvamai` SDK)
  3. PII redaction via existing `app.services.pii_redactor.redact()` BEFORE saving or calling Gemini
  4. Gemini Style DNA & objection-playbook extraction (x-goog-api-key header, matching gemini.py)
  5. 10-15s denoised solo-rep WAV extraction (zero speaker overlap)
  6. Optional `--register-sarvam`: POST https://api.sarvam.ai/voices/create (multipart/form-data)

Keys auto-loaded from `backend/.env` (`SARVAM_API_KEY`, `GEMINI_API_KEY`, matching `backend/app/core/config.py`).
Existing environment variables take precedence over `backend/.env`.

Usage:
    python scripts/build_sales_twin.py --input /path/to/calls/ --out ./sales_twin_out --rep-name "Arjun"
    python scripts/build_sales_twin.py --input /path/to/call.mp3 --direction outbound --register-sarvam
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Optional

import httpx

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".opus", ".flac", ".webm", ".aac"}
SARVAM_STT_MODEL = "saaras:v4"
SARVAM_VOICES_CREATE_URL = "https://api.sarvam.ai/voices/create"
GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_GEMINI_MODEL = "gemini-3.6-flash"
POLL_INTERVAL_SECONDS = 5
JOB_TIMEOUT_SECONDS = 900
TARGET_MIN_SECONDS = 10.0
TARGET_MAX_SECONDS = 15.0
TURN_SAFETY_MARGIN_S = 0.15


def load_backend_env(env_path: Path) -> None:
    """Load `backend/.env` into os.environ without overriding explicit shell variables."""
    if not env_path.is_file():
        return
    try:
        from dotenv import load_dotenv

        load_dotenv(env_path, override=False)
        return
    except ImportError:
        pass
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def find_ffmpeg() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    haip_ffmpeg = Path.home() / ".haip-tools" / "env" / "bin" / "ffmpeg"
    if haip_ffmpeg.is_file():
        return str(haip_ffmpeg)
    raise SystemExit("ffmpeg not found on PATH or at ~/.haip-tools/env/bin/ffmpeg.")


def collect_audio_files(target: Path) -> list[Path]:
    if target.is_file():
        if target.suffix.lower() not in AUDIO_EXTS:
            raise SystemExit(f"Unsupported audio extension: {target.suffix}")
        return [target]
    if target.is_dir():
        files = sorted(p for p in target.rglob("*") if p.is_file() and p.suffix.lower() in AUDIO_EXTS)
        if not files:
            raise SystemExit(f"No audio files found in {target}")
        return files
    raise SystemExit(f"Input path does not exist: {target}")


def normalize_audio(ffmpeg_bin: str, src: Path, dst: Path) -> None:
    """Normalize arbitrary call recording to mono 16 kHz PCM s16le WAV."""
    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(src),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-sample_fmt",
        "s16",
        "-af",
        "highpass=f=80,lowpass=f=7600,loudnorm=I=-16:TP=-1.5:LRA=11",
        str(dst),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg normalize failed for {src.name}: {res.stderr[-400:]}")


def parse_diarized_entries(payload: dict) -> list[dict]:
    """Parse Sarvam saaras:v4 (and legacy) diarized JSON entries."""
    diarized = payload.get("diarized_transcript")
    if isinstance(diarized, dict):
        entries = diarized.get("entries") or []
    elif isinstance(diarized, list):
        entries = diarized
    else:
        entries = []

    turns: list[dict] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        spk = str(entry.get("speaker_id") or entry.get("speaker") or "speaker_1")
        text = str(entry.get("transcript") or entry.get("text") or "").strip()
        start = entry.get("start_time_seconds")
        end = entry.get("end_time_seconds")
        if start is None:
            start = entry.get("start", 0.0)
        if end is None:
            end = entry.get("end", start)
        if not text:
            continue
        turns.append(
            {
                "speaker_id": spk,
                "t0": float(start or 0.0),
                "t1": float(end or 0.0),
                "text": text,
            }
        )
    return turns


def transcribe_sarvam_batch(
    api_key: str,
    wav_paths: list[Path],
    *,
    keyterms: list[str],
    num_speakers: int = 2,
) -> dict[str, dict]:
    """Run one Sarvam saaras:v4 diarized codemix batch STT job over normalized WAV files."""
    from sarvamai import SarvamAI

    client = SarvamAI(api_subscription_key=api_key)
    kwargs: dict = {
        "model": SARVAM_STT_MODEL,
        "mode": "codemix",
        "with_diarization": True,
        "with_timestamps": True,
        "language_code": "unknown",
        "num_speakers": num_speakers,
    }
    if keyterms:
        kwargs["keyterms"] = keyterms[:50]

    job = client.speech_to_text_job.create_job(**kwargs)
    job.upload_files([str(p) for p in wav_paths])
    job.start()
    job.wait_until_complete(poll_interval=POLL_INTERVAL_SECONDS, timeout=JOB_TIMEOUT_SECONDS)

    if not job.is_successful():
        results = job.get_file_results()
        failed = results.get("failed") or [{}]
        err = failed[0].get("error_message", "unknown error")
        raise RuntimeError(f"Sarvam batch job failed ({job.job_id}): {err}")

    outputs: dict[str, dict] = {}
    with tempfile.TemporaryDirectory() as out_tmp:
        job.download_outputs(out_tmp)
        for json_file in sorted(Path(out_tmp).glob("*.json")):
            payload = json.loads(json_file.read_text(encoding="utf-8"))
            # Sarvam names output `<stem>.wav.json` or `<stem>.json`
            stem = json_file.name.replace(".wav.json", "").replace(".json", "")
            outputs[stem] = payload
    return outputs


def pick_rep_speaker(turns: list[dict], direction: str, explicit_speaker: Optional[str]) -> str:
    """Identify the sales rep's speaker_id using explicit override or direction heuristic."""
    if explicit_speaker:
        return explicit_speaker
    if not turns:
        return "speaker_1"
    seen: list[str] = []
    for t in turns:
        if t["speaker_id"] not in seen:
            seen.append(t["speaker_id"])
    if len(seen) == 1:
        return seen[0]
    if direction == "outbound":
        # Outbound calls usually start with the guest saying "Hello?"
        return seen[1]
    return seen[0]


def redact_turns(turns: list[dict]) -> list[dict]:
    """Redact PII on every turn using HAIP's existing `pii_redactor.redact()`."""
    from app.services.pii_redactor import redact

    out: list[dict] = []
    for t in turns:
        out.append({**t, "text": redact(t["text"])})
    return out


def extract_style_dna(
    api_key: str,
    model: str,
    rep_name: str,
    call_transcripts: list[dict],
) -> dict:
    """Call Gemini to distill Style DNA, tone markers, Hinglish codemix phrases, and objection playbooks."""
    blocks: list[str] = []
    for call in call_transcripts:
        lines = [f"[{t['role'].upper()} {t['t0']:.1f}s] {t['text']}" for t in call["turns"]]
        blocks.append(f"=== Call: {call['file']} (rep_speaker={call['rep_speaker']}) ===\n" + "\n".join(lines))
    corpus = "\n\n".join(blocks)[:120_000]

    prompt = (
        f"You are analyzing real sales call transcripts (codemix Hinglish/English) for sales executive '{rep_name}'. "
        "Every transcript has already been PII-redacted. Do NOT invent prices, policies, or personal details.\n\n"
        "Return a strict JSON object with these exact keys:\n"
        "{\n"
        '  "persona_summary": "concise 2-3 sentence summary of selling style and energy",\n'
        '  "tone_markers": ["3-8 short adjectives or speaking traits"],\n'
        '  "opening_patterns": ["3-6 verbatim/lightly generalized opening lines"],\n'
        '  "hinglish_codemix_phrases": ["characteristic Hindi-English connector/assurance phrases"],\n'
        '  "discovery_questions": ["questions the rep asks to qualify dates, group size, occasion, budget"],\n'
        '  "objection_playbooks": [\n'
        '    {"objection": "category/summary", "rebuttal": "how the rep answers", "closing_nudge": "next step they ask for"}\n'
        "  ],\n"
        '  "forbidden_habits": ["filler/risky habits the AI twin should avoid"],\n'
        '  "ideal_call_flow": ["ordered stages observed on winning calls"],\n'
        '  "system_prompt_draft": "ready-to-use voice-agent style instruction paragraph"\n'
        "}\n\n"
        f"TRANSCRIPTS:\n{corpus}"
    )

    url = f"{GEMINI_API_BASE}/{model}:generateContent"
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
    }
    with httpx.Client(timeout=120.0) as client:
        resp = client.post(url, headers={"x-goog-api-key": api_key}, json=body)
    if resp.status_code >= 400:
        raise RuntimeError(f"Gemini API error {resp.status_code}: {resp.text[:300]}")
    data = resp.json()
    text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "{}")
    )
    return json.loads(text)


def select_solo_rep_segments(
    per_call_wavs: list[tuple[Path, str, list[dict]]],
    *,
    min_seconds: float = TARGET_MIN_SECONDS,
    max_seconds: float = TARGET_MAX_SECONDS,
) -> list[tuple[Path, float, float]]:
    """Pick clean, zero-overlap solo-rep segments totaling 10-15s (longest clean turns first)."""
    candidates: list[tuple[float, Path, float, float]] = []
    for wav_path, rep_spk, turns in per_call_wavs:
        others = [(t["t0"], t["t1"]) for t in turns if t["speaker_id"] != rep_spk]
        for t in turns:
            if t["speaker_id"] != rep_spk:
                continue
            s = t["t0"] + TURN_SAFETY_MARGIN_S
            e = t["t1"] - TURN_SAFETY_MARGIN_S
            if e - s < 2.0:
                continue
            # Reject any turn overlapping the other speaker
            if any(not (e <= os_ or s >= oe) for os_, oe in others):
                continue
            candidates.append((e - s, wav_path, s, e))

    # Prefer longest uninterrupted clean utterances for natural prosody
    candidates.sort(key=lambda item: item[0], reverse=True)
    picked: list[tuple[Path, float, float]] = []
    total = 0.0
    for dur, wav_path, s, e in candidates:
        remaining = max_seconds - total
        if remaining < 1.5:
            break
        take_end = min(e, s + remaining)
        if take_end - s < 1.5:
            continue
        picked.append((wav_path, s, take_end))
        total += take_end - s
        if total >= min_seconds and total >= 12.0:
            break
    return picked


def render_denoised_reference_wav(
    ffmpeg_bin: str,
    segments: list[tuple[Path, float, float]],
    out_wav: Path,
) -> float:
    """Slice, gently denoise, loudness-normalize, and concatenate solo-rep segments into one 24 kHz mono WAV."""
    if not segments:
        raise RuntimeError("No clean non-overlapping solo-rep segments found for voice reference WAV.")

    total_duration = 0.0
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        clips: list[Path] = []
        for idx, (src, start, end) in enumerate(segments):
            clip = tmp / f"clip_{idx:02d}.wav"
            dur = round(end - start, 3)
            cmd = [
                ffmpeg_bin,
                "-y",
                "-ss",
                f"{start:.3f}",
                "-t",
                f"{dur:.3f}",
                "-i",
                str(src),
                "-ac",
                "1",
                "-ar",
                "24000",
                "-sample_fmt",
                "s16",
                "-af",
                "highpass=f=100,lowpass=f=7600,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11",
                str(clip),
            ]
            res = subprocess.run(cmd, capture_output=True, text=True)
            if res.returncode != 0:
                raise RuntimeError(f"ffmpeg slice failed: {res.stderr[-300:]}")
            clips.append(clip)
            total_duration += dur

        concat_list = tmp / "concat.txt"
        concat_list.write_text("\n".join(f"file '{c.as_posix()}'" for c in clips), encoding="utf-8")
        cmd = [
            ffmpeg_bin,
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_list),
            "-ac",
            "1",
            "-ar",
            "24000",
            "-sample_fmt",
            "s16",
            str(out_wav),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError(f"ffmpeg concat failed: {res.stderr[-300:]}")
    return round(total_duration, 2)


def register_sarvam_voice(api_key: str, wav_path: Path, name: str, language: str) -> dict:
    """Register the denoised solo-rep WAV with Sarvam Instant Voice Cloning (`POST /voices/create`)."""
    with wav_path.open("rb") as fh:
        files = {"file": (wav_path.name, fh, "audio/wav")}
        data = {"name": name, "language": language}
        with httpx.Client(timeout=120.0) as client:
            resp = client.post(
                SARVAM_VOICES_CREATE_URL,
                headers={"api-subscription-key": api_key},
                data=data,
                files=files,
            )
    if resp.status_code >= 400:
        raise RuntimeError(f"Sarvam /voices/create failed ({resp.status_code}): {resp.text[:300]}")
    return resp.json()


def main() -> int:
    load_backend_env(BACKEND_DIR / ".env")

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True, help="Audio file or directory of call recordings")
    ap.add_argument("--out", default="./sales_twin_out", help="Output directory")
    ap.add_argument("--rep-name", default="Sales Rep", help="Display name for the twin / Sarvam voice")
    ap.add_argument("--direction", choices=("inbound", "outbound"), default="inbound", help="Default call direction heuristic")
    ap.add_argument("--rep-speaker", default=None, help="Explicit speaker_id override (e.g. speaker_1)")
    ap.add_argument("--language", default="en-IN", help="BCP-47 language for --register-sarvam")
    ap.add_argument("--keyterms", default="", help="Comma-separated names/brands for saaras:v4")
    ap.add_argument("--gemini-model", default=DEFAULT_GEMINI_MODEL, help="Gemini model for Style DNA extraction")
    ap.add_argument("--register-sarvam", action="store_true", help="Upload denoised 10-15s WAV to Sarvam /voices/create")
    ap.add_argument("--dry-run", action="store_true", help="Only normalize audio and report inputs; skip API calls")
    args = ap.parse_args()

    sarvam_key = os.environ.get("SARVAM_API_KEY", "").strip()
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not args.dry_run:
        if not sarvam_key:
            raise SystemExit("SARVAM_API_KEY not found in environment or backend/.env.")
        if not gemini_key:
            raise SystemExit("GEMINI_API_KEY not found in environment or backend/.env.")

    ffmpeg_bin = find_ffmpeg()
    src_files = collect_audio_files(Path(args.input).expanduser().resolve())
    out_dir = Path(args.out).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    keyterms = [k.strip() for k in args.keyterms.split(",") if k.strip()]

    with tempfile.TemporaryDirectory() as norm_tmp:
        norm_dir = Path(norm_tmp)
        normalized: list[tuple[Path, Path]] = []
        for idx, src in enumerate(src_files):
            dst = norm_dir / f"{idx:03d}_{src.stem}.wav"
            print(f"[1/6] Normalizing {src.name} -> {dst.name}")
            normalize_audio(ffmpeg_bin, src, dst)
            normalized.append((src, dst))

        if args.dry_run:
            print(f"Dry run complete: normalized {len(normalized)} file(s). No API calls made.")
            return 0

        print(f"[2/6] Running Sarvam {SARVAM_STT_MODEL} (codemix, diarized) on {len(normalized)} file(s)...")
        raw_outputs = transcribe_sarvam_batch(
            sarvam_key,
            [dst for _, dst in normalized],
            keyterms=keyterms,
        )

        print("[3/6] Redacting PII via app.services.pii_redactor.redact()...")
        redacted_calls: list[dict] = []
        per_call_wavs: list[tuple[Path, str, list[dict]]] = []
        for src, dst in normalized:
            payload = raw_outputs.get(dst.stem)
            if payload is None:
                # Fallback match by substring if Sarvam altered output filename
                match_key = next((k for k in raw_outputs if dst.stem in k or k in dst.stem), None)
                payload = raw_outputs.get(match_key) if match_key else None
            if payload is None:
                print(f"  WARNING: no Sarvam output matched {dst.stem}; skipping.")
                continue
            raw_turns = parse_diarized_entries(payload)
            rep_spk = pick_rep_speaker(raw_turns, args.direction, args.rep_speaker)
            redacted = redact_turns(raw_turns)
            for t in redacted:
                t["role"] = "rep" if t["speaker_id"] == rep_spk else "guest"
            redacted_calls.append(
                {
                    "file": src.name,
                    "rep_speaker": rep_spk,
                    "language_code": payload.get("language_code"),
                    "turns": redacted,
                }
            )
            per_call_wavs.append((dst, rep_spk, raw_turns))

        if not redacted_calls:
            raise SystemExit("No diarized transcripts were produced.")

        transcripts_path = out_dir / "transcripts_redacted.json"
        transcripts_path.write_text(json.dumps(redacted_calls, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"  Wrote {transcripts_path}")

        print(f"[4/6] Extracting Style DNA & objection playbooks with Gemini ({args.gemini_model})...")
        style_dna = extract_style_dna(gemini_key, args.gemini_model, args.rep_name, redacted_calls)
        style_path = out_dir / "style_dna.json"
        style_path.write_text(json.dumps(style_dna, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"  Wrote {style_path}")

        print("[5/6] Selecting & denoising 10-15s solo-rep WAV reference...")
        segments = select_solo_rep_segments(per_call_wavs)
        ref_wav = out_dir / "voice_reference_10_15s.wav"
        ref_duration = render_denoised_reference_wav(ffmpeg_bin, segments, ref_wav)
        if ref_duration < TARGET_MIN_SECONDS:
            print(f"  WARNING: only {ref_duration:.1f}s of clean solo-rep audio found (target {TARGET_MIN_SECONDS:.0f}-{TARGET_MAX_SECONDS:.0f}s).")
        else:
            print(f"  Wrote {ref_wav} ({ref_duration:.1f}s)")

        sarvam_voice: Optional[dict] = None
        if args.register_sarvam:
            print(f"[6/6] Registering voice clone '{args.rep_name}' with Sarvam /voices/create...")
            sarvam_voice = register_sarvam_voice(sarvam_key, ref_wav, args.rep_name, args.language)
            voice_path = out_dir / "sarvam_voice.json"
            voice_path.write_text(json.dumps(sarvam_voice, indent=2, ensure_ascii=False), encoding="utf-8")
            print(f"  Wrote {voice_path}")
        else:
            print("[6/6] Skipping Sarvam voice registration (pass --register-sarvam to upload).")

        manifest = {
            "rep_name": args.rep_name,
            "files_processed": len(redacted_calls),
            "sarvam_stt_model": SARVAM_STT_MODEL,
            "gemini_model": args.gemini_model,
            "reference_wav": ref_wav.name,
            "reference_duration_seconds": ref_duration,
            "sarvam_registered": bool(sarvam_voice),
            "outputs": sorted(p.name for p in out_dir.iterdir() if p.is_file()),
        }
        manifest_path = out_dir / "manifest.json"
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Done. Manifest: {manifest_path}")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
