"""Reports area (spec 3.6, Dec 2026): Sales, Bookings & revenue, Payments and Marketing tabs. Calls & team and AI Concierge live in
reports_area_team.py.

Nothing here defines a business figure of its own: every number is a shared metric (kpi_metrics, lead_metrics, impact_metrics,
calls_summary) or an existing Business Overview block, computed for the period and for the equal-length period before it.
Every metric carries the list behind it (``href``) and says what it counts (``basis``). Money is ``None`` with
``restricted: true`` for a viewer without revenue.read, never 0.
"""

from __future__ import annotations

from datetime import date, timedelta
from urllib.parse import urlencode

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.inquiry import Inquiry
from app.models.inquiry_360 import InquiryStageLog
from app.models.pipeline_stage import PipelineStage
from app.models.property import Stay
from app.services import business_overview_service as bo
from app.services import dashboard_tabs, impact_metrics, kpi_metrics, lead_metrics
from app.services.business_overview_common import Params, _linked_stay_ids, _stay_conditions, people_filters
from app.services.date_presets import today_ist

ON_THE_BOOKS_DAYS = (30, 60, 90)


# ── shared shapes ────────────────────────────────────────────────────────────────────────────────────────────


def link(path: str, **params) -> str:
    q = urlencode({k: v for k, v in params.items() if v not in (None, "")})
    return f"{path}?{q}" if q else path


def change(cur: float | None, prev: float | None, unit: str) -> dict | None:
    """Percentage points for rates, percent for everything else; None without a baseline (never -100% against nothing)."""
    if cur is None or prev is None:
        return None
    if unit == "pct":
        d = round(cur - prev, 1)
        return {"points": d, "direction": "up" if d > 0 else "down" if d < 0 else "neutral"}
    if not prev:
        return None
    pct = round((cur - prev) / prev * 100, 1)
    return {"pct": pct, "direction": "up" if pct > 0 else "down" if pct < 0 else "neutral"}


def metric(
    key: str,
    label: str,
    cur,
    prev,
    unit: str,
    href: str,
    basis: str,
    *,
    restricted: bool = False,
    lower_is_better: bool = False,
) -> dict:
    if restricted:
        return {
            "key": key,
            "label": label,
            "unit": unit,
            "restricted": True,
            "value": None,
            "previous": None,
            "change": None,
            "href": href,
            "basis": basis,
        }
    return {
        "key": key,
        "label": label,
        "unit": unit,
        "restricted": False,
        "value": cur,
        "previous": prev,
        "change": change(cur, prev, unit),
        "lower_is_better": lower_is_better,
        "href": href,
        "basis": basis,
    }


def period(p: Params) -> dict:
    return {"from": p.d_from, "to": p.d_to, "previous": {"from": p.prev_from, "to": p.prev_to}}


def _leads_href(p: Params, **extra) -> str:
    return link("/dashboard/leads", **{"from": p.d_from, "to": p.d_to, "owner": p.scope_user_id, **extra})


def _bookings_href(p: Params, **extra) -> str:
    return link("/dashboard/bookings", **extra)


# ── Sales ────────────────────────────────────────────────────────────────────────────────────────────────────


def _stage_changes(db: Session, p: Params, start, end) -> dict:
    q = db.query(InquiryStageLog.to_stage, func.count(InquiryStageLog.id)).filter(
        InquiryStageLog.tenant_id == p.tid,
        InquiryStageLog.changed_at >= kpi_metrics.as_datetime(start),
        InquiryStageLog.changed_at <= kpi_metrics.as_datetime(end),
        InquiryStageLog.from_stage.isnot(None),
    )
    if p.scope_user_id:
        q = q.join(Inquiry, Inquiry.id == InquiryStageLog.inquiry_id).filter(
            Inquiry.tenant_id == p.tid, Inquiry.assigned_to == p.scope_user_id
        )
    return {k: int(n) for k, n in q.group_by(InquiryStageLog.to_stage).all()}


