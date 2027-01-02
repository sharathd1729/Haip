"""Phase 1 tests for Self-Service Itinerary & Structured Quotation Builder.

Covers:
  * Deterministic pricing math invariants (flat vs. festive day overrides, pooled vs. per-day KM,
    extra guests, per_trip & per_day kits, 2nd driver, parking, GST %, advance %, footnotes)
  * Free route distance engine (offline South India lookup + Haversine x 1.28 fallback)
  * Ratha Retreat seed idempotency (theme, 2 caravans, exact rate card, 8 curated circuits)
  * AI prompt-to-edit strict JSON patch validation + deterministic pricing recompute
  * Tenant isolation & RBAC (403 on wrong role for PUT /config; 404 cross-tenant)
  * Public lead capture (origin='website_itinerary', structured auto_tags, share_token lookup)
  * Async Celery prompt-edit job polling (202 + job_id, cross-tenant job 404)
"""
from __future__ import annotations

import uuid
from unittest.mock import patch

import pytest

from app.core.database import set_tenant_context
from app.core.security import create_access_token, get_password_hash
from app.models.inquiry import Inquiry
from app.models.itinerary_builder import ItineraryQuote, ItineraryTemplate
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.schemas.itinerary_builder import PromptEditPatch
from app.services import itinerary_builder_service as svc
from app.services import itinerary_pricing as pricing
from app.services import route_distance_service as route_svc
from app.workers.tasks import itinerary_ai as ai_tasks
from scripts.seed_ratha_itinerary import load_ratha_seed, seed_tenant


def _make_tenant(db, slug_prefix: str = "itin") -> Tenant:
    slug = f"{slug_prefix}-{uuid.uuid4().hex[:6]}"
    t = Tenant(
        id=str(uuid.uuid4()),
        name=f"Tenant {slug}",
        slug=slug,
        plan="growth",
        brand_name=f"Brand {slug}",
    )
    db.add(t)
    db.flush()
    return t


def _make_user(db, tenant: Tenant, role: UserRole) -> tuple[User, dict[str, str]]:
    u = User(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        name=f"{role.value.title()} User",
        email=f"{role.value}-{uuid.uuid4().hex[:6]}@test.local",
        hashed_password=get_password_hash("StrongPass!123"),
        role=role,
        is_active=True,
    )
    db.add(u)
    db.flush()
    token = create_access_token({"sub": u.id, "tenant_id": tenant.id, "role": role.value})
    return u, {"Authorization": f"Bearer {token}"}


# ── 1. Deterministic pricing invariants ───────────────────────────────────────

