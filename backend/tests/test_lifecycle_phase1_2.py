"""Phase 1 & 2 tests for End-to-End Guest & Lead Lifecycle Upgrade:
- Canonical source attribution & source_ref resolution
- Explicit AI (HAIP / Echo) vs Human (<Staff Name>) actor badges & handling mode
- Deterministic structured auto-tagging (dates, guest count, property interest, intent level)
- Event-driven stage progression respecting manual human overrides & never moving backward from Booked
"""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace

from app.models.inquiry import Inquiry, InquiryStage
from app.models.inquiry_360 import InquiryStageLog
from app.models.pipeline_stage import PipelineStage
from app.models.tenant import Tenant
from app.services import lead_attribution_summary as attr_sum
from app.services import lead_auto_tags as auto_tags
from app.services import lead_lifecycle_automation as lifecycle


def _seed_stages(db, tenant_id: str) -> dict[str, PipelineStage]:
    specs = [
        ("new", "New", 1, "valid", True, False, False),
        ("contacted", "Contacted", 2, "valid", False, False, False),
        ("quoted", "Qualified / Quoted", 3, "valid", False, False, False),
        ("follow_up", "Follow-Up", 4, "valid", False, False, False),
        ("booked", "Booked", 5, "valid", False, True, False),
        ("lost", "Lost", 6, "valid", False, False, True),
    ]
    out: dict[str, PipelineStage] = {}
    for key, label, order, cat, default_e, won, lost in specs:
        s = PipelineStage(
            tenant_id=tenant_id,
            key=key,
            label=label,
            order=order,
            category=cat,
            is_default_entry=default_e,
            is_closed_won=won,
            is_closed_lost=lost,
        )
        db.add(s)
        out[key] = s
    db.flush()
    return out


def test_resolve_origin_covers_all_canonical_codes():
    cases = [
        (SimpleNamespace(source="whatsapp", custom_fields={"utm": {"utm_campaign": "cr-ananya"}}), [], "creator_utm"),
        (SimpleNamespace(source="website", custom_fields={"google_click": {"gclid": "g1"}}), [], "google_ad"),
        (
            SimpleNamespace(source="whatsapp", custom_fields={}),
            [SimpleNamespace(source_type="ad", campaign_name="Monsoon Reel")],
            "meta_ad",
        ),
        (SimpleNamespace(source="whatsapp", custom_fields={"utm": {"utm_campaign": "c-post1"}}), [], "organic_post"),
        (SimpleNamespace(source="ig_comment", custom_fields={}), [], "ig_comment"),
        (SimpleNamespace(source="instagram", custom_fields={}), [], "ig_dm"),
        (SimpleNamespace(source="website", custom_fields={"website_ref": "WW-HOME-HERO"}), [], "website_chat"),
        (SimpleNamespace(source="call", custom_fields={}), [], "echo_call"),
        (SimpleNamespace(source="referral", custom_fields={}), [], "referral"),
        (SimpleNamespace(source="whatsapp", custom_fields={}), [], "whatsapp"),
        (SimpleNamespace(source="manual", custom_fields={}), [], "manual"),
    ]
    for inq, attrs, expected in cases:
        res = attr_sum.resolve_origin(inq, attributions=attrs)
        assert res["code"] == expected, f"Expected {expected}, got {res}"

    meta = attr_sum.resolve_origin(
        SimpleNamespace(source="whatsapp", custom_fields={}),
        attributions=[SimpleNamespace(source_type="ad", campaign_name="Weekend Offer")],
    )
    assert meta["source_ref"] == "Weekend Offer"


def test_actor_badges_and_handling_mode():
    names = {"u1": "Priya Nair"}
    assert attr_sum.stage_actor_badge("ai", names) == ("ai", "AI (HAIP / Echo)", "ai")
    assert attr_sum.stage_actor_badge("u1", names) == ("human", "Human (Priya Nair)", "human:u1")

    assert attr_sum.message_actor_badge(outbound=True, is_ai=True, sender_kind="ai_auto", sender_name=None) == (
        "ai",
        "AI (HAIP / Echo)",
    )
    assert attr_sum.message_actor_badge(outbound=True, is_ai=False, sender_kind="agent", sender_name="Priya Nair") == (
        "human",
        "Human (Priya Nair)",
    )

    assert attr_sum.call_actor_badge(SimpleNamespace(ivr_provider="vobiz", agent_id=None), names) == (
        "ai",
        "AI (HAIP / Echo)",
    )
    assert attr_sum.call_actor_badge(SimpleNamespace(ivr_provider="vobiz", agent_id="u1"), names) == (
        "human",
        "Human (Priya Nair)",
    )

    assert attr_sum.handling_mode([SimpleNamespace(channel="whatsapp", ai_mode="autonomous")]) == "ai"
    assert attr_sum.handling_mode([SimpleNamespace(channel="whatsapp", ai_mode="off")]) == "human"


