"""The lead report (owner, 22 Dec 2026, canvas boards "Leads" and "Daily report"): how many leads, valid or invalid, from
which of the workspace's own sources (lead_sources), and the people behind each number.

  leads    PEOPLE who became a lead (lead_metrics.new_lead_cards, the same number as Home and Reports > Sales): one person is
           one lead whatever the channels or cards; a returning guest's new trip is not a new lead.
  valid    lead_validity.valid_guest_ids: THE valid-lead rule (a person's review, else the workspace's rule).
  source   the first of the workspace's sources the lead fits (lead_sources.place), else "Not sorted".
  attended a person replied or tried to call since they became a lead (work_queue_signals.touch_rows).

``rows`` is the one list; the Leads tab (``summary``), the Daily report (``build``, ``day_detail``), the Excel and the daily
email all add it up. IST days.
"""

from __future__ import annotations

import io
from calendar import monthrange
from collections import Counter
from datetime import UTC, date, datetime, timedelta

from sqlalchemy.orm import Session, load_only

from app.models.inquiry import Inquiry
from app.services import lead_sources
from app.services.date_presets import IST, ist_range_to_utc


def parse_month(value: str | None, today: date) -> date:
    if not value:
        return today.replace(day=1)
    return datetime.strptime(value[:7], "%Y-%m").date()


def _aware(ts: datetime) -> datetime:
    return ts if ts.tzinfo else ts.replace(tzinfo=UTC)


def _ist_day(ts: datetime) -> date:
    return _aware(ts).astimezone(IST).date()


def _why(card, view: dict | None) -> str:
    """One short reason a lead is not valid, in the words the screens use."""
    if card is None:
        return "No enquiry yet"
    source = (view or {}).get("source")
    if source == "spam":
        return "Marked as spam"
    if source == "person":
        return "Marked not valid by your team"
    if source == "type":
        return "Not a guest"
    reasons = (view or {}).get("reasons") or []
    first = reasons[0] if reasons else "Not valid"
    if first.startswith("Location:"):
        return "Outside your cities"
    if first == "No check-in date":
        return "No travel date yet"
    return "Not a guest" if "not a guest lead" in first else first


def rows(db: Session, tenant, d_from: date, d_to: date, *, sources: list[dict] | None = None) -> list[dict]:
    """One dict per person who became a lead on an IST day in [d_from, d_to], oldest first."""
    from app.services import lead_metrics, lead_validity

    if d_to < d_from:
        return []
    _, _, start, end = ist_range_to_utc(d_from.isoformat(), d_to.isoformat())
    people = lead_metrics.new_lead_cards(db, tenant.id, start, end)
    ids = [i.id for _, _, i in people if i is not None]
    cards: list = []
    for n in range(0, len(ids), 900):
        cards += (
            db.query(Inquiry)
            .options(
                load_only(
                    Inquiry.id,
                    Inquiry.guest_id,
                    Inquiry.source,
                    Inquiry.created_at,
                    Inquiry.assigned_to,
                    Inquiry.lead_type,
                    Inquiry.validation_status,
                    Inquiry.qualification_status,
                    Inquiry.check_in,
                    Inquiry.guest_location,
                    Inquiry.custom_fields,
                )
            )
            .filter(Inquiry.tenant_id == tenant.id, Inquiry.id.in_(ids[n : n + 900]))
            .all()
        )
    facts = lead_sources.facts(db, tenant.id, cards)
    valid = lead_validity.valid_guest_ids(db, tenant.id, [g for g, _, _ in people])
    views = lead_validity.classify_many(db, tenant.id, cards)
    sources = sources if sources is not None else lead_sources.settings_of(tenant)["sources"]
    out = []
    for guest_id, became, card in people:
        fact = facts.get(card.id) if card is not None else None
        ok = guest_id in valid
        out.append(
            {
                "guest_id": guest_id,
                "card": card,
                "fact": fact,
                "at": _aware(became),
                "day": _ist_day(became),
                "source": lead_sources.place(sources, fact),
                "valid": ok,
                "said": views[card.id]["travel_said"] if card is not None else None,
                "why": None if ok else _why(card, views.get(card.id) if card is not None else None),
            }
        )
    return sorted(out, key=lambda r: r["at"])


