"""Celery tasks for HAIP Echo (queue ``default``):
1. ``echo.finalize_call_recording`` — reads spooled PCM temp file, encodes WAV, uploads to R2,
   computes waveform peaks, updates the Call row, and removes the temp file.
2. ``echo.build_twin`` — offline Voice Twin build wrapping ``scripts/build_sales_twin.py`` helpers,
   recording stage progress and sanitized Sarvam audio-quality errors on ``tenants.ai_features["echo"]``.
"""
from __future__ import annotations

import json
import logging
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from sqlalchemy.orm.attributes import flag_modified

from app.core.database import SessionLocal
from app.models.call import Call, RecordingStatus
from app.models.tenant import Tenant
from app.services import echo_service, media_storage
from app.workers.celery_app import celery_app

log = logging.getLogger(__name__)
SARVAM_MAX_BATCH_FILES = 20


def transcribe_in_batches(bst_module, api_key: str, wav_paths: list[Path], *, batch_size: int = SARVAM_MAX_BATCH_FILES) -> dict:
    """Chunk WAV paths so every Sarvam batch STT request stays within the 20-file API limit."""
    limit = max(1, min(SARVAM_MAX_BATCH_FILES, int(batch_size)))
    merged: dict = {}
    for i in range(0, len(wav_paths), limit):
        chunk = wav_paths[i : i + limit]
        merged.update(bst_module.transcribe_sarvam_batch(api_key, chunk, keyterms=[]))
    return merged


