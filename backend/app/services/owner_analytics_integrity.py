"""Source-of-Truth Owner Analytics & Reporting Integrity (Phase 3).

Unifies Sales, Ops, Marketing (GA4, GSC, GBP, IG, Meta Ads), and Call Analysis with:
  * Zero duplicate cross-channel lead counts (deduped by canonical guest_id).
  * Strict funnel math invariants: every rate satisfies 0.0 <= rate <= 100.0 (None when denominator == 0).
  * AI-vs-Human handling share invariant: ai_handled + human_handled == total_leads.
  * Explicit `status: "connected" | "not_connected"` and `last_synced_at` (NEVER fake zeros for unconnected sources).
"""

from __future__ import annotations

from collections import Counter
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session


def safe_pct(numerator: int, denominator: int) -> float | None:
    """Return bounded percentage in [0.0, 100.0], or None when denominator == 0."""
    if denominator <= 0:
        return None
    clamped = max(0, min(numerator, denominator))
    return round((clamped / denominator) * 100.0, 1)


def _iso(dt: Any) -> str | None:
    if dt is None:
        return None
    if hasattr(dt, "isoformat"):
        return str(dt.isoformat())
    return str(dt)


def build_owner_summary(db: Session, tenant_id: str, *, days: int = 30, today: date | None = None) -> dict[str, Any]:
    """Assemble reconciled Sales, Ops, Marketing, and Call Analysis metrics for one tenant."""
    from app.models.ad_entity import AdEntity
    from app.models.ad_metrics import AdMetric
    from app.models.call import Call
    from app.models.conversation import Conversation
    from app.models.guest import Guest
    from app.models.inquiry import Inquiry
    from app.models.ops import OpsItem
    from app.models.property import Stay
    from app.services import google_metrics
    from app.services import marketing_channel_connections as conns
    from app.services import search_console_connection as gsc_conn

    now = datetime.now(UTC)
    days = max(7, min(int(days), 90))
    ref_day = today or now.date()
    start_day = ref_day - timedelta(days=days - 1)
    start_dt = datetime(start_day.year, start_day.month, start_day.day, tzinfo=UTC)

    # ── 1. SALES (strictly deduplicated by canonical guest_id) ────────────────────────────────
    lead_guests = (
        db.query(Guest.id)
        .filter(
            Guest.tenant_id == tenant_id,
            Guest.lead_identified_at.isnot(None),
            Guest.lead_identified_at >= start_dt,
        )
        .distinct()
        .all()
    )
    lead_guest_ids = {gid for (gid,) in lead_guests}
    total_leads = len(lead_guest_ids)

    # Active conversations per guest to split AI vs Human strictly summing to total_leads
    ai_guest_ids: set[str] = set()
    if lead_guest_ids:
        conv_rows = (
            db.query(Conversation.guest_id, Conversation.ai_mode)
            .filter(
                Conversation.tenant_id == tenant_id,
                Conversation.guest_id.in_(lead_guest_ids),
            )
            .all()
        )
        for gid, ai_mode in conv_rows:
            if ai_mode and str(ai_mode).lower() != "off":
                ai_guest_ids.add(gid)
    ai_handled = len(ai_guest_ids)
    human_handled = max(0, total_leads - ai_handled)

    # Confirmed stays / bookings in window
    stays = (
        db.query(Stay)
        .filter(
            Stay.tenant_id == tenant_id,
            Stay.created_at >= start_dt,
            Stay.status != "cancelled",
        )
        .all()
    )
    total_bookings = len(stays)
    revenue_inr = round(sum(float(getattr(s, "total_amount", 0) or 0) for s in stays), 2)
    booked_lead_guests = {s.guest_id for s in stays if s.guest_id in lead_guest_ids}
    lead_to_booking_pct = safe_pct(len(booked_lead_guests), total_leads)

    # Contacted/quoted funnel intersection restricted strictly to lead_guest_ids
    inqs = (
        db.query(Inquiry.id, Inquiry.guest_id, Inquiry.stage)
        .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id.in_(lead_guest_ids))
        .all()
        if lead_guest_ids
        else []
    )
    quoted_guests = {
        gid
        for _iid, gid, st in inqs
        if str(getattr(st, "value", st) or "").lower() in ("quoted", "responding", "booked")
    } | booked_lead_guests
    lead_to_quoted_pct = safe_pct(len(quoted_guests), total_leads)

    sales = {
        "total_leads": total_leads,
        "quoted_leads": len(quoted_guests),
        "booked_leads": len(booked_lead_guests),
        "total_bookings": total_bookings,
        "revenue_inr": revenue_inr,
        "lead_to_quoted_pct": lead_to_quoted_pct,
        "lead_to_booking_pct": lead_to_booking_pct,
        "handling": {
            "ai_handled": ai_handled,
            "human_handled": human_handled,
            "total": ai_handled + human_handled,
            "ai_share_pct": safe_pct(ai_handled, total_leads),
            "human_share_pct": safe_pct(human_handled, total_leads),
        },
    }

    # ── 2. OPS (open/resolved issues, avg resolution time, SLA breaches, escalations) ─────────
    ops_rows = db.query(OpsItem).filter(OpsItem.tenant_id == tenant_id, OpsItem.created_at >= start_dt).all()
    open_issues = 0
    resolved_issues = 0
    sla_breaches = 0
    escalations = 0
    res_hours: list[float] = []
    for item in ops_rows:
        st = str(getattr(item, "status", "") or "").lower()
        is_closed = st in ("resolved", "done", "closed", "cancelled")
        if is_closed:
            resolved_issues += 1
            closed_at = (
                getattr(item, "resolved_at", None)
                or getattr(item, "completed_at", None)
                or getattr(item, "updated_at", None)
            )
            if closed_at and item.created_at:
                hrs = max(0.0, (closed_at - item.created_at).total_seconds() / 3600.0)
                res_hours.append(hrs)
        else:
            open_issues += 1
            due_at = getattr(item, "due_at", None)
            if due_at and due_at < now:
                sla_breaches += 1
        if int(getattr(item, "escalation_level", 0) or 0) > 0:
            escalations += 1
    avg_res_hrs = round(sum(res_hours) / len(res_hours), 1) if res_hours else None

    ops = {
        "total_issues": len(ops_rows),
        "open_issues": open_issues,
        "resolved_issues": resolved_issues,
        "resolution_rate_pct": safe_pct(resolved_issues, len(ops_rows)),
        "avg_resolution_hours": avg_res_hrs,
        "sla_breaches": sla_breaches,
        "escalations": escalations,
    }

    # ── 3. MARKETING (explicit connected/not_connected + last_synced_at, never fake zeros) ────
    g_sum = google_metrics.summary(db, tenant_id, ref_day, days, money=[])
    dt_map = g_sum.get("data_through") or {}
    gbp_st = conns.status(db, tenant_id).get("google", {})
    gsc_st = gsc_conn.status(db, tenant_id)
    ga4_data = g_sum.get("ga4")
    ga4_integ = conns.connection(db, tenant_id, "google_analytics")

    ad_rows = db.query(AdMetric).filter(AdMetric.tenant_id == tenant_id, AdMetric.date >= start_day).all()
    ad_entities = db.query(AdEntity).filter(AdEntity.tenant_id == tenant_id).all()
    active_ads = sum(1 for a in ad_entities if str(getattr(a, "status", "") or "").upper() == "ACTIVE")
    paused_ads = sum(1 for a in ad_entities if str(getattr(a, "status", "") or "").upper() == "PAUSED")
    meta_connected = bool(ad_rows or ad_entities)
    meta_last = max((r.date for r in ad_rows), default=None) if ad_rows else None
    meta_spend = round(sum(float(getattr(r, "spend", 0) or 0) for r in ad_rows), 2) if ad_rows else None
    meta_rev = (
        round(sum(float(getattr(r, "purchase_value", 0) or getattr(r, "revenue", 0) or 0) for r in ad_rows), 2)
        if ad_rows
        else None
    )
    meta_roas = round(meta_rev / meta_spend, 2) if meta_spend and meta_spend > 0 and meta_rev and meta_rev > 0 else None

    marketing = {
        "ga4": {
            "status": "connected" if (ga4_data or (ga4_integ and ga4_integ.credentials_kms_blob)) else "not_connected",
            "last_synced_at": dt_map.get("ga4"),
            "sessions": ga4_data["sessions"] if ga4_data else None,
            "conversions": ga4_data["conversions"] if ga4_data else None,
        },
        "gsc": {
            "status": "connected" if (gsc_st.get("connected") or dt_map.get("search_console")) else "not_connected",
            "last_synced_at": dt_map.get("search_console"),
            "impressions": g_sum.get("visibility", {}).get("search_results"),
            "clicks": g_sum.get("actions", {}).get("search_clicks"),
        },
        "gbp": {
            "status": "connected" if (gbp_st.get("connected") or dt_map.get("business_profile")) else "not_connected",
            "last_synced_at": dt_map.get("business_profile"),
            "appearances": g_sum.get("visibility", {}).get("business_profile"),
            "actions": g_sum.get("actions", {}).get("total"),
        },
        "meta_ads": {
            "status": "connected" if meta_connected else "not_connected",
            "last_synced_at": _iso(meta_last),
            "spend_inr": meta_spend,
            "revenue_inr": meta_rev,
            "roas": meta_roas,
            "active_ads": active_ads if meta_connected else None,
            "paused_ads": paused_ads if meta_connected else None,
        },
    }

    # ── 4. CALL ANALYSIS (Echo vs human volume, answered rate, booking conversions, drop-offs) ─
    calls = db.query(Call).filter(Call.tenant_id == tenant_id, Call.created_at >= start_dt).all()
    total_calls = len(calls)
    echo_calls = sum(1 for c in calls if not getattr(c, "agent_id", None))
    human_calls = total_calls - echo_calls
    answered_calls = sum(1 for c in calls if (int(getattr(c, "duration_seconds", 0) or 0) > 0))
    call_guest_ids = {c.guest_id for c in calls if c.guest_id}
    call_bookings = len({s.guest_id for s in stays if s.guest_id in call_guest_ids})
    dropoffs = Counter(
        str(getattr(c, "lost_reason", None) or getattr(c, "disposition", None) or "unanswered")
        for c in calls
        if int(getattr(c, "duration_seconds", 0) or 0) == 0 or getattr(c, "lost_reason", None)
    )

    call_analysis = {
        "total_calls": total_calls,
        "echo_calls": echo_calls,
        "human_calls": human_calls,
        "answered_calls": answered_calls,
        "answered_rate_pct": safe_pct(answered_calls, total_calls),
        "booking_conversions": call_bookings,
        "conversion_rate_pct": safe_pct(call_bookings, len(call_guest_ids)),
        "top_dropoffs": [{"reason": r, "count": n} for r, n in dropoffs.most_common(5)],
    }

    return {
        "days": days,
        "period_from": start_day.isoformat(),
        "period_to": ref_day.isoformat(),
        "generated_at": now.isoformat(),
        "sales": sales,
        "ops": ops,
        "marketing": marketing,
        "calls": call_analysis,
    }