def sales(db: Session, p: Params) -> dict:
    from app.services import owner_dashboard_blocks

    pf = people_filters(p)
    cur = lead_metrics.cohort(db, p.tid, p.start, p.end, **pf)
    prev = lead_metrics.cohort(db, p.tid, p.prev_start, p.prev_end, **pf)
    conv, conv_prev = lead_metrics.lead_to_booking(cur), lead_metrics.lead_to_booking(prev)
    ttb, ttb_prev = (
        lead_metrics.time_to_book(db, p.tid, p.start, p.end, **pf),
        lead_metrics.time_to_book(db, p.tid, p.prev_start, p.prev_end, **pf),
    )
    lost = impact_metrics.lost_enquiries(db, p.tid, p.start, p.end, scope_user_id=p.scope_user_id)
    lost_prev = impact_metrics.lost_enquiries(db, p.tid, p.prev_start, p.prev_end, scope_user_id=p.scope_user_id)

    catalogue = db.query(PipelineStage).filter(PipelineStage.tenant_id == p.tid).order_by(PipelineStage.order).all()
    moves, moves_prev = _stage_changes(db, p, p.start, p.end), _stage_changes(db, p, p.prev_start, p.prev_end)
    stage_changes = [
        {
            "key": s.key,
            "label": s.label,
            "count": moves.get(s.key, 0),
            "previous": moves_prev.get(s.key, 0),
            "href": _leads_href(p, stage=s.key),
        }
        for s in catalogue
        if moves.get(s.key) or moves_prev.get(s.key)
    ]
    funnel = owner_dashboard_blocks.stages(db, p)
    for row in funnel["stages"]:
        row["href"] = _leads_href(p, stage=row["key"]) if row["key"] != "no_stage" else _leads_href(p)

    sources = lead_metrics.cohort_by_first_touch(db, p.tid, p.start, p.end, **pf)
    prev_rates = {
        r["key"]: r["rate"] for r in lead_metrics.cohort_by_first_touch(db, p.tid, p.prev_start, p.prev_end, **pf)
    }
    for r in sources:
        r["previous_rate"] = prev_rates.get(r["key"])
        r["href"] = _leads_href(p, source=r["key"])

    maturing = date.fromisoformat(p.d_to) >= today_ist() - timedelta(days=30)
    lost_key = next((s.key for s in catalogue if s.is_closed_lost), None)
    return {
        "period": period(p),
        "scope": "workspace" if p.scope_user_id is None else "own",
        "metrics": [
            metric(
                "leads.identified_new",
                "New leads",
                cur["identified"],
                prev["identified"],
                "count",
                _leads_href(p),
                "People whose phone number was captured in the period",
            ),
            metric(
                "leads.qualified_new",
                "Qualified",
                cur["qualified"],
                prev["qualified"],
                "count",
                _leads_href(p, qualified=1),
                "Of the new leads, those valid by your lead rules (Settings > Lead rules)",
            ),
            metric(
                "leads.booked_cohort",
                "Booked so far",
                cur["booked"],
                prev["booked"],
                "count",
                _leads_href(p, booked=1),
                "Of the new leads, people with a live booking so far",
            ),
            metric(
                "leads.conversion_cohort",
                "Lead to booking",
                conv["rate"],
                conv_prev["rate"],
                "pct",
                _leads_href(p, booked=1),
                conv["basis"] + (". Recent periods are still maturing" if maturing else ""),
            ),
            metric(
                "leads.time_to_book",
                "Time to book",
                ttb["median_days"],
                ttb_prev["median_days"],
                "days",
                _leads_href(p, booked=1),
                f"Median days from becoming a lead to the first booking ({ttb['people']} people)",
                lower_is_better=True,
            ),
            metric(
                "enquiries.lost",
                "Lost",
                lost["total"],
                lost_prev["total"],
                "count",
                _leads_href(p, stage=lost_key),
                "Enquiries that entered a lost stage in the period (records, not people)",
                lower_is_better=True,
            ),
        ],
        "funnel": funnel,
        "stage_changes": stage_changes,
        "lost_reasons": lost["by_reason"],
        "sources": sources,
        "maturing": maturing,
        "export": "guests",
    }


# ── Bookings & revenue (stay date) ───────────────────────────────────────────────────────────────────────────


def _props(p: Params) -> list[str] | None:
    return [p.property_id] if p.property_id else None


def _arriving(db: Session, p: Params, d_from: date, d_to: date) -> dict:
    """Live stays checking in on [d_from, d_to]: their stay charge and the cash received on them (any payment date)."""
    scoped = _linked_stay_ids(p)
    conds = [
        Stay.tenant_id == p.tid,
        Stay.status.in_(list(kpi_metrics.OCCUPYING_STATUSES)),
        Stay.check_in >= d_from,
        Stay.check_in <= d_to,
        *([Stay.property_id == p.property_id] if p.property_id else []),
        *([Stay.id.in_(scoped)] if scoped is not None else []),
    ]
    count, value = db.query(func.count(Stay.id), func.coalesce(func.sum(Stay.total_amount), 0)).filter(*conds).one()
    cash = kpi_metrics.payment_totals(
        db, p.tid, date(2000, 1, 1), date(2999, 12, 31), property_id=p.property_id, extra_filters=conds[1:]
    )
    return {"count": int(count or 0), "value": float(value or 0), "collected": cash["net"]}


