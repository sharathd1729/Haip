"""Async Celery task & job state helpers for Itinerary AI Prompt-to-Edit.

Moves all LLM calls strictly off HTTP request handlers.
Uses Redis job storage keyed by (tenant_id, job_id) with a 15-minute TTL
(process-local fallback when Redis is unavailable, e.g., unit tests).

SAFETY INVARIANT: The LLM ONLY returns a validated `PromptEditPatch` JSON object.
All rupees, taxes, extra KM, extra guests, and advance amounts are IMMEDIATELY
recomputed deterministically by `itinerary_pricing.compute_quote()`.
"""

from __future__ import annotations

import json
import logging
import re
import time
import uuid
from typing import Any

from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context
from app.models.itinerary_builder import ItineraryQuote
from app.schemas.itinerary_builder import PromptEditPatch
from app.services import itinerary_builder_service as svc

log = logging.getLogger(__name__)

JOB_TTL_SECONDS = 900
_KEY = "itinerary_ai:job:{tenant_id}:{job_id}"
_MEM_JOBS: dict[str, tuple[float, dict[str, Any]]] = {}

SYSTEM_PROMPT = """You are an expert luxury hospitality itinerary editor.
Apply the user's natural-language edit instruction to the provided itinerary JSON.
Return ONLY a strict JSON object matching this exact schema (no markdown fences, no commentary, no totals):
{
  "summary": "Short 1-line summary of changes made",
  "title": null or string,
  "subtitle": null or string,
  "route_label": null or string,
  "duration_days": null or integer,
  "guest_count": null or integer,
  "caravan_key": null or string,
  "day_updates": [
    {
      "day_number": integer,
      "title": null or string,
      "route": null or string,
      "description": null or string,
      "highlights": null or [string],
      "stay_location": null or string,
      "km": null or number,
      "drive_hours": null or number,
      "rate_override": null or integer,
      "parking_cost": null or integer,
      "meals_note": null or string
    }
  ],
  "add_days": [],
  "remove_day_numbers": [],
  "add_kits": [],
  "remove_kits": [],
  "km_mode": null or "pooled" or "per_day",
  "include_second_driver": null or boolean,
  "include_parking_estimate": null or boolean,
  "stay_type": null or "jlr" or "partner_estate" or "guest_arranged" or "custom",
  "stay_parking_note": null or string,
  "interstate_permit": null or boolean,
  "jlr_applicable": null or boolean,
  "show_negotiable": null or boolean,
  "negotiable_note": null or string
}
IMPORTANT RULES:
- NEVER calculate totals, GST, extra KM charges, or advance amounts. Only set inputs (day rate_override, km, add_kits, guest_count, flags).
- Only use kit keys from available_kits.
- Only use caravan keys from available_caravans.
- Keep unchanged fields null or omitted.
"""


def _redis():
    try:
        from app.core import cache

        return cache._client()
    except Exception:  # noqa: BLE001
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
            client.setex(key, JOB_TTL_SECONDS, json.dumps(payload, default=str))
            return
        except Exception as exc:  # noqa: BLE001
            log.warning("itinerary_ai_job_redis_write_failed: %s", exc)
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
            log.warning("itinerary_ai_job_redis_read_failed: %s", exc)
    _prune_mem()
    entry = _MEM_JOBS.get(key)
    return entry[1] if entry else None


def new_job(tenant_id: str, prompt: str, quote_id: str | None = None) -> str:
    job_id = uuid.uuid4().hex
    save_job(
        tenant_id,
        job_id,
        {
            "job_id": job_id,
            "status": "pending",
            "prompt": prompt,
            "quote_id": quote_id,
        },
    )
    return job_id


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("LLM did not return a JSON object")
    return json.loads(text[start : end + 1])


