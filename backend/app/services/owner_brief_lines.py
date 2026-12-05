"""The owner brief's short lines (spec 3.6, Dec 2026): about six lines, each compared with the same day last week, each opening
the filtered list behind it, and flagged only when it is outside its normal range.

Every figure comes from a shared definition, never a new formula:
  leads        lead_metrics.count_new_leads            people whose phone number was captured (leads.read)
  calls        calls_summary.summary                   answered / missed on the current IVR provider (calls.read)
  bookings     kpi_metrics.booked_value + lead_metrics.cohort / lead_to_booking: bookings made, and the 30-day lead to booking
               rate (leads.read + bookings.read; money needs revenue.read)
  ads          business_overview_service._meta_ads     Meta spend, leads from ads, cost per lead (marketing.read; money needs
               revenue.read; only when an ad account is connected)
  money        kpi_metrics.payment_totals + business_overview_service._live_money: money in, still due, overdue (revenue.read)
  stays        stays checking in / out on the day the brief is read (bookings.read)

Normal range ("band"): the median of the same weekday in the 4 weeks before, plus or minus 1.5 x the median absolute deviation
(at least 1 for counts, 20% of the median for money). Fewer than 3 usable weeks = no flag. Morning brief: yesterday, whole day.
Evening check: today up to now, compared with the same clock time on earlier weeks (money in and stays are whole days).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime, timedelta
from statistics import median

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.property import Stay
from app.services import calls_summary, kpi_metrics, lead_metrics
from app.services.business_overview_common import Params
from app.services.date_presets import IST, ist_range_to_utc
from app.services.wa_booking_messages import inr

WEEKS = 4
MIN_WEEKS = 3
CONVERSION_DAYS = 30


def band(history: list[float | None], *, money: bool = False) -> tuple[float, float] | None:
    """(low, high) of the normal range from earlier same-weekday values, or None when there are too few of them."""
    vals = [float(v) for v in history if v is not None]
    if len(vals) < MIN_WEEKS:
        return None
    m = median(vals)
    mad = median(abs(v - m) for v in vals)
    spread = max(1.5 * mad, 0.2 * abs(m) if money else 1.0)
    return m - spread, m + spread


def flag(value: float | None, history: list[float | None], *, money: bool = False) -> str | None:
    """ "high" / "low" when ``value`` is outside the normal range, else None."""
    b = band(history, money=money)
    if value is None or b is None:
        return None
    return "high" if value > b[1] else "low" if value < b[0] else None


def _windows(kind: str, now: datetime) -> tuple[date, list[tuple[datetime, datetime]]]:
    """The brief's day and its UTC windows: index 0 = this time, 1..WEEKS = the same weekday 1..WEEKS weeks before."""
    now = now.astimezone(IST)
    day = now.date() - timedelta(days=1) if kind == "morning" else now.date()
    out = []
    for k in range(WEEKS + 1):
        d = day - timedelta(weeks=k)
        _, _, start, end = ist_range_to_utc(d.isoformat(), d.isoformat())
        if kind != "morning":
            end = min(end, now - timedelta(weeks=k))
        out.append((start, end))
    return day, out


def _params(tid: str, d: date, caps: set) -> Params:
    s, e, _, _ = ist_range_to_utc(d.isoformat(), d.isoformat())
    return Params(
        tid=tid,
        d_from=d.isoformat(),
        d_to=d.isoformat(),
        start=s,
        end=e,
        prev_from=d.isoformat(),
        prev_to=d.isoformat(),
        prev_start=s,
        prev_end=e,
        property_id=None,
        channel=None,
        scope_user_id=None,
        tenant_wide=True,
        can_bookings="bookings.read" in caps,
        can_revenue="revenue.read" in caps,
    )


def _n(v) -> str:
    return f"{int(v):,}" if v is not None else "-"


def _line(
    key: str,
    label: str,
    text: str,
    href: str,
    value=None,
    history=None,
    *,
    money=False,
    lower_is_better=False,
    weekday: str = "",
) -> dict:
    f = flag(value, history or [], money=money)
    out = {"key": key, "label": label, "text": text, "href": href, "flag": f, "good": None, "note": None}
    if f:
        b = band(history or [], money=money)
        lo, hi = (inr(max(0, b[0])), inr(b[1])) if money else (_n(max(0, round(b[0]))), _n(round(b[1])))
        out["good"] = (f == "high") != lower_is_better
        out["note"] = f"{'Higher' if f == 'high' else 'Lower'} than a normal {weekday} (usually {lo} to {hi})."
    return out


