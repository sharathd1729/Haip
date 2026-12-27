"""Backend tests for Website Builder v2 Phase 3 (Full-Site Generator) & Phase 4 (tls-allow & ISR revalidation)."""
from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

import pytest

from app.models.knowledge import KnowledgeEntry
from app.models.marketing import MarketingGuestReview
from app.models.media_asset import MediaAsset
from app.models.property import Property
from app.models.website import Site, SiteDomain
from app.services import website_full_generator as gen
from app.services import website_revalidate as rev
from app.services import website_service as site_svc
from app.services import website_version_service as version_svc
from tests.website_fixtures import make_tenant


def _make_asset(db, tenant_id: str, idx: int, *, has_people: bool, people_ok: bool) -> MediaAsset:
    a = MediaAsset(
        tenant_id=tenant_id,
        storage_key=f"{tenant_id}/img-{idx}.jpg",
        mime_type="image/jpeg",
        bytes=1024,
        sha256=f"{idx:064d}",
        alt_text=f"Photo {idx}",
        source="upload",
        status="active",
        tags={"people": has_people},
        people_ok=people_ok,
    )
    db.add(a)
    db.flush()
    return a


def _make_property(db, tenant_id: str, name: str) -> Property:
    import re
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    p = Property(
        tenant_id=tenant_id,
        name=name,
        slug=slug,
        max_adults=4,
        max_children=0,
        amenities=["Pool", "Wi-Fi"],
        is_active=True,
    )
    db.add(p)
    db.flush()
    return p


def _make_review(db, tenant_id: str, idx: int, rating: int = 5) -> MarketingGuestReview:
    r = MarketingGuestReview(
        tenant_id=tenant_id,
        source="google",
        external_id=f"rev-{idx}",
        reviewer=f"Guest{idx}",
        rating=rating,
        comment=f"Wonderful quiet stay number {idx}.",
        reviewed_at="2026-11-12",
        consent_at=datetime.now(timezone.utc),
    )
    db.add(r)
    db.flush()
    return r


def test_unconsented_guest_photos_are_never_selected(db):
    tenant = make_tenant(db, "gen-consent")
    _make_property(db, tenant.id, "Villa One")
    cleared_1 = _make_asset(db, tenant.id, 1, has_people=False, people_ok=False)
    cleared_2 = _make_asset(db, tenant.id, 2, has_people=True, people_ok=True)
    blocked = _make_asset(db, tenant.id, 3, has_people=True, people_ok=False)

    res = gen.generate_full_site_draft(db, tenant, actor_id=None)
    ctx_ids = gen.assemble_context(db, tenant)["clearedMediaIds"]

    assert cleared_1.id in ctx_ids
    assert cleared_2.id in ctx_ids
    assert blocked.id not in ctx_ids
    # Only 2 cleared photos -> GalleryMosaic MUST be skipped (needs >= 3)
    assert "GalleryMosaic" not in res["includedBlocks"]
    assert any(s["block"] == "GalleryMosaic" for s in res["skippedBlocks"])


def test_zero_review_tenant_omits_verified_reviews_wall(db):
    tenant = make_tenant(db, "gen-norev")
    _make_property(db, tenant.id, "Villa Solo")
    res = gen.generate_full_site_draft(db, tenant, actor_id=None)
    assert "VerifiedReviewsWall" not in res["includedBlocks"]
    assert any(s["block"] == "VerifiedReviewsWall" for s in res["skippedBlocks"])