def _first_touch(db: Session, tenant_id: str, people: list[dict]) -> dict[str, datetime]:
    """{guest_id: when a person first replied or tried them}."""
    from app.services.work_queue_signals import touch_rows

    since = {r["guest_id"]: r["at"] - timedelta(minutes=5) for r in people}
    first: dict[str, datetime] = {}
    for guest_id, at, _kind, _channel in touch_rows(db, tenant_id, since):
        at = _aware(at)
        if guest_id not in first or at < first[guest_id]:
            first[guest_id] = at
    return first


def _sources_out(sources: list[dict], used: set) -> list[dict]:
    out = [{"key": s["key"], "name": s["name"], "hint": lead_sources.hint(s)} for s in sources]
    if lead_sources.OTHER in used:
        out.append({"key": lead_sources.OTHER, "name": lead_sources.OTHER_NAME, "hint": "Fits none of your sources"})
    return out


def _vi(people: list[dict]) -> dict:
    ok = sum(1 for r in people if r["valid"])
    return {"valid": ok, "invalid": len(people) - ok}


def _previous(d_from: date, d_to: date) -> tuple[date, date]:
    """The period to compare with: the same days last month for a month so far, else the same length just before."""
    if d_from.day == 1 and (d_from.year, d_from.month) == (d_to.year, d_to.month) and d_to > d_from:
        start = (d_from - timedelta(days=1)).replace(day=1)
        return start, start.replace(day=min(d_to.day, monthrange(start.year, start.month)[1]))
    end = d_from - timedelta(days=1)
    return end - (d_to - d_from), end