def test_auto_tags_extracts_dates_guests_property_and_intent():
    inq = SimpleNamespace(check_in="2026-12-30", check_out="2027-01-01", adults=4, children=0, property_interest=[])
    msgs = [SimpleNamespace(body="Hi, what is the tariff for Pine Villa for our weekend trip?")]
    tags = auto_tags.extract_auto_tags(
        inq,
        messages=msgs,
        property_names=["Pine Villa", "River House"],
        channels=["WhatsApp", "IG DM"],
    )
    assert tags["dates"] == ["2026-12-30", "2027-01-01"]
    assert tags["guest_count"] == "4 guests"
    assert tags["property_interest"] == ["Pine Villa"]
    assert tags["channel_intent"] == ["WhatsApp", "IG DM"]
    assert tags["intent_level"] == "high_intent"


def test_lifecycle_stage_progression_respects_human_override_and_booked(db):
    from app.models.guest import Guest

    t = Tenant(name="Lifecycle Demo", slug="lifecycle-demo")
    db.add(t)
    db.flush()
    stages = _seed_stages(db, t.id)
    g = Guest(tenant_id=t.id, name="Arjun Test")
    db.add(g)
    db.flush()
    inq = Inquiry(tenant_id=t.id, guest_id=g.id, stage=InquiryStage.NEW, stage_id=stages["new"].id)
    db.add(inq)
    db.flush()

    # 1. First reply auto-advances New -> Contacted
    new_stage = lifecycle.advance_stage_if_eligible(db, inq, event="first_reply", actor="ai")
    assert new_stage is not None and new_stage.key == "contacted"

    # 2. Quote sent auto-advances Contacted -> Qualified / Quoted
    q_stage = lifecycle.advance_stage_if_eligible(db, inq, event="quote_sent", actor="ai")
    assert q_stage is not None and q_stage.key == "quoted"

    # 3. Manual human override -> automated no_response MUST NOT overwrite it
    db.add(
        InquiryStageLog(
            tenant_id=t.id,
            inquiry_id=inq.id,
            from_stage="quoted",
            to_stage="contacted",
            changed_by="staff-user-123",
            changed_at=datetime.now(UTC),
            reason="Spoke personally",
        )
    )
    inq.stage_id = stages["contacted"].id
    db.flush()
    assert lifecycle.advance_stage_if_eligible(db, inq, event="no_response", actor="ai") is None

    # 4. Confirmed booking still advances -> Booked
    won = lifecycle.advance_stage_if_eligible(db, inq, event="booking_confirmed", actor="ai")
    assert won is not None and won.key == "booked"

    # 5. Nothing ever moves backward from Booked
    assert lifecycle.advance_stage_if_eligible(db, inq, event="explicit_decline", actor="ai") is None


def test_dispatch_lifecycle_event_queues_task_and_swallows_broker_errors():
    from unittest.mock import patch

    from app.workers.tasks import lead_lifecycle

    with patch.object(lead_lifecycle.on_event, "delay") as mock_delay:
        assert lead_lifecycle.dispatch_lifecycle_event("t1", "inq1", "quote_sent") is True
        mock_delay.assert_called_once_with("t1", "inq1", "quote_sent", "ai")

    # Broker outage must NEVER raise into live reply/quote/booking paths
    with patch.object(lead_lifecycle.on_event, "delay", side_effect=RuntimeError("redis down")):
        assert lead_lifecycle.dispatch_lifecycle_event("t1", "inq1", "first_reply") is False

    # Missing ids cleanly no-op
    assert lead_lifecycle.dispatch_lifecycle_event("t1", None, "first_reply") is False


def test_on_event_task_runs_stage_progression_and_syncs_auto_tags(db):
    from unittest.mock import patch

    from app.models.guest import Guest
    from app.workers.tasks import lead_lifecycle

    t = Tenant(name="Trigger Demo", slug="trigger-demo")
    db.add(t)
    db.flush()
    stages = _seed_stages(db, t.id)
    g = Guest(tenant_id=t.id, name="Meera Trigger")
    db.add(g)
    db.flush()
    inq = Inquiry(
        tenant_id=t.id,
        guest_id=g.id,
        stage=InquiryStage.NEW,
        stage_id=stages["new"].id,
        check_in="2026-12-30",
        adults=2,
    )
    db.add(inq)
    db.commit()

    # Keep the task on the test session without closing it
    class _SessionProxy:
        def __getattr__(self, name):
            return getattr(db, name)

        def close(self):
            pass

    with patch.object(lead_lifecycle, "SessionLocal", return_value=_SessionProxy()):
        res = lead_lifecycle.on_event(t.id, inq.id, "quote_sent", "ai")
    assert res["ok"] is True
    assert res["moved_to"] == "quoted"
    assert res["intent_level"] == "high_intent"
    db.refresh(inq)
    assert inq.custom_fields["auto_tags"]["guest_count"] == "2 guests"