def test_pricing_pooled_vs_per_day_km_and_festive_override():
    rules = {
        "currency": "INR",
        "base_daily_rate": 25000,
        "included_km_per_day": 250,
        "extra_km_rate": 100,
        "base_guests": 4,
        "extra_guest_rate_per_day": 2500,
        "second_driver_rate_per_day": 5000,
        "gst_percent": 18,
        "advance_percent": 50,
        "km_mode": "pooled",
        "kits": [
            {"key": "entertainment", "name": "Entertainment Kit", "price": 5000, "billing": "per_trip"},
            {"key": "catering", "name": "Daily Snack Box", "price": 2000, "billing": "per_day"},
        ],
    }
    days = [
        {"day_number": 1, "title": "D1", "km": 400, "rate_override": 60000, "parking_cost": 2500},
        {"day_number": 2, "title": "D2", "km": 50, "rate_override": None, "parking_cost": 0},
    ]

    pooled = pricing.compute_quote(
        pricing_rules=rules,
        duration_days=2,
        guest_count=6,
        days=days,
        selected_kits=["entertainment", "catering"],
        pricing_overrides={"km_mode": "pooled", "include_second_driver": True, "include_parking_estimate": True},
        custom_notes={"jlr_applicable": True, "interstate_permit": True, "show_negotiable": True},
    )
    # Base: 60000 + 25000 = 85000
    assert pooled["base_total"] == 85000
    assert pooled["has_festive_override"] is True
    # Extra guests: 2 * 2500 * 2 = 10000
    assert pooled["extra_guest_amount"] == 10000
    # Pooled KM: total 450 <= 500 included -> 0 extra km
    assert pooled["extra_km"] == 0
    assert pooled["extra_km_amount"] == 0
    # Kits: 5000 (per_trip) + 2000*2 (per_day) = 9000
    assert pooled["kits_total"] == 9000
    # 2nd driver: 5000 * 2 = 10000
    assert pooled["second_driver_amount"] == 10000
    # Parking: 2500
    assert pooled["parking_amount"] == 2500
    # Subtotal = 85000 + 10000 + 0 + 9000 + 10000 + 2500 = 116500
    assert pooled["subtotal"] == 116500
    assert pooled["gst_amount"] == 20970  # 18% of 116500
    assert pooled["total_incl_gst"] == 137470
    assert pooled["advance_amount"] == 68735
    assert pooled["balance_amount"] == 68735
    assert {f["key"] for f in pooled["footnotes"]} == {"jlr", "interstate", "negotiable"}

    per_day = pricing.compute_quote(
        pricing_rules=rules,
        duration_days=2,
        guest_count=6,
        days=days,
        selected_kits=["entertainment", "catering"],
        pricing_overrides={"km_mode": "per_day", "include_second_driver": True, "include_parking_estimate": True},
    )
    # Per-day KM: Day 1 has 400 - 250 = 150 extra km; Day 2 has 0 -> 150 * 100 = 15000
    assert per_day["extra_km"] == 150
    assert per_day["extra_km_amount"] == 15000
    assert per_day["subtotal"] == 116500 + 15000


def test_format_inr_indian_numbering():
    assert pricing.format_inr(0) == "₹0"
    assert pricing.format_inr(999) == "₹999"
    assert pricing.format_inr(25000) == "₹25,000"
    assert pricing.format_inr(125000) == "₹1,25,000"
    assert pricing.format_inr(1234567) == "₹12,34,567"


def test_lump_sum_tax_inclusive_and_custom_addons():
    rules = {"currency": "INR", "base_daily_rate": 25000, "included_km_per_day": 250, "extra_km_rate": 100, "base_guests": 4, "extra_guest_rate_per_day": 2500, "gst_percent": 18, "advance_percent": 50}
    # Hampi example: Rs 90,000 tax-inclusive package -> GST = Rs 13,729, Advance = Rs 45,000
    hampi = pricing.compute_quote(
        pricing_rules=rules,
        duration_days=2,
        guest_count=4,
        days=[{"day_number": 1, "km": 350}, {"day_number": 2, "km": 350}],
        pricing_overrides={"pricing_mode": "lump_sum", "lump_sum_amount": 90000, "lump_sum_label": "Hampi: Heritage on the Move × 2 days", "gst_mode": "inclusive"},
    )
    assert hampi["total_incl_gst"] == 90000
    assert hampi["gst_amount"] == 13729
    assert hampi["advance_amount"] == 45000
    assert hampi["balance_amount"] == 45000

    # ECR Beach example: 6 adults + 1 child (free) + custom add-on
    ecr = pricing.compute_quote(
        pricing_rules=rules,
        duration_days=3,
        guest_count=6,
        days=[{"day_number": 1, "km": 250}, {"day_number": 2, "km": 250}, {"day_number": 3, "km": 250}],
        pricing_overrides={
            "pricing_mode": "lump_sum",
            "lump_sum_amount": 110000,
            "gst_mode": "inclusive",
            "children_count": 1,
            "pet_count": 1,
            "custom_addons": [{"key": "bbq", "name": "BBQ & Bonfire", "amount": 5000, "billing": "per_trip"}],
        },
    )
    assert ecr["total_incl_gst"] == 115000
    assert ecr["custom_addons_total"] == 5000
    assert ecr["children_count"] == 1
    assert ecr["pet_count"] == 1


# ── 2. Free routing & Haversine fallback ──────────────────────────────────────

