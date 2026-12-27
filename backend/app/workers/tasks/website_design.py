"""Async Celery task and job state helpers for Website Builder v2 AI Style Generator.

Moves URL fetching (SSRF-protected) and LLM calls strictly off synchronous FastAPI request workers.
Job state is stored in Redis keyed by (tenant_id, job_id) with a 15-minute TTL (process-local fallback
when Redis is unavailable, e.g. unit tests).
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from typing import Any

from celery import shared_task

from app.core.url_safety import UnsafeURLError
from app.services import website_design_ai as design_ai

log = logging.getLogger(__name__)

JOB_TTL_SECONDS = 900
_KEY = "website_design:job:{tenant_id}:{job_id}"
_MEM_JOBS: dict[str, tuple[float, dict[str, Any]]] = {}


def _redis():
    try:
        from app.core import cache

        return cache._client()
    except Exception:  # noqa: BLE001 -- fallback to local dict when Redis unavailable
        return None


def _key(tenant_id: str, job_id: str) -> str:
    return _KEY.format(tenant_id=tenant_id, job_id=job_id)


def _prune_mem() -> None:
    now = time.time()
    expired = [k for k, (exp, _) in _MEM_JOBS.items() if exp <= now]
    for k in expired:
        _MEM_JOBS.pop(k, None)


def save_job(tenant_id: str, job_id: str, payload: dict[str, Any]) -> None:
    key = _key(tenant_id, job_id)
    client = _redis()
    if client is not None:
        try:
            client.setex(key, JOB_TTL_SECONDS, json.dumps(payload))
            return
        except Exception as exc:  # noqa: BLE001
            log.warning("website_design_job_redis_write_failed: %s", exc)
    _prune_mem()
    _MEM_JOBS[key] = (time.time() + JOB_TTL_SECONDS, payload)


def get_job(tenant_id: str, job_id: str) -> dict[str, Any] | None:
    key = _key(tenant_id, job_id)
    client = _redis()
    if client is not None:
        try:
            raw = client.get(key)
            if raw:
                return json.loads(raw)
        except Exception as exc:  # noqa: BLE001
            log.warning("website_design_job_redis_read_failed: %s", exc)
    _prune_mem()
    entry = _MEM_JOBS.get(key)
    return entry[1] if entry else None


def new_job(tenant_id: str, mode: str) -> str:
    job_id = uuid.uuid4().hex
    save_job(tenant_id, job_id, {"job_id": job_id, "status": "pending", "mode": mode})
    return job_id


@shared_task(name="website_design.generate_styles")
def generate_styles_task(
    job_id: str,
    tenant_id: str,
    mode: str,
    prompt: str | None = None,
    url: str | None = None,
    brand_kit: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run AI style generation asynchronously and persist result keyed by (tenant_id, job_id)."""
    try:
        result = design_ai.generate_styles(
            mode=mode,  # type: ignore[arg-type]
            prompt=prompt,
            url=url,
            brand_kit=brand_kit,
            tenant_id=tenant_id,
        )
        payload = {"job_id": job_id, "status": "ready", "mode": mode, "result": result}
        save_job(tenant_id, job_id, payload)
        return payload
    except UnsafeURLError as exc:
        payload = {"job_id": job_id, "status": "failed", "mode": mode, "error": str(exc), "code": "unsafe_url"}
        save_job(tenant_id, job_id, payload)
        return payload
    except Exception as exc:  # noqa: BLE001 -- surface clean failure state to polling UI
        log.warning("website_design_generate_failed tenant=%s job=%s: %s", tenant_id, job_id, exc)
        payload = {
            "job_id": job_id,
            "status": "failed",
            "mode": mode,
            "error": "Could not generate style directions. Try again.",
            "code": "generation_failed",
        }
        save_job(tenant_id, job_id, payload)
        return payload
