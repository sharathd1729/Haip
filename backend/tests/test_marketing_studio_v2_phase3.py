"""Phase 3 tests for Marketing Studio v2:
- GA4 sync graceful fallback & daily metric aggregation
- BreadcrumbList JSON-LD emitted for non-root pages
- Deterministic AEO / GEO readiness checklist & PII-free weekly GBP drafts
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.models.google_surfaces import Ga4DailyMetric
from app.models.knowledge import KnowledgeEntry
from app.models.property import Property
from app.models.tenant import Tenant
from app.services import google_metrics, website_aeo, website_seo
from app.services import google_surfaces_sync as sync


def _make_tenant(db, suffix="p3"):
    t = Tenant(name=f"Hilltop {suffix}", slug=f"hilltop-{suffix}", business_type="villa")
    db.add(t)
    db.flush()
    return t


def test_ga4_sync_graceful_fallback_when_not_connected(db):
    t = _make_tenant(db, "ga4none")
    db.commit()
    with pytest.raises(sync.Skipped) as exc:
        sync.pull_ga4(db, t.id, date.today())
    assert str(exc.value) == "not_connected"
    assert google_metrics.ga4_summary(db, t.id, date.today(), date.today()) is None


def test_ga4_summary_aggregates_channels_and_landing_pages(db):
    t = _make_tenant(db, "ga4agg")
    d = date(2026, 12, 20)
    db.add(
        Ga4DailyMetric(
            tenant_id=t.id,
            property_id="properties/123",
            day=d,
            sessions=120,
            active_users=95,
            conversions=6,
            organic_sessions=60,
            paid_sessions=40,
            direct_sessions=20,
            top_landing_pages=[
                {"path": "/", "sessions": 80, "conversions": 4},
                {"path": "/stays/oak", "sessions": 40, "conversions": 2},
            ],
        )
    )
    db.add(
        Ga4DailyMetric(
            tenant_id=t.id,
            property_id="properties/123",
            day=date(2026, 12, 21),
            sessions=80,
            active_users=70,
            conversions=4,
            organic_sessions=50,
            paid_sessions=10,
            direct_sessions=20,
            top_landing_pages=[{"path": "/", "sessions": 50, "conversions": 3}],
        )
    )
    db.commit()

    res = google_metrics.ga4_summary(db, t.id, date(2026, 12, 1), date(2026, 12, 28))
    assert res is not None
    assert res["sessions"] == 200
    assert res["active_users"] == 165
    assert res["conversions"] == 10
    assert res["channels"] == {"organic": 110, "paid": 50, "direct": 40}
    assert res["top_landing_pages"][0] == {"path": "/", "sessions": 130, "conversions": 7}


def test_breadcrumb_jsonld_emitted_for_non_root_pages():
    tenant = SimpleNamespace(name="Coorg Estate", business_type="villa")
    doc = {
        "site": {"name": "Coorg Estate", "tagline": "Coffee estate stays"},
        "pages": [
            {"slug": "/", "title": "Home", "sections": []},
            {"slug": "/about", "title": "About Us", "sections": []},
            {"slug": "/stays/mist-villa", "title": "Mist Villa", "sections": []},
        ],
    }
    ld = website_seo.jsonld(tenant, doc, {}, {}, host="coorgestate.example", grounded=False)

    # Home gets no BreadcrumbList
    assert not any(o.get("@type") == "BreadcrumbList" for o in ld["/"])

    # /about gets 2-step BreadcrumbList
    about_bc = [o for o in ld["/about"] if o.get("@type") == "BreadcrumbList"]
    assert len(about_bc) == 1
    assert [x["name"] for x in about_bc[0]["itemListElement"]] == ["Coorg Estate", "About Us"]

    # Nested /stays/mist-villa gets 3-step BreadcrumbList
    stay_bc = [o for o in ld["/stays/mist-villa"] if o.get("@type") == "BreadcrumbList"]
    assert len(stay_bc) == 1
    assert len(stay_bc[0]["itemListElement"]) == 3
    assert stay_bc[0]["itemListElement"][-1]["item"] == "https://coorgestate.example/stays/mist-villa"


def test_aeo_readiness_and_gbp_drafts_deterministic_and_pii_free(db):
    t = _make_tenant(db, "aeo")
    db.add(Property(tenant_id=t.id, name="Pine Cabin", slug="pine-cabin", is_active=True))
    for i in range(5):
        db.add(
            KnowledgeEntry(
                tenant_id=t.id,
                category="faq",
                question=f"Is check-in flexible #{i}?",
                content="Early check-in depends on previous guest departure; let us know your arrival time.",
                is_active=True,
                review_status="approved",
            )
        )
    # Pending entry must NOT count or leak into drafts
    db.add(
        KnowledgeEntry(
            tenant_id=t.id,
            category="faq",
            question="Guest private question?",
            content="Call guest@example.com or +919999999999",
            is_active=True,
            review_status="pending",
        )
    )
    db.commit()

    report = website_aeo.readiness(db, t)
    assert report["total"] == 6
    faq_check = next(c for c in report["checks"] if c["key"] == "faq_coverage")
    assert faq_check["ok"] is True

    drafts = website_aeo.weekly_gbp_drafts(db, t)
    assert len(drafts) == 3
    joined = " ".join(f"{d['title']} {d['body']}" for d in drafts)
    assert "Pine Cabin" in joined
    assert "guest@example.com" not in joined
    assert "+919999999999" not in joined