def test_route_distance_haversine_fallback():
    res = route_svc.compute_route_distance(
        origin_name="Bengaluru",
        origin_lat=12.9716,
        origin_lng=77.5946,
        stops=[
            {"name": "Udupi"},
            {"name": "Kaup"},
        ],
        round_trip=True,
        allow_network=False,
    )
    assert res["source"] == "fallback_haversine"
    assert res["total_km"] > 700
    assert len(res["legs"]) == 3
    assert res["geometry"]["type"] == "LineString"
    assert len(res["geometry"]["coordinates"]) == 4


# ── 3. Ratha Retreat seed idempotency ─────────────────────────────────────────

def test_ratha_seed_data_and_idempotency(db):
    tenant = _make_tenant(db, "ratha-retreat")
    set_tenant_context(db, tenant.id)

    s1 = seed_tenant(db, tenant.id, apply=True)
    assert s1["config"] == "created"
    assert len(s1["templates_created"]) == 8

    # Second run updates cleanly without creating duplicates
    s2 = seed_tenant(db, tenant.id, apply=True)
    assert s2["config"] == "updated"
    assert len(s2["templates_created"]) == 0
    assert len(s2["templates_updated"]) == 8

    cfg = svc.get_full_config(db, tenant)
    assert cfg["theme"]["primary_color"] == "#111111"
    assert cfg["theme"]["accent_color"] == "#C5A059"
    assert cfg["theme"]["background_color"] == "#FAF9F6"
    assert cfg["theme"]["heading_font"] == "Cormorant Garamond"
    assert cfg["pricing_rules"]["base_daily_rate"] == 25000
    assert cfg["pricing_rules"]["included_km_per_day"] == 250
    assert cfg["pricing_rules"]["extra_km_rate"] == 100
    assert cfg["pricing_rules"]["base_guests"] == 4
    assert cfg["pricing_rules"]["extra_guest_rate_per_day"] == 2500
    assert cfg["pricing_rules"]["gst_percent"] == 18
    assert cfg["pricing_rules"]["advance_percent"] == 50
    assert len(cfg["caravans"]) == 2
    assert {c["key"] for c in cfg["caravans"]} == {"black-ratha", "white-ratha"}
    tpl_slugs = {t["slug"] for t in cfg["templates"]}
    assert tpl_slugs == {
        "udupi-coastal",
        "bheemeshwari-jlr",
        "chikkamagaluru",
        "tirupati-ap",
        "southern-wild-circuit",
        "coorg",
        "jog-falls",
        "hyderabad-festive",
    }


# ── 4. Prompt-edit patch validation & deterministic recompute ─────────────────

def test_prompt_edit_applies_patch_and_recomputes_deterministically(db):
    tenant = _make_tenant(db, "ratha-ai")
    seed_tenant(db, tenant.id, apply=True)
    draft = svc.build_initial_draft(
        db,
        tenant,
        template_slug="udupi-coastal",
        guest_count=4,
        allow_network=False,
    )
    fake_patch = PromptEditPatch(
        summary="Made Day 2 kid-friendly with Kaup sunset, added Entertainment kit, festive Day 1 ₹60,000",
        day_updates=[
            {"day_number": 1, "rate_override": 60000},
            {"day_number": 2, "description": "Kid-friendly Kaup Beach sunset stop with lighthouse visit."},
        ],
        add_kits=["entertainment"],
        show_negotiable=True,
    )
    updated = svc.apply_patch_and_recompute(draft, fake_patch, draft["config_snapshot"])
    assert "entertainment" in updated["selected_kits"]
    assert "Kaup Beach" in updated["days"][1]["description"]
    # Base = 60000 + 25000 + 25000 = 110000
    assert updated["computed_quote"]["base_total"] == 110000
    assert updated["computed_quote"]["kits_total"] == 5000
    assert updated["computed_quote"]["has_festive_override"] is True
    assert updated["computed_quote"]["gst_percent"] == 18.0
    assert any(f["key"] == "negotiable" for f in updated["computed_quote"]["footnotes"])


