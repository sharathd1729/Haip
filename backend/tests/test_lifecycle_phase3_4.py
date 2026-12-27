"""Phase 3 & 4 tests for End-to-End Guest & Lead Lifecycle Upgrade:
- Phase 3 Owner Analytics integrity:
    * strict funnel math bounds (0.0 <= rate <= 100.0, None when denominator == 0)
    * zero duplicate cross-channel lead counts (deduped by guest_id)
    * AI-vs-Human attribution totals (ai_handled + human_handled == total_leads)
    * explicit not_connected (never fake zeros) when GA4/GSC/GBP/Meta Ads aren't connected
- Phase 4 Guest App & Loyalty Loop:
    * KB-grounded Q&A answers strictly from approved active non-stale entries (ignores pending/stale)
    * Post-checkout unique referral code idempotency + direct booking redemption tracking
    * Consented guest review saves into MarketingGuestReview with consent gating
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from app.models.conversation import ChannelType, Conversation
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquiryStage
from app.models.knowledge import KnowledgeEntry
from app.models.marketing import MarketingGuestReview
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.services import guest_loyalty_service as loyalty
from app.services import owner_analytics_integrity as oai


def _seed_tenant_prop(db, suffix: str):
    t = Tenant(name=f"Valley {suffix}", slug=f"valley-{suffix}")
    db.add(t)
    db.flush()
    p = Property(tenant_id=t.id, name=f"Estate {suffix}", slug=f"estate-{suffix}", is_active=True)
    db.add(p)
    db.flush()
    return t, p


def test_owner_analytics_safe_pct_bounds():
    assert oai.safe_pct(0, 0) is None
    assert oai.safe_pct(5, 0) is None
    assert oai.safe_pct(-2, 10) == 0.0
    assert oai.safe_pct(15, 10) == 100.0
    assert oai.safe_pct(3, 4) == 75.0


def test_owner_analytics_dedupes_leads_balances_ai_human_and_reports_not_connected(db):
    t, p = _seed_tenant_prop(db, "oa")
    now = datetime.now(UTC)

    # Guest 1: BOTH WhatsApp + Instagram conversations (must count as ONE lead, NOT two!)
    g1 = Guest(tenant_id=t.id, name="Asha", lead_identified_at=now - timedelta(days=2))
    g2 = Guest(tenant_id=t.id, name="Vikram", lead_identified_at=now - timedelta(days=1))
    # Non-lead DM (no lead_identified_at) must NOT be counted as a lead
    g3 = Guest(tenant_id=t.id, name="Browser", lead_identified_at=None)
    db.add_all([g1, g2, g3])
    db.flush()

    db.add_all(
        [
            Conversation(tenant_id=t.id, guest_id=g1.id, channel=ChannelType.WHATSAPP, ai_mode="autonomous"),
            Conversation(tenant_id=t.id, guest_id=g1.id, channel=ChannelType.INSTAGRAM, ai_mode="off"),
            Conversation(tenant_id=t.id, guest_id=g2.id, channel=ChannelType.WHATSAPP, ai_mode="off"),
            Inquiry(tenant_id=t.id, guest_id=g1.id, stage=InquiryStage.BOOKED),
            Inquiry(tenant_id=t.id, guest_id=g2.id, stage=InquiryStage.NEW),
            Stay(
                tenant_id=t.id,
                guest_id=g1.id,
                property_id=p.id,
                check_in=date.today() + timedelta(days=5),
                check_out=date.today() + timedelta(days=7),
                status="confirmed",
                total_amount=24000,
            ),
        ]
    )
    db.commit()

    summary = oai.build_owner_summary(db, t.id, days=30, today=date.today())
    sales = summary["sales"]
    assert sales["total_leads"] == 2  # Zero duplicate counting, non-lead excluded
    assert sales["handling"]["ai_handled"] == 1
    assert sales["handling"]["human_handled"] == 1
    assert sales["handling"]["ai_handled"] + sales["handling"]["human_handled"] == sales["total_leads"]
    assert 0.0 <= sales["lead_to_booking_pct"] <= 100.0
    assert 0.0 <= sales["lead_to_quoted_pct"] <= 100.0

    # Unconnected marketing integrations MUST say not_connected with None (never fake 0)
    for key in ("ga4", "gsc", "gbp", "meta_ads"):
        assert summary["marketing"][key]["status"] == "not_connected"
    assert summary["marketing"]["ga4"]["sessions"] is None
    assert summary["marketing"]["meta_ads"]["roas"] is None


def test_guest_app_kb_qa_uses_only_approved_entries(db):
    t, p = _seed_tenant_prop(db, "kb")
    g = Guest(tenant_id=t.id, name="Kiran")
    db.add(g)
    db.flush()
    stay = Stay(
        tenant_id=t.id,
        guest_id=g.id,
        property_id=p.id,
        check_in=date.today(),
        check_out=date.today() + timedelta(days=2),
        status="checked_in",
    )
    db.add(stay)
    db.add_all(
        [
            KnowledgeEntry(
                tenant_id=t.id,
                property_id=p.id,
                category="faq",
                question="What is the Wi-Fi password?",
                content="Connect to ValleyGuest and use welcome2026.",
                is_active=True,
                review_status="approved",
            ),
            KnowledgeEntry(
                tenant_id=t.id,
                property_id=p.id,
                category="faq",
                question="Secret door code?",
                content="DO NOT LEAK 9999",
                is_active=True,
                review_status="pending",
            ),
        ]
    )
    db.commit()

    ok = loyalty.answer_from_kb(db, stay, "Wi-Fi password please?")
    assert ok["answered"] is True
    assert "welcome2026" in ok["answer"]

    blocked = loyalty.answer_from_kb(db, stay, "Secret door code?")
    assert blocked["answered"] is False
    assert "9999" not in blocked["answer"]


def test_guest_referral_loop_and_consented_review(db):
    t, p = _seed_tenant_prop(db, "ref")
    g = Guest(tenant_id=t.id, name="Rohan Mehta")
    db.add(g)
    db.flush()
    stay = Stay(
        tenant_id=t.id,
        guest_id=g.id,
        property_id=p.id,
        check_in=date.today() - timedelta(days=3),
        check_out=date.today() - timedelta(days=1),
        status="checked_out",
    )
    db.add(stay)
    db.commit()

    # 1. Referral code generation is idempotent
    s1 = loyalty.loyalty_summary(db, stay, t)
    s2 = loyalty.loyalty_summary(db, stay, t)
    assert s1["referral_code"] == s2["referral_code"]
    assert s1["referral_code"].startswith("STAY-")
    assert s1["referral_code"] in s1["share_url"]

    # 2. Direct booking applies referral code & increments referrer credits
    applied = loyalty.apply_referral_code(db, t.id, s1["referral_code"].lower())
    assert applied is not None
    assert applied["friend_discount_pct"] == 10
    assert applied["uses_count"] == 1
    assert applied["credits_earned_inr"] == 1000

    # Cross-tenant referral lookup MUST return None
    other_t, _ = _seed_tenant_prop(db, "other")
    assert loyalty.apply_referral_code(db, other_t.id, s1["referral_code"]) is None

    # 3. Consented review writes to MarketingGuestReview with first name only + consent_at set
    rev_out = loyalty.submit_consented_review(
        db,
        stay,
        rating=5,
        comment="Spotless rooms and calm mornings.",
        consent_to_publish=True,
    )
    db.commit()
    assert rev_out["consent_to_publish"] is True
    row = db.query(MarketingGuestReview).filter_by(id=rev_out["id"]).one()
    assert row.reviewer == "Rohan"
    assert row.consent_at is not None
