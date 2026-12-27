"""Deterministic AEO / GEO Readiness Checklist and KB-grounded GBP Post / Q&A draft suggestions.

Zero LLM calls, zero PII, zero banned clichés. Every check reads actual database state (live site version,
integrations, PageSpeed runs, approved KB FAQ entries) so owners see exactly what helps AI answer engines
and Google Local cite their property accurately.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy.orm import Session

from app.models.google_surfaces import PageSpeedRun
from app.models.knowledge import KnowledgeEntry
from app.models.property import Property
from app.models.tenant import Tenant
from app.services import marketing_channel_connections as conns
from app.services import search_console_connection as gsc_conn
from app.services.website_service import get_site

FAQ_TARGET = 5


def _approved_faqs(db: Session, tenant_id: str, limit: int = 20) -> list[KnowledgeEntry]:
    return (
        db.query(KnowledgeEntry)
        .filter(
            KnowledgeEntry.tenant_id == tenant_id,
            KnowledgeEntry.is_active.is_(True),
            KnowledgeEntry.review_status == "approved",
            KnowledgeEntry.stale_since.is_(None),
        )
        .order_by(KnowledgeEntry.updated_at.desc())
        .limit(limit)
        .all()
    )


def readiness(db: Session, tenant: Tenant, today: date | None = None) -> dict:
    """Deterministic AEO/GEO readiness report returning {score, passed, total, checks}."""
    tid = tenant.id
    site = get_site(db, tid)
    site_live = bool(site and site.status == "live" and site.live_version_id)

    gbp_st = conns.status(db, tid).get("google", {})
    gbp_connected = bool(gbp_st.get("connected"))

    gsc_st = gsc_conn.status(db, tid)
    gsc_connected = bool(gsc_st.get("connected") and gsc_st.get("property"))
    sitemap_ok = bool(gsc_st.get("sitemap_submitted_at") or gsc_st.get("sitemap_url"))

    has_pagespeed = (
        db.query(PageSpeedRun.id).filter(PageSpeedRun.tenant_id == tid, PageSpeedRun.error.is_(None)).first()
        is not None
    )

    faqs = _approved_faqs(db, tid, limit=50)
    faq_count = len(faqs)

    checks = [
        {
            "key": "llms_txt",
            "label": "Dynamic /llms.txt active",
            "ok": site_live,
            "detail": "Served live at /llms.txt from verified properties, rates, reviews, and approved FAQs."
            if site_live
            else "Publish your website so AI answer engines can read /llms.txt.",
            "action_href": "/dashboard/marketing/website",
        },
        {
            "key": "jsonld_schema",
            "label": "Structured JSON-LD schema",
            "ok": site_live,
            "detail": "Emits LodgingBusiness / VacationRental, AggregateRating, FAQPage, and BreadcrumbList."
            if site_live
            else "Publish your website to activate structured schema markup.",
            "action_href": "/dashboard/marketing/website",
        },
        {
            "key": "gbp_connected",
            "label": "Google Business Profile connected",
            "ok": gbp_connected,
            "detail": "Syncing Maps & Search visibility, calls, and direction requests."
            if gbp_connected
            else "Connect GBP in Library > Channels so local visibility and actions sync.",
            "action_href": "/dashboard/marketing/website/google",
        },
        {
            "key": "gsc_sitemap",
            "label": "Search Console & sitemap",
            "ok": gsc_connected and sitemap_ok,
            "detail": "Property verified and sitemap submitted to Google."
            if (gsc_connected and sitemap_ok)
            else (
                "Choose your property and submit the sitemap."
                if gsc_connected
                else "Connect Google Search Console to track organic queries."
            ),
            "action_href": "/dashboard/marketing/website/google",
        },
        {
            "key": "pagespeed",
            "label": "PageSpeed Insights measured",
            "ok": has_pagespeed,
            "detail": "Core Web Vitals measured for mobile and desktop."
            if has_pagespeed
            else "Add PAGESPEED_API_KEY and run a Google refresh to record real-visitor speed.",
            "action_href": "/dashboard/marketing/website/google",
        },
        {
            "key": "faq_coverage",
            "label": f"Approved FAQ coverage ({faq_count}/{FAQ_TARGET})",
            "ok": faq_count >= FAQ_TARGET,
            "detail": f"{faq_count} approved knowledge entries power FAQPage schema and /llms.txt."
            if faq_count >= FAQ_TARGET
            else f"Approve at least {FAQ_TARGET} guest-facing FAQs in Knowledge Base for stronger AEO answers.",
            "action_href": "/dashboard/knowledge",
        },
    ]
    passed = sum(1 for c in checks if c["ok"])
    total = len(checks)
    score = round((passed / total) * 100) if total else 0
    return {"score": score, "passed": passed, "total": total, "checks": checks}


def weekly_gbp_drafts(db: Session, tenant: Tenant, *, limit: int = 3) -> list[dict]:
    """Deterministic, KB-grounded GBP Post & Q&A draft suggestions (zero hallucinations, zero PII)."""
    tid = tenant.id
    props = (
        db.query(Property)
        .filter(Property.tenant_id == tid, Property.is_active.is_(True))
        .order_by(Property.name.asc())
        .limit(5)
        .all()
    )
    faqs = _approved_faqs(db, tid, limit=6)
    drafts: list[dict] = []

    if props:
        p = props[0]
        location = getattr(p, "location", None) or getattr(p, "city", None) or ""
        loc_bit = f" in {location}" if location else ""
        drafts.append(
            {
                "id": f"gbp-post-{p.id}",
                "kind": "post",
                "title": f"Weekly update: {p.name}",
                "body": f"Direct stays open at {p.name}{loc_bit}. Message us on WhatsApp or visit our site to check current dates and what is included.",
                "source": "Active property record",
            }
        )

    for entry in faqs:
        if len(drafts) >= limit:
            break
        q_text = (getattr(entry, "question", None) or getattr(entry, "title", None) or "").strip()
        a_text = (getattr(entry, "answer", None) or getattr(entry, "content", None) or "").strip()
        if not q_text or not a_text:
            continue
        drafts.append(
            {
                "id": f"gbp-qa-{entry.id}",
                "kind": "qa",
                "title": q_text[:120],
                "body": a_text[:320],
                "source": "Approved Knowledge Base entry",
            }
        )

    return drafts[:limit]
