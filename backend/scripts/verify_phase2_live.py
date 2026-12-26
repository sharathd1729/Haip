"""Read-only diagnostic for Phase 2 live checks (Google Data Manager attribution, Instagram ig_audio, Keyword Planner v19).

Safe by default: opens a READ-ONLY transaction on PostgreSQL, never writes rows, never sends conversion events, and never
prints tokens, secrets, phone numbers, or emails.

Usage (inside backend/ or API container):
    python scripts/verify_phase2_live.py                      # DB readiness report for all active tenants
    python scripts/verify_phase2_live.py --tenant ratha       # filter by slug or tenant id
    python scripts/verify_phase2_live.py --tenant ratha --probe-ig-audio --probe-keywords
"""

import argparse
import os
import sys
from datetime import UTC, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import func, text  # noqa: E402

from app.adapters.research import feeds  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.core.database import SessionLocal, engine  # noqa: E402
from app.models.inquiry import Inquiry  # noqa: E402
from app.models.integration import Integration  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.models.website import Site, WebsiteEvent  # noqa: E402
from app.services import google_ads_conversions as gads  # noqa: E402
from app.services import marketing_research_sources as mrs  # noqa: E402


def _check_google_attribution(db, tenant: Tenant) -> None:
    print(f"\n-- Google Data Manager & Website Attribution: {tenant.slug} ({tenant.id}) --")
    site = db.query(Site).filter_by(tenant_id=tenant.id).first()
    if site is None:
        print("  site: NONE")
        return
    cfg = gads.tracking_settings(site)
    present = {k: (bool(v) if k != "gads_upload_enabled" else v) for k, v in cfg.items()}
    print(f"  site.tracking flags: {present}")

    integ = gads.connection(db, tenant.id)
    if integ is None:
        print("  integration(google_data_manager): NOT CONNECTED")
    else:
        print(f"  integration(google_data_manager): status={integ.status} last_error={integ.last_error!r}")
    print(f"  upload_ready: {gads.upload_ready(site, integ)}")

    since = datetime.now(UTC) - timedelta(days=30)
    ev_rows = (
        db.query(WebsiteEvent.status, func.count(WebsiteEvent.id))
        .filter(
            WebsiteEvent.tenant_id == tenant.id,
            WebsiteEvent.event_id.like(f"{gads.PREFIX}%"),
            WebsiteEvent.created_at >= since,
        )
        .group_by(WebsiteEvent.status)
        .all()
    )
    print(f"  gads website_events (30d): {dict(ev_rows) or '{}'}")

    inqs = (
        db.query(Inquiry.custom_fields)
        .filter(Inquiry.tenant_id == tenant.id, Inquiry.created_at >= since)
        .all()
    )
    with_click = sum(1 for (cf,) in inqs if isinstance(cf, dict) and cf.get("google_click"))
    with_ref = sum(1 for (cf,) in inqs if isinstance(cf, dict) and cf.get("website_ref"))
    print(f"  inquiries (30d): total={len(inqs)} with_google_click={with_click} with_website_ref={with_ref}")


def _check_ig_audio(db, tenant: Tenant, live: bool) -> None:
    print(f"\n-- Instagram Trending Audio (GET /ig_audio): {tenant.slug} --")
    fb = mrs._fb(db, tenant.id)
    if fb is None:
        print("  SKIPPED: no active instagram_fb integration with decrypted token + ig_user_id")
        return
    if not live:
        print("  READY: instagram_fb credentials present (pass --probe-ig-audio to make a live GET)")
        return
    token, ig_user_id = fb
    try:
        rows = feeds.trending_audio(token, ig_user_id)
        sample = [{"title": r.get("title"), "duration_ms": r.get("duration_ms")} for r in rows[:3]]
        print(f"  OK: returned {len(rows)} tracks; sample={sample}")
    except Exception as exc:  # noqa: BLE001
        print(f"  FAILED: {type(exc).__name__}: {str(exc)[:240]}")


def _check_keyword_planner(live: bool, keyword: str) -> None:
    print(f"\n-- Google Ads Keyword Planner ({feeds.GOOGLE_ADS_VERSION}) --")
    keys = (
        "GOOGLE_ADS_DEVELOPER_TOKEN",
        "GOOGLE_ADS_CLIENT_ID",
        "GOOGLE_ADS_CLIENT_SECRET",
        "GOOGLE_ADS_REFRESH_TOKEN",
        "GOOGLE_ADS_CUSTOMER_ID",
    )
    missing = [k for k in keys if not getattr(settings, k, "")]
    if missing:
        print(f"  SKIPPED: missing env vars {missing}")
        return
    if not live:
        print(f"  READY: all 5 GOOGLE_ADS_* vars present (pass --probe-keywords to call {feeds.GOOGLE_ADS_VERSION})")
        return
    try:
        rows = feeds.keyword_volumes([keyword])
        print(f"  OK ({feeds.GOOGLE_ADS_VERSION}): keyword={keyword!r} results={rows[:3]}")
    except Exception as exc:  # noqa: BLE001
        print(f"  FAILED ({feeds.GOOGLE_ADS_VERSION}): {type(exc).__name__}: {str(exc)[:240]}")


def _check_integrations_summary(db, tenant: Tenant) -> None:
    rows = (
        db.query(Integration.kind, Integration.status)
        .filter(Integration.tenant_id == tenant.id)
        .order_by(Integration.kind)
        .all()
    )
    print(f"  integrations: {[(k, s) for k, s in rows]}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only Phase 2 live diagnostic")
    parser.add_argument("--tenant", help="Tenant slug or id (optional)")
    parser.add_argument("--probe-ig-audio", action="store_true", help="Call live Graph GET /ig_audio")
    parser.add_argument("--probe-keywords", action="store_true", help="Call live Google Ads Keyword Planner API")
    parser.add_argument("--keyword", default="villa in goa", help="Test keyword for --probe-keywords")
    args = parser.parse_args()

    db = SessionLocal()
    try:
        if engine.dialect.name == "postgresql":
            db.execute(text("SET TRANSACTION READ ONLY"))
            db.execute(text("SET LOCAL statement_timeout = '10s'"))

        q = db.query(Tenant)
        if args.tenant:
            q = q.filter((Tenant.slug == args.tenant) | (Tenant.id == args.tenant))
        tenants = q.order_by(Tenant.slug).all()
        if not tenants:
            print(f"No matching tenant found for {args.tenant!r}.")
            return 1

        for t in tenants:
            _check_google_attribution(db, t)
            _check_integrations_summary(db, t)
            _check_ig_audio(db, t, live=args.probe_ig_audio)

        _check_keyword_planner(live=args.probe_keywords, keyword=args.keyword)
        return 0
    finally:
        db.rollback()
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
