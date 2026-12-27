"""On-demand ISR tag revalidation for the `sites` Next.js renderer (Phase 4).

Supports granular cache tags:
  * site:{domain}         — publish / unpublish / domain change
  * tenant:{id}:media     — guest photo consent revocation / media upload
  * tenant:{id}:rates     — rate plan / KB updates
  * tenant:{id}:reviews   — Google/Airbnb/Direct review sync

Calls POST {SITES_RENDERER_URL}/api/revalidate with header `X-Revalidate-Secret: {SITES_REVALIDATE_SECRET}`.
Failures never block the caller; the Celery task retries automatically.
"""

from __future__ import annotations

from collections.abc import Iterable

import httpx
import structlog

from app.core.config import settings

log = structlog.get_logger()


def build_tags(
    *,
    domains: Iterable[str] = (),
    tenant_id: str | None = None,
    scope: str | None = None,
) -> list[str]:
    tags: list[str] = []
    for d in domains:
        clean = (d or "").strip().lower().split(":")[0].rstrip(".")
        if clean:
            tags.append(f"site:{clean}")
    if tenant_id and scope in ("media", "rates", "reviews"):
        tags.append(f"tenant:{tenant_id}:{scope}")
    elif tenant_id and scope == "all":
        tags.extend(
            [
                f"tenant:{tenant_id}:media",
                f"tenant:{tenant_id}:rates",
                f"tenant:{tenant_id}:reviews",
            ]
        )
    return list(dict.fromkeys(tags))


def revalidate_site_tags(tags: list[str], *, timeout: float = 6.0) -> dict:
    """POST cache tags to the `sites` renderer `/api/revalidate` endpoint."""
    clean_tags = [t.strip() for t in tags if isinstance(t, str) and t.strip()]
    if not clean_tags:
        return {"ok": True, "revalidated": [], "skipped": "no_tags"}
    base_url = (getattr(settings, "SITES_RENDERER_URL", "") or "").rstrip("/")
    secret = getattr(settings, "SITES_REVALIDATE_SECRET", "") or ""
    if not base_url or not secret:
        log.info("sites_revalidate_skipped_unconfigured", tags=clean_tags)
        return {"ok": False, "revalidated": [], "skipped": "not_configured"}
    url = f"{base_url}/api/revalidate"
    resp = httpx.post(
        url,
        json={"tags": clean_tags},
        headers={"X-Revalidate-Secret": secret},
        timeout=timeout,
    )
    resp.raise_for_status()
    return {"ok": True, "revalidated": clean_tags, "status": resp.status_code}


def revalidate_tenant_safe(tenant_id: str, scope: str) -> None:
    """Best-effort ISR tag revalidation hook. Logs and swallows failures so DB writes never block."""
    try:
        tags = build_tags(tenant_id=tenant_id, scope=scope)
        revalidate_site_tags(tags, timeout=3.0)
    except Exception as exc:  # noqa: BLE001 -- never fail primary DB write on cache invalidation
        log.warning("sites_revalidate_hook_failed", tenant_id=tenant_id, scope=scope, error=type(exc).__name__)