def bookings_revenue(db: Session, p: Params, today: date) -> dict:
    f, t = date.fromisoformat(p.d_from), date.fromisoformat(p.d_to)
    pf, pt = date.fromisoformat(p.prev_from), date.fromisoformat(p.prev_to)
    props, money = _props(p), not p.can_revenue
    occ, occ_prev = (
        kpi_metrics.occupancy_pct(db, p.tid, f, t, property_ids=props),
        kpi_metrics.occupancy_pct(db, p.tid, pf, pt, property_ids=props),
    )
    adr = kpi_metrics.stay_night_revenue(db, p.tid, f, t + timedelta(days=1), property_ids=props)
    adr_prev = kpi_metrics.stay_night_revenue(db, p.tid, pf, pt + timedelta(days=1), property_ids=props)
    arr, arr_prev = _arriving(db, p, f, t), _arriving(db, p, pf, pt)
    scoped = _linked_stay_ids(p)
    extra = [Stay.id.in_(scoped)] if scoped is not None else []
    picked = kpi_metrics.booked_value(db, p.tid, p.start, p.end, property_id=p.property_id, extra_filters=extra)
    picked_prev = kpi_metrics.booked_value(
        db, p.tid, p.prev_start, p.prev_end, property_id=p.property_id, extra_filters=extra
    )
    totals, totals_prev = (
        bo._bookings_totals(db, p, p.start, p.end),
        bo._bookings_totals(db, p, p.prev_start, p.prev_end),
    )

    books = []
    for n in ON_THE_BOOKS_DAYS:
        end = today + timedelta(days=n - 1)
        a = _arriving(db, p, today, end)
        books.append(
            {
                "days": n,
                "count": a["count"],
                "value": None if money else a["value"],
                "occupancy_pct": kpi_metrics.occupancy_pct(db, p.tid, today, end, property_ids=props),
                "href": _bookings_href(p, quick="upcoming"),
            }
        )

    mix: dict = {}
    for src, n, v in (
        db.query(Stay.channel_source, func.count(Stay.id), func.coalesce(func.sum(Stay.total_amount), 0))
        .filter(*_stay_conditions(p, p.start, p.end))
        .group_by(Stay.channel_source)
        .all()
    ):
        key = (src or "direct").lower()
        row = mix.setdefault(key, {"key": key, "count": 0, "value": 0.0})
        row["count"] += int(n)
        row["value"] += float(v or 0)
    source_mix = [
        {
            **r,
            "value": None if money else r["value"],
            "href": _bookings_href(p, **{"from": p.d_from, "to": p.d_to}, basis="booked", source=r["key"]),
        }
        for r in sorted(mix.values(), key=lambda r: -r["count"])
    ]

    stay = _bookings_href(p, **{"from": p.d_from, "to": p.d_to}, basis="stay")
    booked = _bookings_href(p, **{"from": p.d_from, "to": p.d_to}, basis="booked")
    return {
        "period": period(p),
        "money_restricted": money,
        "metrics": [
            metric(
                "stays.occupancy_pct",
                "Occupancy",
                occ,
                occ_prev,
                "pct",
                stay,
                "Nights sold in the period / (vehicles or villas x days)",
            ),
            metric(
                "stays.occupied_nights",
                "Nights sold",
                adr["nights"],
                adr_prev["nights"],
                "nights",
                stay,
                "Stay nights inside the period, cancelled excluded",
            ),
            metric(
                "stays.adr",
                "Average daily rate",
                adr["adr"],
                adr_prev["adr"],
                "money",
                stay,
                "Stay charge spread over its nights / nights sold in the period",
                restricted=money,
            ),
            metric(
                "stays.arriving_value",
                "Booked for these dates",
                arr["value"],
                arr_prev["value"],
                "money",
                stay,
                f"Stay charge of the {arr['count']} live stays checking in during the period",
                restricted=money,
            ),
            metric(
                "payments.on_arriving",
                "Collected on them",
                arr["collected"],
                arr_prev["collected"],
                "money",
                stay,
                "Cash received (less refunds) on those same stays, whenever it was paid",
                restricted=money,
            ),
            metric(
                "stays.booked",
                "Picked up",
                picked["count"],
                picked_prev["count"],
                "count",
                booked,
                "Bookings made in the period (booked-on date), any stay date",
            ),
            metric(
                "stays.booked_value",
                "Picked-up value",
                picked["total"],
                picked_prev["total"],
                "money",
                booked,
                "Stay charge plus add-ons of the bookings made in the period",
                restricted=money,
            ),
            metric(
                "stays.cancelled",
                "Cancelled",
                totals["cancelled"],
                totals_prev["cancelled"],
                "count",
                _bookings_href(p, quick="cancelled"),
                "Bookings made in the period that are now cancelled",
                lower_is_better=True,
            ),
        ],
        "on_the_books": books,
        "source_mix": source_mix,
        "export": "revenue",
    }