def _update_job(db, tenant: Tenant, job: dict, status: str, *, error: Optional[str] = None) -> dict:
    updated = {
        **job,
        "status": status,
        "stage": status,
        "error": error,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    echo_service.set_build_job(tenant, updated)
    db.commit()
    return updated


@celery_app.task(name="echo.finalize_call_recording", bind=True, max_retries=2)
def finalize_call_recording(self, call_id: str, tenant_id: str, spool_path: str) -> dict:
    """Convert spooled 16 kHz mono PCM s16le temp file to WAV, compute peaks, upload to R2."""
    db = SessionLocal()
    try:
        call = db.query(Call).filter_by(id=call_id, tenant_id=tenant_id).first()
        if call is None:
            return {"status": "missing_call"}
        if call.recording_status == RecordingStatus.AVAILABLE:      # a redelivered task must not undo a finished upload
            if spool_path:
                Path(spool_path).unlink(missing_ok=True)
            return {"status": "already_done"}
        p = Path(spool_path) if spool_path else None
        if not p or not p.is_file() or p.stat().st_size == 0:
            # Say so on the call instead of leaving it "pending" forever (the file must sit on the volume api and worker share).
            call.recording_status = RecordingStatus.PERMANENTLY_MISSING
            call.recording_error = "Call audio file was not found by the worker"
            db.commit()
            log.warning("echo_recording_audio_missing call=%s path=%s", call_id, spool_path)
            return {"status": "no_audio"}
        pcm_bytes = p.read_bytes()
        peaks = echo_service.compute_peaks_from_pcm16(pcm_bytes)
        wav_bytes = echo_service.pcm16_to_wav_bytes(pcm_bytes, sample_rate=16000)
        s3_key = f"{tenant_id}/calls/echo/{call_id}/recording.wav"
        media_storage.upload_call_recording(s3_key, wav_bytes, "audio/wav")

        call.recording_s3_key = s3_key
        call.recording_fetched = True
        call.recording_status = RecordingStatus.AVAILABLE
        insights = dict(call.ai_insights or {})
        echo_meta = dict(insights.get("echo") or {})
        echo_meta["peaks"] = peaks
        insights["echo"] = echo_meta
        call.ai_insights = insights
        flag_modified(call, "ai_insights")
        db.commit()
        p.unlink(missing_ok=True)                    # the spool is a temporary copy; R2 now holds the recording
        return {"status": "ok", "s3_key": s3_key, "peaks": len(peaks), "bytes": len(wav_bytes)}
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        log.warning("echo_recording_finalize_failed call=%s err=%s", call_id, str(exc)[:200])
        if self.request.retries >= self.max_retries:                # out of retries: say so instead of staying "pending"
            call = db.query(Call).filter_by(id=call_id, tenant_id=tenant_id).first()
            if call is not None:
                call.recording_status = RecordingStatus.PERMANENTLY_MISSING
                call.recording_error = f"Upload failed: {str(exc)[:150]}"
                db.commit()
            raise
        raise self.retry(exc=exc, countdown=30)
    finally:
        db.close()          # the spool file stays until the upload succeeds, so a retry still finds the audio


@celery_app.task(name="echo.build_twin", bind=True)
def build_twin(self, tenant_id: str, job_id: str) -> dict:
    """Offline twin build: download tenant sources -> normalize -> Sarvam STT -> Gemini DNA -> WAV -> clone."""
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(id=tenant_id).first()
        if tenant is None:
            return {"status": "missing_tenant"}
        cfg = echo_service.read_echo_config(tenant, echo_service.LIVE_AGENT)
        job = cfg.get("build_job") or {"job_id": job_id}
        sources = cfg.get("sources") or []
        if not sources:
            _update_job(db, tenant, job, "failed", error="No source recordings available for this build.")
            return {"status": "failed"}

        from app.core.config import settings
        import sys

        scripts_dir = str(Path(__file__).resolve().parents[3] / "scripts")
        if scripts_dir not in sys.path:
            sys.path.insert(0, scripts_dir)
        import build_sales_twin as bst  # noqa: E402

        sarvam_key = (settings.SARVAM_API_KEY or os.environ.get("SARVAM_API_KEY", "")).strip()
        gemini_key = (settings.GEMINI_API_KEY or os.environ.get("GEMINI_API_KEY", "")).strip()
        if not sarvam_key or not gemini_key:
            _update_job(db, tenant, job, "failed", error="Voice build API keys are not configured on the server.")
            return {"status": "failed"}

        out_dir = echo_service.tenant_twin_dir(tenant.slug)
        if out_dir is None:
            _update_job(db, tenant, job, "failed", error="SALES_TWIN_DIR is not configured on the server.")
            return {"status": "failed"}
        out_dir.mkdir(parents=True, exist_ok=True)
        ffmpeg_bin = bst.find_ffmpeg()

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            raw_dir = tmp / "raw"
            norm_dir = tmp / "norm"
            raw_dir.mkdir()
            norm_dir.mkdir()

            normalized: list[tuple[Path, Path]] = []
            for idx, src in enumerate(sources):
                key = echo_service.validate_tenant_r2_key(tenant.id, src["r2_key"])
                data = media_storage.download_media(key)
                ext = Path(src.get("filename") or key).suffix or ".mp3"
                local = raw_dir / f"{idx:02d}{ext}"
                local.write_bytes(data)
                wav_dst = norm_dir / f"{idx:02d}.wav"
                bst.normalize_audio(ffmpeg_bin, local, wav_dst)
                normalized.append((local, wav_dst))

            job = _update_job(db, tenant, job, "transcribing")
            raw_outputs = transcribe_in_batches(bst, sarvam_key, [d for _, d in normalized])

            redacted_calls = []
            per_call_wavs = []
            for src, dst in normalized:
                payload = raw_outputs.get(dst.stem) or next(
                    (raw_outputs[k] for k in raw_outputs if dst.stem in k or k in dst.stem), None
                )
                if payload is None:
                    continue
                turns = bst.parse_diarized_entries(payload)
                rep_spk = bst.pick_rep_speaker(turns, "inbound", None)
                redacted = bst.redact_turns(turns)
                for t in redacted:
                    t["role"] = "rep" if t["speaker_id"] == rep_spk else "guest"
                redacted_calls.append({"file": src.name, "rep_speaker": rep_spk, "turns": redacted})
                per_call_wavs.append((dst, rep_spk, turns))
            if not redacted_calls:
                raise RuntimeError("No clean speech transcripts could be extracted from the uploaded recordings.")

            job = _update_job(db, tenant, job, "extracting")
            rep_name = str(job.get("rep_name") or tenant.brand_name or tenant.name)
            language = str(job.get("language") or "hi-IN")
            dna = bst.extract_style_dna(gemini_key, bst.DEFAULT_GEMINI_MODEL, rep_name, redacted_calls)
            dna["rep_name"] = rep_name
            dna["language"] = language
            (out_dir / "style_dna.json").write_text(json.dumps(dna, indent=2, ensure_ascii=False), encoding="utf-8")

            segments = bst.select_solo_rep_segments(per_call_wavs)
            ref_wav = out_dir / "voice_reference_10_15s.wav"
            bst.render_denoised_reference_wav(ffmpeg_bin, segments, ref_wav)

            job = _update_job(db, tenant, job, "cloning")
            sarvam_voice = bst.register_sarvam_voice(sarvam_key, ref_wav, rep_name, language)
            sarvam_voice["rep_name"] = rep_name
            sarvam_voice["created_at"] = datetime.now(timezone.utc).isoformat()
            (out_dir / "sarvam_voice.json").write_text(
                json.dumps(sarvam_voice, indent=2, ensure_ascii=False), encoding="utf-8"
            )

            _update_job(db, tenant, job, "ready")
            return {"status": "ready", "job_id": job_id}
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        err = echo_service.format_sarvam_error(exc)
        log.warning("echo_build_twin_failed tenant=%s job=%s err=%s", tenant_id, job_id, err)
        try:
            tenant = db.query(Tenant).filter_by(id=tenant_id).first()
            if tenant is not None:
                job = echo_service.read_echo_config(tenant, echo_service.LIVE_AGENT).get("build_job") or {"job_id": job_id}
                _update_job(db, tenant, job, "failed", error=err)
        except Exception:  # noqa: BLE001
            db.rollback()
        return {"status": "failed", "error": err}
    finally:
        db.close()