def test_single_unit_vs_multi_unit_adaptive_blueprint(db):
    t1 = make_tenant(db, "gen-single")
    _make_property(db, t1.id, "Solo Sanctuary")
    r1 = gen.generate_full_site_draft(db, t1, actor_id=None)
    assert "PropertyGrid" not in r1["includedBlocks"]
    assert any(s["block"] == "PropertyGrid" for s in r1["skippedBlocks"])

    t2 = make_tenant(db, "gen-multi")
    _make_property(db, t2.id, "Villa North")
    _make_property(db, t2.id, "Villa South")
    for i in range(3):
        _make_review(db, t2.id, i, rating=5)
        _make_asset(db, t2.id, i + 10, has_people=False, people_ok=False)
    r2 = gen.generate_full_site_draft(db, t2, actor_id=None)
    assert "PropertyGrid" in r2["includedBlocks"]
    assert "VerifiedReviewsWall" in r2["includedBlocks"]
    assert "GalleryMosaic" in r2["includedBlocks"]


def test_generator_draft_never_overwrites_active_published_site(db):
    tenant = make_tenant(db, "gen-safe-live")
    site = site_svc.create_site(db, tenant, actor_id=None)
    live_v = version_svc.new_draft(db, site, {"spec_version": 2, "engine": "puck-design", "siteConfig": {"name": "Live", "design": {}}, "puck": {"root": {"props": {}}, "content": []}}, actor_id=None)
    live_v.status = "published"
    site.status = "live"
    site.live_version_id = live_v.id
    db.flush()

    res = gen.generate_full_site_draft(db, tenant, actor_id=None)
    db.refresh(site)

    assert res["status"] == "draft"
    assert res["draftId"] != live_v.id
    assert site.status == "live"
    assert site.live_version_id == live_v.id


def test_banned_cliches_and_pii_are_scrubbed():
    raw = "A hidden gem nestled in coffee hills — an unforgettable getaway! Call +91 98450 12345 or hi@guest.com"
    cleaned = gen.scrub_cliches(gen.strip_pii(raw))
    assert "hidden gem" not in cleaned.lower()
    assert "nestled in" not in cleaned.lower()
    assert "unforgettable getaway" not in cleaned.lower()
    assert "98450" not in cleaned
    assert "hi@guest.com" not in cleaned


def test_tls_allow_returns_200_only_for_verified_domains(client, db):
    tenant = make_tenant(db, "tls-test")
    site = site_svc.create_site(db, tenant, actor_id=None)
    d_ok = SiteDomain(tenant_id=tenant.id, site_id=site.id, hostname="verified.myvilla.in", kind="custom", status="verified", verify_token="tok1")
    d_pending = SiteDomain(tenant_id=tenant.id, site_id=site.id, hostname="pending.myvilla.in", kind="custom", status="pending", verify_token="tok2")
    db.add_all([d_ok, d_pending])
    db.commit()

    assert client.get("/api/v1/website/public/tls-allow?domain=verified.myvilla.in").status_code == 200
    assert client.get("/api/v1/website/public/tls-allow?domain=pending.myvilla.in").status_code == 403
    assert client.get("/api/v1/website/public/tls-allow?domain=unknown.example.com").status_code == 403


def test_revalidate_site_tags_posts_secret_header():
    tags = rev.build_tags(domains=["www.myvilla.in"], tenant_id="t123", scope="media")
    assert tags == ["site:www.myvilla.in", "tenant:t123:media"]

    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.raise_for_status.return_value = None

    with patch.object(rev.settings, "SITES_RENDERER_URL", "http://haip_sites:3020", create=True), \
         patch.object(rev.settings, "SITES_REVALIDATE_SECRET", "super-secret-xyz", create=True), \
         patch.object(rev.httpx, "post", return_value=fake_resp) as mock_post:
        out = rev.revalidate_site_tags(tags)
        assert out["ok"] is True
        mock_post.assert_called_once()
        assert mock_post.call_args.kwargs["headers"]["X-Revalidate-Secret"] == "super-secret-xyz"
        assert mock_post.call_args.kwargs["json"] == {"tags": tags}


def test_approved_faqs_reach_the_generated_site(db):
    tenant = make_tenant(db, "gen-faq")
    _make_property(db, tenant.id, "Villa Faq")
    db.add(KnowledgeEntry(tenant_id=tenant.id, category="faq", question="Is breakfast included?",
                          content="Yes, breakfast is served from 8 am.", review_status="approved", is_active=True))
    db.flush()
    ctx = gen.assemble_context(db, tenant)
    assert ctx["faqs"] == [{"question": "Is breakfast included?", "answer": "Yes, breakfast is served from 8 am."}]
    assert gen.generate_full_site_draft(db, tenant, actor_id=None)["draftId"]