# ── Payments ─────────────────────────────────────────────────────────────────────────────────────────────────


def payments(db: Session, p: Params, today: date) -> dict:
    money = p.can_revenue
    f, t = date.fromisoformat(p.d_from), date.fromisoformat(p.d_to)
    scoped = _linked_stay_ids(p)
    extra = [Stay.id.in_(scoped)] if scoped is not None else []
    cash = kpi_metrics.payment_totals(db, p.tid, f, t, property_id=p.property_id, extra_filters=extra)
    cash_prev = kpi_metrics.payment_totals(
        db,
        p.tid,
        date.fromisoformat(p.prev_from),
        date.fromisoformat(p.prev_to),
        property_id=p.property_id,
        extra_filters=extra,
    )
    live = bo._live_money(db, p, today)
    board = (
        dashboard_tabs.payments(db, p.tid, today, money=money) if p.tenant_wide and p.scope_user_id is None else None
    )
    due = _bookings_href(p, quick="balance_due")
    return {
        "period": period(p),
        "money_restricted": not money,
        "metrics": [
            metric(
                "payments.collected",
                "Collected",
                cash["collected"],
                cash_prev["collected"],
                "money",
                due,
                "Payments received in the period (payment date)",
                restricted=not money,
            ),
            metric(
                "payments.refunded",
                "Refunded",
                cash["refunded"],
                cash_prev["refunded"],
                "money",
                due,
                "Refunds paid out in the period",
                restricted=not money,
                lower_is_better=True,
            ),
        ],
        # Balances are "as of now", so they carry no previous-period comparison.
        "now": {
            "owing": {"count": live["owing"], "amount": live["outstanding_amount"] if money else None, "href": due},
            "overdue": {
                "count": live["overdue"],
                "amount": live["overdue_amount"] if money else None,
                "href": _bookings_href(p, quick="overdue"),
            },
            "truncated": live["truncated"],
        },
        "board": board,
        "export": "revenue",
    }


# ── Marketing ────────────────────────────────────────────────────────────────────────────────────────────────


def marketing(db: Session, p: Params) -> dict:
    cur = bo._meta_with_detail(db, p)
    prev_p = Params(
        **{**p.__dict__, "d_from": p.prev_from, "d_to": p.prev_to, "start": p.prev_start, "end": p.prev_end}
    )
    prev = bo._meta_ads(db, prev_p) if cur.get("configured") else {}
    sources = bo._source_rows(db, p)
    for r in sources:
        r["href"] = _leads_href(p, source=r["key"])
    ads = link("/dashboard/marketing")
    metrics = []
    if cur.get("configured"):
        no_money = not p.can_revenue
        metrics = [
            metric(
                "ads.spend",
                "Ad spend",
                cur.get("spend"),
                prev.get("spend"),
                "money",
                ads,
                "Meta's own spend figure",
                restricted=no_money,
            ),
            metric(
                "ads.reported_chats",
                "Chats started",
                cur.get("reported_chats"),
                prev.get("reported_chats"),
                "count",
                ads,
                "Chats Meta says the ads started",
            ),
            metric(
                "ads.verified_leads",
                "Leads from ads",
                cur.get("verified_leads"),
                prev.get("verified_leads"),
                "count",
                _leads_href(p, source="ads"),
                "People with a phone number from chats where HAIP recorded the ad",
            ),
            metric(
                "ads.verified_bookings",
                "Bookings from ads",
                cur.get("verified_bookings"),
                prev.get("verified_bookings"),
                "count",
                _bookings_href(p, source="ads"),
                "Bookings by those people, any time since",
                restricted=not p.can_bookings,
            ),
            metric(
                "ads.cost_per_lead",
                "Cost per lead",
                cur.get("cost_per_verified_lead"),
                prev.get("cost_per_verified_lead"),
                "money",
                ads,
                "Spend / leads from ads",
                restricted=no_money,
                lower_is_better=True,
            ),
            metric(
                "ads.roas",
                "Return on spend",
                cur.get("return_on_spend"),
                prev.get("return_on_spend"),
                "ratio",
                ads,
                "Booking value from ad leads / spend",
                restricted=no_money or not p.can_bookings,
            ),
        ]
    return {"period": period(p), "ads": cur, "metrics": metrics, "sources": sources, "export": "guests"}
