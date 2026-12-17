"""Daily lead report, lead-source wise (Rathaa's sheet, 16 Dec 2026). GET /reports/lead-source-daily (+ .xlsx, settings).

One row per IST day of a month: leads CREATED that day, split into four groups (Campaign, Portals, Organic, Social media)
and in each into Valid / Invalid, plus a "# Leads" total and a Total row. The owner's own sheet layout.
  leads    the Leads list's default population (lead_list_extras.apply_filters people="leads": a person with a usable
           phone, not a vendor / other / partner, not another business), minus cards folded into another on a merge.
  valid    lead_validity.valid_inquiry_ids: THE valid-lead rule (a person's review, else the workspace's rule).
  group    a lead from an ad (lead_paid.classify == paid) is Campaign while ``paid_to_campaign`` is on (default);
           otherwise its source's group in ``groups`` (DEFAULT_GROUPS, from the sheet's legend: Campaign = IVR, contact
           form, website WhatsApp, email; Organic = organic calls, old clients, references; Portals = OTAs and agents;
           Social media = Instagram / Facebook).
Settings ``brand_config.reports.lead_source`` {groups, paid_to_campaign}: the CLIENT's choice, changed only through
PUT /reports/lead-source-daily/settings (owner / manager, audited ``reports.lead_source_changed``). No guest data anywhere.
"""

from __future__ import annotations

import io
from calendar import monthrange
from collections import Counter
from datetime import UTC, date, datetime

from sqlalchemy.orm import Session, load_only
from sqlalchemy.orm.attributes import flag_modified

from app.models.inquiry import Inquiry, InquirySource
from app.services.date_presets import IST, ist_range_to_utc

SECTION, KEY = "reports", "lead_source"
GROUPS = ("campaign", "portals", "organic", "social")
GROUP_LABELS = {"campaign": "Campaign", "portals": "Portals", "organic": "Organic", "social": "Social media"}
DEFAULT_GROUPS = {
    "website": "campaign",
    "google": "campaign",
    "email": "campaign",
    "click_to_wa": "campaign",
    "inbound_call": "campaign",
    "phone": "campaign",
    "web_chat": "campaign",
    "ota_airbnb": "portals",
    "ota_booking": "portals",
    "ota_vrbo": "portals",
    "ota_mmt": "portals",
    "ota_goibibo": "portals",
    "channel_manager": "portals",
    "travel_agent": "portals",
    "organic_call": "organic",
    "outbound_call": "organic",
    "wa_direct": "organic",
    "referral": "organic",
    "walk_in": "organic",
    "meta_ig": "social",
    "meta_fb": "social",
}
SOURCE_LABELS = {
    "website": "Website",
    "google": "Google",
    "email": "Email",
    "click_to_wa": "Click-to-WhatsApp",
    "inbound_call": "IVR calls",
    "phone": "Phone",
    "web_chat": "Website chat",
    "ota_airbnb": "Airbnb",
    "ota_booking": "Booking.com",
    "ota_vrbo": "Vrbo",
    "ota_mmt": "MakeMyTrip",
    "ota_goibibo": "Goibibo",
    "channel_manager": "Channel manager",
    "travel_agent": "Travel agents",
    "organic_call": "Organic calls",
    "outbound_call": "Calls our team made",
    "wa_direct": "WhatsApp to our number",
    "referral": "Client reference",
    "walk_in": "Walk-in",
    "meta_ig": "Instagram",
    "meta_fb": "Facebook",
}
UNKNOWN_GROUP = "organic"  # a lead with no source on record
assert set(DEFAULT_GROUPS) == {s.value for s in InquirySource} == set(SOURCE_LABELS), (
    "every source needs a group and a label"
)


def _raw(tenant) -> dict:
    return dict((((getattr(tenant, "brand_config", None) or {}).get(SECTION) or {}).get(KEY)) or {})


def settings_of(tenant) -> dict:
    raw = _raw(tenant)
    groups = {
        **DEFAULT_GROUPS,
        **{k: v for k, v in (raw.get("groups") or {}).items() if k in DEFAULT_GROUPS and v in GROUPS},
    }
    from app.services import ad_opening_lines

    return {
        "groups": groups,
        "paid_to_campaign": bool(raw.get("paid_to_campaign", True)),
        "ad_lines": ad_opening_lines.clean_lines(raw.get("ad_lines")),
    }


def check_settings(body: dict) -> str | None:
    """A problem in plain words, else None."""
    for k, v in (body.get("groups") or {}).items():
        if k not in DEFAULT_GROUPS:
            return f"Unknown source: {k}"
        if v not in GROUPS:
            return f"Unknown group for {SOURCE_LABELS[k]}: {v}"
    from app.services import ad_opening_lines as aol

    lines = body.get("ad_lines")
    if lines is not None:
        if len(lines) > aol.MAX_LINES:
            return f"At most {aol.MAX_LINES} opening lines."
        for line in lines:
            if len(aol.norm(line)) < aol.MIN_CHARS:
                return f"An opening line needs at least {aol.MIN_CHARS} letters: {line!r} is too short to tell apart."
    return None