def test_a_live_studio_site_serves_its_gallery_photos_and_hides_unpublished_content(db, monkeypatch):
    from app.models.website import Site, SiteVersion
    from app.services import website_public_service as pub
    from app.services import website_spec_service as wspec
    tenant = make_tenant(db, "studio-live")
    other = make_tenant(db, "studio-other")
    for t, aid in ((tenant, "11111111-1111-4111-8111-111111111111"), (other, "22222222-2222-4222-8222-222222222222")):
        db.add(MediaAsset(id=aid, tenant_id=t.id, storage_key=f"{t.id}/a.jpg", mime_type="image/jpeg", bytes=1, sha256=aid,
                          width=1600, height=1000, status="active"))
    db.flush()
    version = db.get(SiteVersion, gen.generate_full_site_draft(db, tenant, actor_id=None)["draftId"])
    site = db.get(Site, version.site_id)
    version.doc = {**version.doc, "pages": [
        {"slug": "/", "title": "Home", "published": True, "puck": version.doc["puck"]},
        {"slug": "/soon", "title": "Secret page", "published": False, "puck": {"content": []}}],
        "blogPosts": [{"slug": "a", "title": "Draft post", "status": "draft"}, {"slug": "b", "title": "Out", "status": "published"}]}
    live = wspec.bootstrap(db, tenant, site, version)
    assert [p["slug"] for p in live["doc"]["pages"]] == ["/"] and [b["slug"] for b in live["doc"]["blogPosts"]] == ["b"]
    assert len(wspec.bootstrap(db, tenant, site, version, preview=True)["doc"]["pages"]) == 2
    monkeypatch.setattr("app.services.media_storage.get_presigned_media_url", lambda key, expires_in: f"https://cdn/{key}")
    assert live["assets"]
    for asset_id in live["assets"]:
        assert pub.media_url(db, tenant.id, version.doc, asset_id).startswith("https://cdn/")
    with pytest.raises(pub.WebsiteError):
        pub.media_url(db, tenant.id, version.doc, "22222222-2222-4222-8222-222222222222")


def test_a_guest_photo_without_consent_never_goes_on_the_website(db, monkeypatch):
    from app.services import website_public_service as pub
    from app.services import website_version_service as versions
    tenant = make_tenant(db, "studio-consent")
    asset = _make_asset(db, tenant.id, 1, has_people=True, people_ok=False)
    doc = {"hero": f"asset:{asset.id}"}
    monkeypatch.setattr("app.services.media_storage.get_presigned_media_url", lambda key, expires_in: f"https://cdn/{key}")
    assert versions.usable_assets(db, tenant.id, {asset.id}) == set() and pub.asset_urls(db, tenant.id, doc) == {}
    with pytest.raises(pub.WebsiteError):
        pub.media_url(db, tenant.id, doc, asset.id)
    asset.people_ok = True
    db.flush()
    assert versions.usable_assets(db, tenant.id, {asset.id}) == {asset.id}
    assert pub.media_url(db, tenant.id, doc, asset.id).startswith("https://cdn/")


def test_the_launch_report_answers_for_a_live_studio_site(db):
    from app.models.website import SiteVersion
    from app.services import website_launch, website_seo_fixes
    tenant = make_tenant(db, "studio-launch")
    version = db.get(SiteVersion, gen.generate_full_site_draft(db, tenant, actor_id=None)["draftId"])
    site = db.get(Site, version.site_id)
    site.live_version_id, site.status = version.id, "live"
    db.flush()
    assert "Studio" in website_launch.build(db, tenant, site)["problem"]
    assert website_seo_fixes.load(db, tenant, site) is None
