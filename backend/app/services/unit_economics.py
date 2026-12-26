"""Unit economics and attribution (Phase 2, Step 2): per-booking profit (accounts_pnl, so one set of GST / fee / bill /
compensation rules) joined with the post or ad that brought each booking (marketing_attribution) and Meta ad spend.
Read-only; nothing here repeats an accounting formula. GET /reports/area/unit_economics.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.ad_metrics import AdMetric
from app.models.inquiry import Inquiry
from app.models.tenant import Tenant
from app.schemas.accounts import channel_key
from app.services import accounts_pnl as pnl
from app.services import marketing_attribution as attribution
from app.services.business_overview_common import Params
from app.services.reports_area_service import metric

D0 = Decimal("0")
LABELS = {
    "meta_ads": "Meta ads",
    "instagram_organic": "Instagram organic",
    "creator": "Creators",
    "website": "Website",
    "unknown": "Unknown / untraced",
}
HREF = "/dashboard/accounts"


def _day(v) -> date:
    return v if isinstance(v, date) else date.fromisoformat(v)


def _iso(v) -> str:
    return v.isoformat() if isinstance(v, date) else v


def _channel(stay, c: dict) -> tuple[str, str]:
    """One bucket per booking, from what was measured; never guessed."""
    cr = c["credited"]
    if cr:
        if cr.get("ad_id") or cr.get("ad_draft_id"):
            return "meta_ads", LABELS["meta_ads"]
        if cr.get("kind") == "post":
            return "instagram_organic", LABELS["instagram_organic"]
        if cr.get("kind") == "website":
            return ("creator", LABELS["creator"]) if cr.get("creator_deal_id") else ("website", LABELS["website"])
    if stay.channel_source:
        key = channel_key(stay.channel_source)
        return key, LABELS.get(key) or stay.channel_source
    first = c["first"] or {}
    if first.get("channel"):
        return first["channel"], LABELS.get(first["channel"]) or str(first["channel"]).replace("_", " ").capitalize()
    return "unknown", LABELS["unknown"]


def _blank() -> dict:
    return {k: D0 for k in ("net", "comp", "bills", "gateway", "commission", "profit", "revenue", "gst")} | {"bookings": 0}


def _add(row: dict, res: dict) -> None:
    row["bookings"] += 1
    row["net"] += res["net"]
    row["revenue"] += res["revenue"]
    row["gst"] += res["gst"]
    row["comp"] += res["compensation"]
    row["bills"] += res["bills"]
    row["gateway"] += res["gateway"]
    row["commission"] += res["commission"]
    row["profit"] += res["profit"]


def unit_economics(db: Session, tenant: Tenant, p: Params) -> dict:
    d_from, d_to = _day(p.d_from), _day(p.d_to)
    data = pnl._load(db, tenant, d_from, d_to)
    live = []
    for b in data.bookings.values():
        if p.property_id and b.stay.property_id != p.property_id:
            continue
        if b.stay.channel_source == "creator":  # comped creator stays: same exclusion as marketing_attribution.bookings
            continue
        res = pnl.booking_result(data, b, d_from, d_to)
        if res["share"] > 0:
            live.append((b, res))

    inquiry_ids = {b.stay.inquiry_id for b, _ in live if b.stay.inquiry_id}
    inquiries = (
        db.query(Inquiry).filter(Inquiry.tenant_id == tenant.id, Inquiry.id.in_(inquiry_ids)).all() if inquiry_ids else []
    )
    ts = attribution.touches(db, tenant.id, inquiries)

    total, traced = _blank(), 0
    channels: dict[str, dict] = {}
    units: dict[str | None, dict] = {}
    for b, res in live:
        c = attribution.chain(ts.get(b.stay.inquiry_id, []), b.stay.created_at)
        key, label = _channel(b.stay, c)
        traced += bool(c["known"])
        row = channels.setdefault(key, _blank() | {"label": label})
        _add(row, res)
        _add(total, res)
        unit = units.setdefault(b.stay.property_id, _blank() | {"name": b.unit})
        _add(unit, res)

    spend = db.query(func.coalesce(func.sum(AdMetric.spend), 0)).filter(
        AdMetric.tenant_id == tenant.id, AdMetric.date.between(d_from, d_to)
    ).scalar()
    ad_spend = Decimal(str(spend or 0))
    if ad_spend > 0:
        channels.setdefault("meta_ads", _blank() | {"label": LABELS["meta_ads"]})

    def channel_out(key: str, r: dict) -> dict:
        s = ad_spend if key == "meta_ads" else D0
        return {
            "key": key,
            "label": r["label"],
            "bookings": r["bookings"],
            "revenue_net": pnl._r(r["net"]),
            "compensation": pnl._r(r["comp"]),
            "ops_expenses": pnl._r(r["bills"]),
            "gateway_fees": pnl._r(r["gateway"]),
            "channel_commission": pnl._r(r["commission"]),
            "contribution_margin": pnl._r(r["profit"]),
            "ad_spend": pnl._r(s),
            "net_after_ads": pnl._r(r["profit"] - s),
            "roas_net": round(float(r["net"] / s), 2) if s > 0 else None,
            "roi_pct": round(float((r["profit"] - s) / s * 100), 1) if s > 0 else None,
        }

    by_channel = [channel_out(k, r) for k, r in sorted(channels.items(), key=lambda kv: -kv[1]["net"])]
    by_unit = [
        {
            "property_id": pid,
            "name": r["name"],
            "bookings": r["bookings"],
            "revenue_net": pnl._r(r["net"]),
            "compensation": pnl._r(r["comp"]),
            "ops_expenses": pnl._r(r["bills"]),
            "fees": pnl._r(r["gateway"] + r["commission"]),
            "contribution_margin": pnl._r(r["profit"]),
            "margin_pct": pnl._pct(r["profit"], r["net"]),
        }
        for pid, r in sorted(units.items(), key=lambda kv: -kv[1]["net"])
    ]
    n = total["bookings"]
    margin, after_ads = total["profit"], total["profit"] - ad_spend
    fees = total["gateway"] + total["commission"]
    basis = f"Per booking, {data.cfg.basis.replace('_', ' ')} basis"
    tiles = [
        ("unit_econ.revenue_net", "Revenue (without GST)", total["net"]),
        ("unit_econ.ops_expenses", "Bills on bookings", total["bills"]),
        ("unit_econ.fees", "Gateway and channel fees", fees),
        ("unit_econ.compensation", "Guest compensation", total["comp"]),
        ("unit_econ.contribution_margin", "Contribution margin", margin),
        ("unit_econ.net_after_ads", "Net after ads", after_ads),
    ]
    return {
        "period": {"from": _iso(p.d_from), "to": _iso(p.d_to), "previous": {"from": _iso(p.prev_from), "to": _iso(p.prev_to)}},
        "basis": data.cfg.basis,
        "totals": {
            "bookings": n,
            "traced_bookings": traced,
            "untraced_bookings": n - traced,
            "revenue_gross": pnl._r(total["revenue"]),
            "revenue_net": pnl._r(total["net"]),
            "gst": pnl._r(total["gst"]),
            "compensation": pnl._r(total["comp"]),
            "ops_expenses": pnl._r(total["bills"]),
            "gateway_fees": pnl._r(total["gateway"]),
            "channel_commission": pnl._r(total["commission"]),
            "contribution_margin": pnl._r(margin),
            "ad_spend": pnl._r(ad_spend),
            "net_after_ads": pnl._r(after_ads),
            "margin_pct": pnl._pct(margin, total["net"]),
            "roas_net": round(float(total["net"] / ad_spend), 2) if ad_spend > 0 else None,
        },
        "by_channel": by_channel,
        "by_unit": by_unit,
        "metrics": [metric(k, label, pnl._r(v), None, "money", HREF, basis) for k, label, v in tiles],
    }