def summary(db: Session, tenant, d_from: date, d_to: date, *, only_owner: str | None = None) -> dict:
    """The Leads tab: the period's number, why some are invalid, who is waiting, where they came from, and each day of the
    month the period ends in."""
    from app.models.guest import Guest

    prev_from, prev_to = _previous(d_from, d_to)
    month = d_to.replace(day=1)
    sources = lead_sources.settings_of(tenant)["sources"]
    everyone = rows(db, tenant, min(d_from, month, prev_from), d_to, sources=sources)
    if only_owner:  # a salesperson sees the leads given to them
        everyone = [r for r in everyone if r["card"] is not None and r["card"].assigned_to == only_owner]
    period = [r for r in everyone if d_from <= r["day"] <= d_to]
    in_month = [r for r in everyone if r["day"] >= month]
    attended = _first_touch(db, tenant.id, period)
    _, _, start, end = ist_range_to_utc(d_from.isoformat(), d_to.isoformat())
    owners: dict = {}
    for row in period:
        who = row["card"].assigned_to if row["card"] is not None else None
        o = owners.setdefault(who, {"owner_id": who, "leads": 0, "attended": 0})
        o["leads"] += 1
        o["attended"] += row["guest_id"] in attended
    waits = sorted(max(0, (attended[r["guest_id"]] - r["at"]).total_seconds()) / 60 for r in period if r["guest_id"] in attended)
    missed = 0 if only_owner else (
        db.query(Guest.id)
        .filter(
            Guest.tenant_id == tenant.id,
            Guest.lead_hold == "missed",
            Guest.is_deleted.is_(False),
            Guest.lead_held_at >= start,
            Guest.lead_held_at <= end,
        )
        .count()
    )
    days = [month + timedelta(days=n) for n in range((d_to - month).days + 1)]
    out_sources = _sources_out(sources, {r["source"] for r in in_month + period})
    for s in out_sources:
        mine = [r for r in period if r["source"] == s["key"]]
        s.update(total=len(mine), **_vi(mine))
        s["trend"] = [
            {"date": d.isoformat(), **_vi([r for r in in_month if r["source"] == s["key"] and r["day"] == d])}
            for d in days
        ]
    reasons = Counter(r["why"] for r in period if not r["valid"])
    return {
        "from": d_from.isoformat(),
        "to": d_to.isoformat(),
        "total": len(period),
        **_vi(period),
        "previous": {
            "from": prev_from.isoformat(),
            "to": prev_to.isoformat(),
            "total": sum(1 for r in everyone if prev_from <= r["day"] <= prev_to),
        },
        "reasons": [{"why": why, "count": n} for why, n in reasons.most_common()],
        "attended": len(attended),
        "waiting": len(period) - len(attended),
        "missed_not_counted": missed,
        "first_reply_minutes": round(waits[len(waits) // 2]) if waits else None,
        "by_owner": sorted(owners.values(), key=lambda o: -o["leads"]),
        "sources": out_sources,
        "month_days": [{"date": d.isoformat(), **_vi([r for r in in_month if r["day"] == d])} for d in days],
    }


def _booked_guests(db: Session, tenant_id: str, guest_ids: list[str]) -> set[str]:
    """Of these people, the ones with a live booking."""
    from app.models.property import Stay
    from app.services.kpi_metrics import OCCUPYING_STATUSES

    out: set[str] = set()
    for n in range(0, len(guest_ids), 900):
        out |= {g for (g,) in db.query(Stay.guest_id).filter(
            Stay.tenant_id == tenant_id, Stay.guest_id.in_(guest_ids[n : n + 900]), Stay.status.in_(list(OCCUPYING_STATUSES)))}
    return out


def build(db: Session, tenant, month: date, today: date) -> dict:
    """The month's table (Daily report). Days after ``today`` are None (not yet), earlier days count (0 when quiet)."""
    last = monthrange(month.year, month.month)[1]
    end_day = min(date(month.year, month.month, last), today)
    sources = lead_sources.settings_of(tenant)["sources"]
    people = rows(db, tenant, month, end_day, sources=sources) if end_day >= month else []
    out_sources = _sources_out(sources, {r["source"] for r in people})
    keys = [s["key"] for s in out_sources]
    counts = Counter((r["day"], r["source"], "valid" if r["valid"] else "invalid") for r in people)
    totals = {k: {"valid": 0, "invalid": 0} for k in keys}
    days: list[dict] = []
    for d in range(1, last + 1):
        day = date(month.year, month.month, d)
        if day > today:
            days.append({"date": day.isoformat(), "cells": None, "leads": None})
            continue
        cells = {k: {"valid": counts[(day, k, "valid")], "invalid": counts[(day, k, "invalid")]} for k in keys}
        for k in keys:
            totals[k]["valid"] += cells[k]["valid"]
            totals[k]["invalid"] += cells[k]["invalid"]
        days.append(
            {"date": day.isoformat(), "cells": cells, "leads": sum(v["valid"] + v["invalid"] for v in cells.values())}
        )
    ads = _ads_for(db, tenant.id, [r["card"] for r in people if r["fact"] and r["fact"]["ad"]])
    booked = _booked_guests(db, tenant.id, [r["guest_id"] for r in people])
    by_ad: dict = {}
    for r in people:
        name = ads.get(r["card"].id) if r["card"] is not None else None
        if name:
            a = by_ad.setdefault(name, {"valid": 0, "invalid": 0, "booked": 0})
            a["valid" if r["valid"] else "invalid"] += 1
            a["booked"] += r["guest_id"] in booked
    return {
        "month": month.strftime("%Y-%m"),
        "label": month.strftime("%B %Y"),
        "data_through": end_day.isoformat() if end_day >= month else None,
        "sources": out_sources,
        "days": days,
        "totals": totals,
        "leads": len(people),
        **_vi(people),
        "by_ad": sorted(
            ({"ad": k, **v, "leads": v["valid"] + v["invalid"]} for k, v in by_ad.items()), key=lambda x: -x["leads"]
        ),
        "notes": [
            "Valid / Invalid: the workspace's valid-lead rule (Settings > Lead rules), or a person's review of the lead.",
            "Leads = people, each counted once on the day they became a lead. Suppliers, staff and missed calls are not counted.",
        ],
    }


def _channel_words(db: Session, tenant_id: str, people: list[dict]) -> dict[str, str]:
    """{guest_id: "Office line" / "Instagram message" ...} - what sits under the source name when no ad is known."""
    from app.models.call import Call

    calls: dict[str, str] = {}
    gids = [
        r["guest_id"]
        for r in people
        if r["fact"] and r["fact"]["source"] in ("inbound_call", "outbound_call", "organic_call", "phone")
    ]
    if gids:
        for guest_id, provider in (
            db.query(Call.guest_id, Call.ivr_provider)
            .filter(Call.tenant_id == tenant_id, Call.guest_id.in_(gids))
            .order_by(Call.created_at.asc())
        ):
            calls.setdefault(guest_id, "Staff phone" if provider == "mobile_app" else "Office line")
    words = {
        "meta_ig": "Instagram message",
        "meta_fb": "Facebook message",
        "wa_direct": "WhatsApp message",
        "click_to_wa": "WhatsApp message",
        "website": "Website form",
        "web_chat": "Website chat",
    }
    out = {}
    for r in people:
        fact = r["fact"] or {}
        src = fact.get("source", "")
        if fact.get("lead_form"):
            out[r["guest_id"]] = "Lead form"
        else:
            out[r["guest_id"]] = calls.get(r["guest_id"]) or words.get(src) or src.replace("_", " ").capitalize()
    return out


def day_detail(db: Session, tenant, day: date) -> dict:
    """Everyone who became a lead that day: source, valid or why not, travel date, who attended and how fast."""
    from app.models.guest import Guest
    from app.models.user import User
    from app.services.guest_names import real_name

    sources = lead_sources.settings_of(tenant)["sources"]
    people = rows(db, tenant, day, day, sources=sources)
    names = {s["key"]: s["name"] for s in sources}
    gids = [r["guest_id"] for r in people]
    guests = dict(db.query(Guest.id, Guest.name).filter(Guest.tenant_id == tenant.id, Guest.id.in_(gids)))
    owners = dict(
        db.query(User.id, User.name).filter(
            User.tenant_id == tenant.id,
            User.id.in_({r["card"].assigned_to for r in people if r["card"] is not None and r["card"].assigned_to}),
        )
    )
    first = _first_touch(db, tenant.id, people)
    ads = _ads_for(db, tenant.id, [r["card"] for r in people if r["fact"] and r["fact"]["ad"]])
    words = _channel_words(db, tenant.id, people)
    out = []
    for r in people:
        card, touched = r["card"], first.get(r["guest_id"])
        out.append(
            {
                "guest_id": r["guest_id"],
                "inquiry_id": card.id if card is not None else None,
                "at": r["at"].isoformat(),
                "name": real_name(guests.get(r["guest_id"])),
                "source": r["source"],
                "source_name": names.get(r["source"], lead_sources.OTHER_NAME),
                "detail": (ads.get(card.id) if card is not None else None) or words[r["guest_id"]],
                "valid": r["valid"],
                "why": r["why"],
                "check_in": str(card.check_in)[:10] if card is not None and card.check_in else None,
                "travel_said": r["said"],
                "owner": owners.get(card.assigned_to) if card is not None else None,
                "reply_minutes": max(0, int((touched - r["at"]).total_seconds() // 60)) if touched else None,
            }
        )
    reasons = Counter(r["why"] for r in people if not r["valid"])
    return {
        "date": day.isoformat(),
        "total": len(people),
        **_vi(people),
        "reasons": [{"why": why, "count": n} for why, n in reasons.most_common()],
        "leads": out,
    }


def preview(db: Session, tenant, proposed: list[dict], today: date) -> dict:
    """What a changed list would do to this month: how many each source gets, and which source they are under now."""
    current = lead_sources.settings_of(tenant)["sources"]
    names = {s["key"]: s["name"] for s in current}
    new = lead_sources.clean(proposed)
    people = rows(db, tenant, today.replace(day=1), today, sources=current)
    after = [(r, lead_sources.place(new, r["fact"])) for r in people]
    out = []
    for s in new:
        mine = [r for r, key in after if key == s["key"]]
        moved = Counter(names.get(r["source"], lead_sources.OTHER_NAME) for r in mine if r["source"] != s["key"])
        out.append(
            {
                "key": s["key"],
                "name": s["name"],
                "count": len(mine),
                "moved_from": [{"name": k, "count": v} for k, v in moved.most_common()],
            }
        )
    return {
        "month": today.strftime("%Y-%m"),
        "sources": out,
        "not_sorted": sum(1 for _, key in after if key == lead_sources.OTHER),
    }


def _ads_for(db: Session, tenant_id: str, inqs: list) -> dict:
    """{inquiry_id: the ad's name} for leads from an ad: the ad on the enquiry, else on the person's chat; named from the
    Meta ads sync (ad_entities), else the title Meta sent with the chat, else "Ad <id>"."""
    from app.models.ad_entity import AdEntity
    from app.models.lead_attribution import LeadAttribution
    from app.services.lead_paid import ad_attribution_sql

    if not inqs:
        return {}
    ids, gids = [i.id for i in inqs], [i.guest_id for i in inqs if i.guest_id]
    rows = (
        db.query(LeadAttribution.inquiry_id, LeadAttribution.guest_id, LeadAttribution.ad_id, LeadAttribution.headline)
        .filter(
            LeadAttribution.tenant_id == tenant_id,
            ad_attribution_sql(),
            (LeadAttribution.inquiry_id.in_(ids)) | (LeadAttribution.guest_id.in_(gids)),
        )
        .all()
    )
    by_inq = {r.inquiry_id: r for r in rows if r.inquiry_id}
    by_guest = {r.guest_id: r for r in rows if not r.inquiry_id}
    ad_ids = {r.ad_id for r in rows if r.ad_id}
    names = (
        dict(
            db.query(AdEntity.entity_id, AdEntity.name)
            .filter(AdEntity.tenant_id == tenant_id, AdEntity.level == "ad", AdEntity.entity_id.in_(ad_ids))
            .all()
        )
        if ad_ids
        else {}
    )
    out = {}
    for i in inqs:
        r = by_inq.get(i.id) or by_guest.get(i.guest_id)
        out[i.id] = (names.get(r.ad_id) or r.headline or f"Ad {r.ad_id}") if r else "Lead form ad"
    return out


def to_xlsx(report: dict, workspace: str) -> bytes:
    """Title band, a column pair per source, # Leads in green, Total, then what each source means."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    fill = lambda c: PatternFill("solid", fgColor=c)  # noqa: E731
    title_f, head_f, sub_f, sum_f = fill("F8CBAD"), fill("FFE699"), fill("BDD7EE"), fill("C6E0B4")
    side = Side(style="thin", color="808080")
    box, center, bold = (
        Border(left=side, right=side, top=side, bottom=side),
        Alignment(horizontal="center", vertical="center"),
        Font(bold=True),
    )
    wb = Workbook()
    ws = wb.active
    ws.title = report["label"][:31]
    keys = [s["key"] for s in report["sources"]]
    last = 2 + len(keys) * 2

    def paint(r, f=None, b=False):
        for c in range(1, last + 1):
            cell = ws.cell(r, c)
            cell.border, cell.alignment = box, center
            if f:
                cell.fill = f
            if b:
                cell.font = bold

    def put(r, c, value):
        cell = ws.cell(r, c, value)
        if isinstance(value, str) and value.startswith("=") and not value.startswith("=SUM("):
            cell.data_type = "s"  # a source name or ad title is text, never a formula

    put(1, 1, f"Daily Lead Report - Lead Source Wise ({workspace}) - {report['label']}")
    ws.merge_cells(start_row=1, end_row=1, start_column=1, end_column=last)
    paint(1, title_f, True)
    for i, s in enumerate(report["sources"]):
        c = 2 + i * 2
        put(2, c, s["name"].upper())
        ws.merge_cells(start_row=2, end_row=2, start_column=c, end_column=c + 1)
        ws.cell(3, c, "Valid")
        ws.cell(3, c + 1, "Invalid")
    ws.cell(2, last, "Summary")
    ws.cell(3, 1, "Lead Date")
    ws.cell(3, last, "# Leads")
    paint(2, head_f, True)
    paint(3, sub_f, True)
    r = 4
    for d in report["days"]:
        ws.cell(r, 1, date.fromisoformat(d["date"]).strftime("%-d-%b-%y"))
        if d["cells"] is not None:
            for i, k in enumerate(keys):
                ws.cell(r, 2 + i * 2, d["cells"][k]["valid"])
                ws.cell(r, 3 + i * 2, d["cells"][k]["invalid"])
        ws.cell(r, last, f"=SUM(B{r}:{get_column_letter(last - 1)}{r})")
        paint(r)
        ws.cell(r, last).fill, ws.cell(r, last).font = sum_f, bold
        r += 1
    ws.cell(r, 1, "Total")
    for c in range(2, last + 1):
        col = get_column_letter(c)
        ws.cell(r, c, f"=SUM({col}4:{col}{r - 1})")
    paint(r, sub_f, True)
    ws.cell(r, last).fill = sum_f
    for s in report["sources"]:
        r += 1
        put(r, 1, f"{s['name']}: {s['hint']}")
    for n in report["notes"]:
        r += 1
        put(r, 1, n)
    if report.get("by_ad"):
        r += 2
        for c, h in enumerate(["Leads by ad", "Valid", "Invalid", "# Leads"], 1):
            ws.cell(r, c, h)
        paint(r, head_f, True)
        for a in report["by_ad"]:
            r += 1
            for c, v in enumerate([a["ad"], a["valid"], a["invalid"], a["leads"]], 1):
                put(r, c, v)
                ws.cell(r, c).border = box
    ws.column_dimensions["A"].width = 13
    for c in range(2, last + 1):
        ws.column_dimensions[get_column_letter(c)].width = 11
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def email_html(report: dict) -> str:
    """The month so far for the daily lead email: one row per source (counts only, readable on a phone)."""
    import html

    th = "padding:4px 8px;border:1px solid #999"
    body = "".join(
        f"<tr><td style='{th}'>{html.escape(s['name'])}</td>"
        + "".join(
            f"<td align='right' style='{th}'>{v}</td>"
            for v in (
                report["totals"][s["key"]]["valid"],
                report["totals"][s["key"]]["invalid"],
                sum(report["totals"][s["key"]].values()),
            )
        )
        + "</tr>"
        for s in report["sources"]
    )
    return (
        f"<h3 style='margin:16px 0 6px'>Lead source, {html.escape(report['label'])} so far</h3>"
        f"<table style='border-collapse:collapse;font-size:13px'>"
        f"<tr style='background:#BDD7EE'><th style='{th}'>Source</th><th style='{th}'>Valid</th>"
        f"<th style='{th}'>Invalid</th><th style='{th}'>Leads</th></tr>{body}"
        f"<tr style='background:#C6E0B4'><td style='{th}'><b>All leads</b></td><td align='right' style='{th}'>{report['valid']}</td>"
        f"<td align='right' style='{th}'>{report['invalid']}</td><td align='right' style='{th}'><b>{report['leads']}</b></td></tr></table>"
    )