# ── 5. Tenant isolation, RBAC & Public Lead Capture ───────────────────────────

def test_rbac_and_cross_tenant_isolation(client, db):
    from tests.conftest import seed_capabilities

    t1 = _make_tenant(db, "t1")
    t2 = _make_tenant(db, "t2")
    seed_capabilities(db, t1.id)
    seed_capabilities(db, t2.id)
    seed_tenant(db, t1.id, apply=True)
    seed_tenant(db, t2.id, apply=True)

    _owner1, h_owner1 = _make_user(db, t1, UserRole.OWNER)
    _concierge1, h_conc1 = _make_user(db, t1, UserRole.CONCIERGE)
    _owner2, h_owner2 = _make_user(db, t2, UserRole.OWNER)

    # Concierge lacks settings.manage -> 403 on PUT /config
    seed_data = load_ratha_seed()
    config_body = {
        "origin_name": "Bengaluru",
        "origin_lat": 12.9716,
        "origin_lng": 77.5946,
        "theme": seed_data["theme"],
        "pricing_rules": seed_data["pricing_rules"],
        "inclusions": seed_data["inclusions"],
        "terms": seed_data["terms"],
        "caravans": seed_data["caravans"],
        "contact_footer": seed_data["contact_footer"],
    }
    r_forbid = client.put("/api/v1/itineraries/config", json=config_body, headers=h_conc1)
    assert r_forbid.status_code == 403

    r_ok = client.put("/api/v1/itineraries/config", json=config_body, headers=h_owner1)
    assert r_ok.status_code == 200

    # Create quote in tenant 1
    r_create = client.post(
        "/api/v1/itineraries",
        json={"template_slug": "coorg", "guest_name": "Asha Rao", "guest_count": 5},
        headers=h_owner1,
    )
    assert r_create.status_code == 201
    q_id = r_create.json()["id"]
    assert r_create.json()["computed_quote"]["extra_guests"] == 1

    # Tenant 2 MUST get 404 reading/updating/deleting tenant 1's quote
    assert client.get(f"/api/v1/itineraries/{q_id}", headers=h_owner2).status_code == 404
    assert client.patch(f"/api/v1/itineraries/{q_id}", json={"title": "Hacked"}, headers=h_owner2).status_code == 404
    assert client.delete(f"/api/v1/itineraries/{q_id}", headers=h_owner2).status_code == 404


def test_public_config_generate_submit_and_share(client, db):
    tenant = _make_tenant(db, "ratha-pub")
    seed_tenant(db, tenant.id, apply=True)

    # Public config returns seeded theme & 8 circuits
    rc = client.get(f"/api/v1/public/itinerary/{tenant.slug}/config")
    assert rc.status_code == 200
    assert rc.json()["theme"]["primary_color"] == "#111111"
    assert len(rc.json()["templates"]) == 8

    # Generate draft
    rg = client.post(
        f"/api/v1/public/itinerary/{tenant.slug}/generate",
        json={
            "template_slug": "bheemeshwari-jlr",
            "guest_count": 4,
            "caravan_key": "white-ratha",
            "selected_kits": ["wellness"],
        },
    )
    assert rg.status_code == 200
    draft = rg.json()
    assert draft["computed_quote"]["kits_total"] == 5000
    assert draft["custom_notes"]["jlr_applicable"] is True

    # Honeypot silently succeeds without persisting quote
    rh = client.post(
        f"/api/v1/public/itinerary/{tenant.slug}/submit",
        json={"guest_name": "Bot", "guest_phone": "+919999999999", "itinerary": draft, "website": "https://spam.example"},
    )
    assert rh.status_code == 201
    assert rh.json()["share_token"] is None

    # Real submit creates quote + HAIP Inquiry with origin='website_itinerary'
    rs = client.post(
        f"/api/v1/public/itinerary/{tenant.slug}/submit",
        json={
            "guest_name": "Kiran Mehta",
            "guest_phone": "+919845012345",
            "guest_email": "kiran@example.com",
            "notes": "Travelling with two kids",
            "itinerary": draft,
        },
    )
    assert rs.status_code == 201
    body = rs.json()
    assert body["share_token"]
    assert body["pdf_url"] == f"/quote/{body['share_token']}"
    assert body["inquiry_id"]

    inq = db.query(Inquiry).filter_by(id=body["inquiry_id"], tenant_id=tenant.id).first()
    assert inq is not None
    assert inq.custom_fields["origin"] == "website_itinerary"
    assert inq.custom_fields["auto_tags"]["intent_level"] == "high_intent"

    # Share token endpoint returns complete quotation snapshot
    rshare = client.get(f"/api/v1/public/itinerary/share/{body['share_token']}")
    assert rshare.status_code == 200
    assert rshare.json()["guest_name"] == "Kiran Mehta"