def build(db: Session, tenant, *, kind: str, now: datetime, caps: set, today: date | None = None) -> list[dict]:
    """The lines this reader may see, in a fixed order. Links are app paths (the caller makes them absolute)."""
    from app.services import business_overview_service as bo

    tid = tenant.id
    day, wins = _windows(kind, now)
    weekday = f"{day:%A}"
    d = day.isoformat()
    lines: list[dict] = []
    each: Callable[[Callable], list] = lambda fn: [fn(s, e) for s, e in wins]  # noqa: E731

    if "leads.read" in caps:
        leads = each(lambda s, e: lead_metrics.count_new_leads(db, tid, s, e))
        lines.append(
            _line(
                "leads",
                "Leads",
                f"{_n(leads[0])} new leads (last {weekday}: {_n(leads[1])})",
                f"/dashboard/leads?from={d}&to={d}",
                leads[0],
                leads[1:],
                weekday=weekday,
            )
        )

    if "calls.read" in caps:
        calls = each(lambda s, e: calls_summary.summary(db, tenant, s, e))
        missed = [c["missed"] for c in calls]
        lines.append(
            _line(
                "calls",
                "Calls",
                f"{_n(calls[0]['answered'])} answered, {_n(missed[0])} missed "
                f"(last {weekday}: {_n(calls[1]['answered'])}, {_n(missed[1])})",
                f"/dashboard/calls?from={d}&to={d}" + ("&tab=callback" if missed[0] else ""),
                missed[0],
                missed[1:],
                lower_is_better=True,
                weekday=weekday,
            )
        )

    if "leads.read" in caps and "bookings.read" in caps:
        booked = each(lambda s, e: kpi_metrics.booked_value(db, tid, s, e))
        counts = [b["count"] for b in booked]
        value = f" for {inr(booked[0]['total'])}" if "revenue.read" in caps and booked[0]["total"] else ""
        rates = []
        for k in (0, 1):
            end = wins[k][1]
            rates.append(
                lead_metrics.lead_to_booking(lead_metrics.cohort(db, tid, end - timedelta(days=CONVERSION_DAYS), end))[
                    "rate"
                ]
            )
        rate = (
            f"; {CONVERSION_DAYS}-day lead to booking {rates[0]}%"
            + (f" (a week ago {rates[1]}%)" if rates[1] is not None else "")
            if rates[0] is not None
            else ""
        )
        lines.append(
            _line(
                "bookings",
                "Bookings",
                f"{_n(counts[0])} booked{value} (last {weekday}: {_n(counts[1])}){rate}",
                f"/dashboard/bookings?from={d}&to={d}&basis=booked",
                counts[0],
                counts[1:],
                weekday=weekday,
            )
        )

    if "marketing.read" in caps:
        ads = [bo._meta_ads(db, _params(tid, day - timedelta(weeks=k), caps)) for k in range(WEEKS + 1)]
        if ads[0].get("configured"):
            got = [a.get("verified_leads") for a in ads]
            spend = ads[0].get("spend") if "revenue.read" in caps else None
            cpl = ads[0].get("cost_per_verified_lead") if "revenue.read" in caps else None
            text = (f"{inr(spend)} spent, " if spend is not None else "") + f"{_n(got[0])} leads from ads"
            text += f" ({inr(cpl)} a lead)" if cpl else ""
            text += f" (last {weekday}: {_n(got[1])})"
            lines.append(_line("ads", "Ads", text, "/dashboard/marketing", got[0], got[1:], weekday=weekday))

    if "revenue.read" in caps:
        cash = [
            kpi_metrics.payment_totals(db, tid, day - timedelta(weeks=k), day - timedelta(weeks=k))["collected"]
            for k in range(WEEKS + 1)
        ]
        live = bo._live_money(db, _params(tid, day, caps), today or now.astimezone(IST).date())
        text = f"{inr(cash[0])} in (last {weekday}: {inr(cash[1])}); {inr(live['outstanding_amount'])} still due"
        text += f", {inr(live['overdue_amount'])} overdue" if live["overdue"] else ""
        lines.append(
            _line(
                "money",
                "Money",
                text,
                "/dashboard/bookings?quick=" + ("overdue" if live["overdue"] else "balance_due"),
                cash[0],
                cash[1:],
                money=True,
                weekday=weekday,
            )
        )

    if "bookings.read" in caps:
        stay_day = (today or now.astimezone(IST).date()) + (timedelta(days=1) if kind != "morning" else timedelta())
        live_st = list(kpi_metrics.OCCUPYING_STATUSES)

        def count(col, on: date) -> int:
            return int(
                db.query(func.count(Stay.id))
                .filter(Stay.tenant_id == tid, Stay.status.in_(live_st), col == on)
                .scalar()
                or 0
            )

        ins, outs = count(Stay.check_in, stay_day), count(Stay.check_out, stay_day)
        when = "Today" if kind == "morning" else "Tomorrow"
        s = stay_day.isoformat()
        lines.append(
            _line(
                "stays",
                "Stays",
                f"{when}: {_n(ins)} checking in, {_n(outs)} checking out",
                f"/dashboard/bookings?from={s}&to={s}&basis=stay",
            )
        )
    return lines