def _call_prompt_edit_llm(
    tenant_id: str,
    prompt: str,
    itinerary: dict[str, Any],
    config_snapshot: dict[str, Any],
) -> PromptEditPatch:
    """Invoke routed LLM adapter via HAIP's `get_llm('itinerary_prompt_edit')` and validate strictly."""
    from app.adapters.llm import get_llm

    pricing_rules = (config_snapshot or {}).get("pricing_rules") or {}
    caravans = (config_snapshot or {}).get("caravans") or []
    user_payload = {
        "instruction": prompt,
        "available_kits": [
            {"key": k.get("key"), "name": k.get("name"), "price": k.get("price")}
            for k in (pricing_rules.get("kits") or [])
        ],
        "available_caravans": [{"key": c.get("key"), "name": c.get("name")} for c in caravans],
        "current_itinerary": {
            "title": itinerary.get("title"),
            "subtitle": itinerary.get("subtitle"),
            "route_label": itinerary.get("route_label"),
            "duration_days": itinerary.get("duration_days"),
            "guest_count": itinerary.get("guest_count"),
            "caravan_key": itinerary.get("caravan_key"),
            "selected_kits": itinerary.get("selected_kits") or [],
            "pricing_overrides": itinerary.get("pricing_overrides") or {},
            "custom_notes": {
                k: v
                for k, v in (itinerary.get("custom_notes") or {}).items()
                if k in ("stay_type", "stay_parking_note", "interstate_permit", "jlr_applicable", "show_negotiable")
            },
            "days": itinerary.get("days") or [],
        },
    }
    import asyncio

    llm = get_llm("itinerary_prompt_edit", tenant_id=tenant_id)
    response = asyncio.run(
        llm.complete(
            system_prompt=SYSTEM_PROMPT,
            user_message=json.dumps(user_payload, ensure_ascii=False),
            max_tokens=1600,
        )
    )
    text = response.get("content", "") if isinstance(response, dict) else str(response)
    parsed = _extract_json_object(text)
    return PromptEditPatch.model_validate(parsed)


@shared_task(name="itinerary_ai.prompt_edit")
def prompt_edit_task(
    job_id: str,
    tenant_id: str,
    prompt: str,
    itinerary: dict[str, Any],
    config_snapshot: dict[str, Any],
    quote_id: str | None = None,
    actor_id: str | None = None,
) -> dict[str, Any]:
    """Run AI prompt-to-edit asynchronously, validate JSON patch, and recompute pricing deterministically."""
    try:
        patch = _call_prompt_edit_llm(tenant_id, prompt, itinerary, config_snapshot)
        updated = svc.apply_patch_and_recompute(itinerary, patch, config_snapshot)

        if quote_id:
            db = SessionLocal()
            try:
                set_tenant_context(db, tenant_id)
                q = db.query(ItineraryQuote).filter_by(id=quote_id, tenant_id=tenant_id).first()
                if q is not None:
                    svc.update_quote(
                        db,
                        q,
                        {
                            "title": updated.get("title"),
                            "subtitle": updated.get("subtitle"),
                            "route_label": updated.get("route_label"),
                            "duration_days": updated.get("duration_days"),
                            "guest_count": updated.get("guest_count"),
                            "caravan_key": updated.get("caravan_key"),
                            "caravan_name": updated.get("caravan_name"),
                            "days": updated.get("days"),
                            "selected_kits": updated.get("selected_kits"),
                            "pricing_overrides": updated.get("pricing_overrides"),
                            "custom_notes": updated.get("custom_notes"),
                        },
                        actor_id=actor_id or "ai_prompt_edit",
                        edit_note=f"AI: {patch.summary}",
                    )
                    db.commit()
                    updated = svc.serialize_quote(q)
            finally:
                db.close()

        payload = {
            "job_id": job_id,
            "status": "ready",
            "prompt": prompt,
            "quote_id": quote_id,
            "summary": patch.summary,
            "patch": patch.model_dump(),
            "itinerary": updated,
        }
        save_job(tenant_id, job_id, payload)
        return payload
    except Exception as exc:  # noqa: BLE001 -- clean polling error
        log.warning("itinerary_ai_prompt_edit_failed tenant=%s job=%s err=%s", tenant_id, job_id, type(exc).__name__)
        payload = {
            "job_id": job_id,
            "status": "failed",
            "prompt": prompt,
            "quote_id": quote_id,
            "error": "Could not apply edit instruction. Please try rephrasing or edit inline.",
            "code": "prompt_edit_failed",
        }
        save_job(tenant_id, job_id, payload)
        return payload