def put_settings(db: Session, tenant, user, body: dict) -> dict:
    from app.core.audit import append_audit

    before = settings_of(tenant)
    raw = _raw(tenant)
    if body.get("groups") is not None:
        raw["groups"] = {
            k: v for k, v in {**settings_of(tenant)["groups"], **body["groups"]}.items() if DEFAULT_GROUPS[k] != v
        }
    if body.get("paid_to_campaign") is not None:
        raw["paid_to_campaign"] = bool(body["paid_to_campaign"])
    if body.get("ad_lines") is not None:
        from app.services import ad_opening_lines

        raw["ad_lines"] = ad_opening_lines.clean_lines(body["ad_lines"])
    cfg = dict(tenant.brand_config or {})
    section = dict(cfg.get(SECTION) or {})
    section[KEY] = raw
    cfg[SECTION] = section
    tenant.brand_config = cfg
    flag_modified(tenant, "brand_config")
    after = settings_of(tenant)
    tagged = untagged = 0
    if after["ad_lines"] != before["ad_lines"]:
        from app.services import ad_opening_lines

        untagged = ad_opening_lines.untag(db, tenant.id, after["ad_lines"])
        tagged = ad_opening_lines.tag_past(db, tenant.id, after["ad_lines"])
    append_audit(
        db,
        tenant_id=tenant.id,
        action="reports.lead_source_changed",
        actor_user_id=getattr(user, "id", None),
        target_type="tenant",
        target_id=tenant.id,
        payload={
            "changed": sorted(k for k in after["groups"] if after["groups"][k] != before["groups"][k]),
            "paid_to_campaign": [before["paid_to_campaign"], after["paid_to_campaign"]],
            "ad_lines": [len(before["ad_lines"]), len(after["ad_lines"])],
            "chats_tagged": tagged,
            "chats_untagged": untagged,
        },
    )
    return {**after, "chats_tagged": tagged, "chats_untagged": untagged}


def parse_month(value: str | None, today: date) -> date:
    if not value:
        return today.replace(day=1)
    return datetime.strptime(value[:7], "%Y-%m").date()


def _ist_day(ts: datetime) -> date:
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=UTC)
    return ts.astimezone(IST).date()