def test_async_prompt_edit_job_endpoint_and_isolation(client, db):
    t1 = _make_tenant(db, "ai-t1")
    t2 = _make_tenant(db, "ai-t2")
    seed_tenant(db, t1.id, apply=True)
    seed_tenant(db, t2.id, apply=True)
    _u1, h1 = _make_user(db, t1, UserRole.OWNER)
    _u2, h2 = _make_user(db, t2, UserRole.OWNER)

    q_res = client.post("/api/v1/itineraries", json={"template_slug": "coorg"}, headers=h1)
    assert q_res.status_code == 201
    qid = q_res.json()["id"]

    fake_patch = PromptEditPatch(summary="Added Adventure Kit", add_kits=["adventure"])

    with patch.object(ai_tasks.prompt_edit_task, "delay") as mock_delay, \
         patch.object(ai_tasks, "_call_prompt_edit_llm", return_value=fake_patch):
        resp = client.post(
            f"/api/v1/itineraries/{qid}/prompt-edit",
            json={"prompt": "Add the Adventure kit"},
            headers=h1,
        )
        assert resp.status_code == 202
        job_id = resp.json()["job_id"]
        assert mock_delay.called

        # Execute the task body directly using the same args
        args = mock_delay.call_args.args
        result = ai_tasks.prompt_edit_task(*args)
        assert result["status"] == "ready"
        assert "adventure" in result["itinerary"]["selected_kits"]

    # Tenant 1 can poll job
    poll1 = client.get(f"/api/v1/itineraries/{qid}/prompt-edit/{job_id}", headers=h1)
    assert poll1.status_code == 200
    assert poll1.json()["status"] == "ready"

    # Tenant 2 cannot see Tenant 1's quote or job
    assert client.get(f"/api/v1/itineraries/{qid}/prompt-edit/{job_id}", headers=h2).status_code == 404


def test_send_quote_on_whatsapp_queues_a_message_and_needs_quotes_write(client, db, monkeypatch):
    from app.models.conversation import Message
    from app.workers.tasks.send_whatsapp import send_whatsapp
    from tests.conftest import seed_capabilities

    queued = []
    monkeypatch.setattr(send_whatsapp, "delay", lambda *a, **k: queued.append(a))
    t = _make_tenant(db, "wa")
    seed_capabilities(db, t.id)
    seed_tenant(db, t.id, apply=True)
    owner, h_owner = _make_user(db, t, UserRole.OWNER)
    _h, h_house = _make_user(db, t, UserRole.READ_ONLY)
    q_id = client.post("/api/v1/itineraries", json={"template_slug": "coorg", "guest_name": "Asha Rao"},
                       headers=h_owner).json()["id"]

    url = f"/api/v1/itineraries/{q_id}/send-whatsapp"
    assert client.post(url, json={"phone": "+919845011223"}, headers=h_house).status_code == 403
    r = client.post(url, json={"phone": "+919845011223"}, headers=h_owner)
    assert r.status_code == 200, r.text
    msg = db.query(Message).filter_by(id=r.json()["message_id"], tenant_id=t.id).one()
    assert (msg.sender_kind, msg.sender_id, msg.channel.value) == ("human", owner.id, "whatsapp")
    assert queued