def build(db: Session, tenant, month: date, today: date) -> dict:
    """The month's table. Days after ``today`` are None (not yet), earlier days count (0 when quiet)."""
    from app.services import lead_list_extras, lead_paid, lead_validity

    last = monthrange(month.year, month.month)[1]
    end_day = min(date(month.year, month.month, last), today)
    cfg = settings_of(tenant)
    days: list[dict] = []
    totals = {g: {"valid": 0, "invalid": 0} for g in GROUPS}
    if end_day >= month:
        _, _, start, end = ist_range_to_utc(month.isoformat(), end_day.isoformat())
        q = (
            db.query(Inquiry)
            .options(load_only(Inquiry.id, Inquiry.guest_id, Inquiry.source, Inquiry.created_at))
            .filter(
                Inquiry.tenant_id == tenant.id,
                Inquiry.created_at >= start,
                Inquiry.created_at <= end,
                Inquiry.folded_into_id.is_(None),
            )
        )
        inqs = lead_list_extras.apply_filters(db, q, tenant.id, people="leads").all()
    else:
        inqs = []
    paid = lead_paid.classify(db, tenant.id, inqs) if cfg["paid_to_campaign"] else {}
    valid = lead_validity.valid_inquiry_ids(db, tenant.id, [i.id for i in inqs])
    counts: Counter = Counter()
    ad_of = _ads_for(db, tenant.id, [i for i in inqs if paid.get(i.id) == lead_paid.PAID])
    by_ad: dict = {}
    for i in inqs:
        if i.id in ad_of:
            row = by_ad.setdefault(ad_of[i.id], {"valid": 0, "invalid": 0})
            row["valid" if i.id in valid else "invalid"] += 1
        src = str(getattr(i.source, "value", i.source) or "")
        group = "campaign" if paid.get(i.id) == lead_paid.PAID else cfg["groups"].get(src, UNKNOWN_GROUP)
        counts[(_ist_day(i.created_at), group, "valid" if i.id in valid else "invalid")] += 1
    for d in range(1, last + 1):
        day = date(month.year, month.month, d)
        if day > today:
            days.append({"date": day.isoformat(), "groups": None, "leads": None})
            continue
        row = {g: {"valid": counts[(day, g, "valid")], "invalid": counts[(day, g, "invalid")]} for g in GROUPS}
        for g in GROUPS:
            for k in ("valid", "invalid"):
                totals[g][k] += row[g][k]
        days.append(
            {"date": day.isoformat(), "groups": row, "leads": sum(v["valid"] + v["invalid"] for v in row.values())}
        )
    legend = {g: [SOURCE_LABELS[s] for s, grp in cfg["groups"].items() if grp == g] for g in GROUPS}
    if cfg["paid_to_campaign"]:
        legend["campaign"].insert(0, "Leads from an ad")
    return {
        "month": month.strftime("%Y-%m"),
        "label": month.strftime("%B %Y"),
        "data_through": end_day.isoformat() if end_day >= month else None,
        "groups": [{"key": g, "label": GROUP_LABELS[g], "sources": legend[g]} for g in GROUPS],
        "days": days,
        "totals": totals,
        "leads": sum(v["valid"] + v["invalid"] for v in totals.values()),
        "valid": sum(v["valid"] for v in totals.values()),
        "invalid": sum(v["invalid"] for v in totals.values()),
        "settings": cfg,
        "by_ad": sorted(
            ({"ad": k, **v, "leads": v["valid"] + v["invalid"]} for k, v in by_ad.items()), key=lambda x: -x["leads"]
        ),
        "notes": [
            "Valid / Invalid: the workspace's valid-lead rule (Settings > Lead rules), or a person's review of the lead.",
            "Unsuitable and repeat leads count as valid when they meet the rule.",
            "Leads = people who shared a usable phone number; contacts marked vendor or other are not counted.",
        ],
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
    """The owner's sheet: title band, group headings, Valid / Invalid, # Leads in green, Total, legend."""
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
    last = 2 + len(GROUPS) * 2

    def paint(r, f=None, b=False):
        for c in range(1, last + 1):
            cell = ws.cell(r, c)
            cell.border, cell.alignment = box, center
            if f:
                cell.fill = f
            if b:
                cell.font = bold

    ws.cell(1, 1, f"Daily Lead Report - Lead Source Wise ({workspace}) - {report['label']}")
    ws.merge_cells(start_row=1, end_row=1, start_column=1, end_column=last)
    paint(1, title_f, True)
    for i, g in enumerate(report["groups"]):
        c = 2 + i * 2
        ws.cell(2, c, g["label"].upper())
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
        if d["groups"] is not None:
            for i, g in enumerate(GROUPS):
                ws.cell(r, 2 + i * 2, d["groups"][g]["valid"])
                ws.cell(r, 3 + i * 2, d["groups"][g]["invalid"])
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
    for g in report["groups"]:
        r += 1
        ws.cell(r, 1, f"{g['label']}: {', '.join(g['sources']) or 'none'}")
    for n in report["notes"]:
        r += 1
        ws.cell(r, 1, n)
    if report.get("by_ad"):
        r += 2
        for c, h in enumerate(["Campaign leads by ad", "Valid", "Invalid", "# Leads"], 1):
            ws.cell(r, c, h)
        paint(r, head_f, True)
        for a in report["by_ad"]:
            r += 1
            for c, v in enumerate([a["ad"], a["valid"], a["invalid"], a["leads"]], 1):
                ws.cell(r, c, v).border = box
    ws.column_dimensions["A"].width = 13
    for c in range(2, last + 1):
        ws.column_dimensions[get_column_letter(c)].width = 11
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def email_html(report: dict) -> str:
    """The month so far as an HTML table for the daily lead email (counts only)."""
    import html

    th = "padding:3px 6px;border:1px solid #999"
    head1 = "".join(
        f"<th colspan='2' style='{th};background:#FFE699'>{html.escape(g['label'])}</th>" for g in report["groups"]
    )
    head2 = f"<th style='{th};background:#BDD7EE'>Valid</th><th style='{th};background:#BDD7EE'>Invalid</th>" * len(
        GROUPS
    )
    rows = []
    for d in report["days"]:
        if d["groups"] is None:
            continue
        cells = "".join(
            f"<td align='right' style='{th}'>{d['groups'][g][k]}</td>" for g in GROUPS for k in ("valid", "invalid")
        )
        rows.append(
            f"<tr><td style='{th}'>{date.fromisoformat(d['date']).strftime('%-d %b')}</td>{cells}"
            f"<td align='right' style='{th};background:#C6E0B4'><b>{d['leads']}</b></td></tr>"
        )
    tot = "".join(
        f"<td align='right' style='{th}'><b>{report['totals'][g][k]}</b></td>"
        for g in GROUPS
        for k in ("valid", "invalid")
    )
    rows.append(
        f"<tr><td style='{th}'><b>Total</b></td>{tot}<td align='right' style='{th};background:#C6E0B4'><b>{report['leads']}</b></td></tr>"
    )
    return (
        f"<h3 style='margin:16px 0 6px'>Lead source, {html.escape(report['label'])} so far</h3>"
        f"<table style='border-collapse:collapse;font-size:13px'><tr><th rowspan='2' style='{th};background:#BDD7EE'>Lead date</th>"
        f"{head1}<th rowspan='2' style='{th};background:#C6E0B4'># Leads</th></tr><tr>{head2}</tr>{''.join(rows)}</table>"
        f"<p style='font-size:12px;color:#555'>{' '.join(html.escape(n) for n in report['notes'][:1])} The Excel copy is attached.</p>"
    )
