"""The lead report on the workspace's own sources (lead_sources, lead_source_daily). Pinned: a lead counts once on its IST
day under the FIRST source it fits, else "Not sorted"; the default list; a client's own list (order, rules, link tags);
valid / invalid with why; who is waiting; the day's people; people without a usable phone, vendors and another workspace not
counted; settings owner/manager only, audited, checked; the preview writes nothing; the Excel opens; the email carries it."""

import io
import uuid
from datetime import UTC, date, datetime

from app.models.audit_event import AuditEvent
from app.models.conversation import ChannelType, Conversation
from app.models.inquiry import InquirySource
from app.models.lead_attribution import LeadAttribution
from app.models.user import UserRole
from app.services import lead_report_email as lre
from app.services import lead_source_daily as lsd
from app.services import lead_sources
from app.services.date_presets import IST
from tests.api.test_reports_leads import _headers, _lead, _tenant, _user

UTC = UTC


def _real(db, inq):
    from app.models.guest import Guest

    g = db.get(Guest, inq.guest_id)
    g.lead_identified_at = inq.created_at
    db.flush()
    return inq


def _ad(db, inq):
    conv = Conversation(
        id=str(uuid.uuid4()), tenant_id=inq.tenant_id, guest_id=inq.guest_id, channel=ChannelType.INSTAGRAM
    )
    db.add(conv)
    db.flush()
    db.add(
        LeadAttribution(
            tenant_id=inq.tenant_id,
            inquiry_id=inq.id,
            conversation_id=conv.id,
            guest_id=inq.guest_id,
            destination_channel="instagram",
            ad_id="ad-1",
            source_type="ad",
            first_message_at=inq.created_at,
        )
    )
    from app.models.ad_entity import AdEntity

    db.add(
        AdEntity(tenant_id=inq.tenant_id, ad_account_id="act_1", level="ad", entity_id="ad-1", name="Itineraries reel")
    )
    db.flush()


def _seed(db):
    t, other = _tenant(db), _tenant(db)
    d1, d2 = datetime(2026, 12, 3, 6, 0, tzinfo=UTC), datetime(2026, 12, 3, 20, 0, tzinfo=UTC)  # d2 = 4 Dec IST
    _real(
        db, _lead(db, t.id, phone="+919845000001", source=InquirySource.WA_DIRECT, created_at=d1, check_in="2026-12-20")
    )
    _real(db, _lead(db, t.id, phone="+919845000002", source=InquirySource.META_IG, created_at=d1))
    _ad(
        db,
        _real(
            db,
            _lead(db, t.id, phone="+919845000003", source=InquirySource.META_IG, created_at=d2, check_in="2026-12-24"),
        ),
    )
    _real(db, _lead(db, t.id, phone="+919845000004", source=InquirySource.OTA_AIRBNB, created_at=d2))
    _lead(db, t.id, phone="", source=InquirySource.META_IG, created_at=d1)  # a DM with no number: not a lead
    v = _real(db, _lead(db, t.id, phone="+919845000005", source=InquirySource.WA_DIRECT, created_at=d1))
    from app.models.guest import Guest

    db.get(Guest, v.guest_id).contact_type = "vendor"  # marked not a lead
    _real(db, _lead(db, other.id, phone="+919845000006", source=InquirySource.WA_DIRECT, created_at=d1))
    db.flush()
    return t, other


def test_month_table_by_source_day_and_validity(db):
    t, _ = _seed(db)
    r = lsd.build(db, t, date(2026, 12, 1), today=date(2026, 12, 10))
    assert [s["name"] for s in r["sources"]] == [
        "Campaign",
        "Meta lead form",
        "Google Ads",
        "Calls",
        "Social media",
        "WhatsApp",
        "Website",
        "Not sorted",
    ]
    by = {d["date"]: d for d in r["days"]}
    assert by["2026-12-03"]["cells"]["whatsapp"] == {"valid": 1, "invalid": 0}
    assert by["2026-12-03"]["cells"]["social_media"] == {"valid": 0, "invalid": 1}
    assert by["2026-12-04"]["cells"]["campaign"] == {"valid": 1, "invalid": 0}  # the Instagram ad lead
    assert by["2026-12-04"]["cells"]["_other"] == {
        "valid": 0,
        "invalid": 1,
    }  # Airbnb: no source of theirs, never hidden
    assert by["2026-12-03"]["leads"] == 2 and by["2026-12-05"]["leads"] == 0
    assert by["2026-12-11"]["cells"] is None  # after today
    assert (r["leads"], r["valid"], r["invalid"]) == (4, 2, 2)
    assert r["by_ad"] == [{"ad": "Itineraries reel", "valid": 1, "invalid": 0, "booked": 0, "leads": 1}]
    from openpyxl import load_workbook

    ws = load_workbook(io.BytesIO(lsd.to_xlsx(r, "Demo"))).active
    assert ws["B2"].value == "CAMPAIGN" and ws["R3"].value == "# Leads" and ws["A35"].value == "Total"


def test_the_client_list_decides_and_the_first_source_wins(db):
    t, _ = _seed(db)
    t.brand_config = {
        "reports": {
            "lead_source": {
                "sources": [
                    {"key": "ig", "name": "Instagram", "rules": ["social"]},
                    {"key": "campaign", "name": "Campaign", "rules": ["ad"]},
                    {"key": "portals", "name": "Portals", "rules": ["airbnb", "booking_com"]},
                ]
            }
        }
    }
    r = lsd.build(db, t, date(2026, 12, 1), today=date(2026, 12, 10))
    assert {k: sum(v.values()) for k, v in r["totals"].items()} == {
        "ig": 2,
        "campaign": 0,
        "portals": 1,
        "_other": 1,
    }  # the ad lead is Instagram first; WhatsApp is not listed


def test_rules_lead_form_google_click_and_link_tag():
    fact = {
        "source": "website",
        "ad": False,
        "lead_form": False,
        "google_click": True,
        "utm_source": "justdial",
        "utm_medium": "",
    }
    sources = lead_sources.clean(
        [{"name": "Justdial", "rules": ["tag:JustDial"]}, {"name": "Google Ads", "rules": ["google_click"]}]
    )
    assert [s["key"] for s in sources] == ["justdial", "google_ads"]
    assert lead_sources.place(sources, fact) == "justdial"
    assert lead_sources.place(sources[1:], fact) == "google_ads"
    assert lead_sources.place(sources, None) == lead_sources.OTHER
    cpc = {**fact, "google_click": False, "utm_source": "google", "utm_medium": "cpc"}
    assert lead_sources.place(lead_sources.DEFAULT_SOURCES, cpc) == "google_ads"
    form = {**fact, "google_click": False, "source": "meta_ig", "lead_form": True}
    assert lead_sources.place(lead_sources.DEFAULT_SOURCES, form) == "meta_lead_form"


def test_summary_says_how_many_why_invalid_who_waits_and_where_from(db):
    t, _ = _seed(db)
    from app.models.guest import Guest

    db.add(
        Guest(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            name="Missed",
            phone="+919845000099",
            lead_hold="missed",
            lead_held_at=datetime(2026, 12, 4, 6, 0, tzinfo=UTC),
        )
    )
    db.flush()
    r = lsd.summary(db, t, date(2026, 12, 4), date(2026, 12, 4))
    assert (r["total"], r["valid"], r["invalid"], r["previous"]["total"]) == (2, 1, 1, 2)
    assert r["reasons"] == [{"why": "No travel date yet", "count": 1}]
    assert r["waiting"] == 2 and r["attended"] == 0 and r["missed_not_counted"] == 1
    src = {s["key"]: s for s in r["sources"]}
    assert (src["campaign"]["total"], src["campaign"]["valid"]) == (1, 1) and src["whatsapp"]["total"] == 0
    assert src["whatsapp"]["trend"][2] == {"date": "2026-12-03", "valid": 1, "invalid": 0}
    assert r["month_days"][3] == {"date": "2026-12-04", "valid": 1, "invalid": 1}


def test_day_detail_names_the_ad_the_reason_and_who_replied(db):
    from app.models.conversation import Message, MessageDirection
    from app.models.inquiry import Inquiry

    t, _ = _seed(db)
    asha = _user(db, t.id, UserRole.CONCIERGE, "Asha")
    d = lsd.day_detail(db, t, date(2026, 12, 4))
    ad = next(x for x in d["leads"] if x["source"] == "campaign")
    assert ad["detail"] == "Itineraries reel" and ad["valid"] and ad["reply_minutes"] is None
    conv = db.query(Conversation).filter_by(tenant_id=t.id, guest_id=ad["guest_id"]).one()
    db.get(Inquiry, ad["inquiry_id"]).assigned_to = asha.id
    db.add(
        Message(
            id=str(uuid.uuid4()),
            tenant_id=t.id,
            conversation_id=conv.id,
            direction=MessageDirection.OUTBOUND,
            channel=ChannelType.INSTAGRAM,
            body="Hello",
            sender_id=asha.id,
            sender_kind="human",
            created_at=datetime(2026, 12, 3, 20, 4, tzinfo=UTC),
        )
    )
    db.flush()
    ad = next(x for x in lsd.day_detail(db, t, date(2026, 12, 4))["leads"] if x["source"] == "campaign")
    assert (ad["owner"], ad["reply_minutes"]) == ("Asha", 4)
    other = next(x for x in d["leads"] if x["source"] == "_other")
    assert other["why"] == "No travel date yet" and other["source_name"] == "Not sorted"


def test_endpoints_owner_only_cross_tenant_checked_and_audited(client, db):
    t, other = _seed(db)
    owner, agent = _user(db, t.id, UserRole.OWNER, "Owner"), _user(db, t.id, UserRole.CONCIERGE)
    other_owner = _user(db, other.id, UserRole.OWNER, "O2")
    db.commit()
    base = "/api/v1/reports/lead-source-daily"
    month = f"{base}?month=2026-12"
    assert client.get(month, headers=_headers(owner)).json()["leads"] == 4
    assert client.get(month, headers=_headers(other_owner)).json()["leads"] == 1
    for url in (base, f"{base}/day?date=2026-12-04", f"{base}/settings", "/api/v1/reports/leads"):
        assert client.get(url, headers=_headers(agent)).status_code == 403, url
    assert client.get(f"{base}/day?date=2026-12-04", headers=_headers(owner)).json()["total"] == 2
    assert (
        client.get("/api/v1/reports/leads?from=2026-12-03&to=2026-12-04", headers=_headers(owner)).json()["total"] == 4
    )
    assert client.get("/api/v1/reports/leads?from=2026-01-01&to=2026-12-04", headers=_headers(owner)).status_code == 422
    assert client.get(f"{base}.xlsx?month=2026-12", headers=_headers(owner)).content[:2] == b"PK"
    mine = [{"name": "Portals", "rules": ["airbnb"]}]
    for bad in (
        [],
        mine * 2,
        [{"name": "X", "rules": ["nope"]}],
        [{"name": "X", "rules": []}],
        [{"name": "Not sorted", "rules": ["ad"]}],
    ):
        assert client.put(f"{base}/settings", headers=_headers(owner), json={"sources": bad}).status_code == 422, bad
    assert client.put(f"{base}/settings", headers=_headers(agent), json={"sources": mine}).status_code == 403
    p = client.post(f"{base}/preview", headers=_headers(owner), json={"sources": mine}).json()
    assert p["sources"][0]["key"] == "portals" and "not_sorted" in p
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="reports.lead_source_changed").count() == 0
    saved = client.put(f"{base}/settings", headers=_headers(owner), json={"sources": mine}).json()
    assert [s["name"] for s in saved["sources"]] == ["Portals"]
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="reports.lead_source_changed").count() == 1
    theirs = client.get(f"{base}/settings", headers=_headers(other_owner)).json()
    assert theirs["sources"][0]["name"] == "Campaign"
    assert client.get(f"{base}?month=Dec", headers=_headers(owner)).status_code == 422


def test_daily_email_carries_the_table_and_the_excel(db):
    t, _ = _seed(db)
    t.brand_config = {"reports": {"daily_lead_email": {"enabled": True, "hour": 11, "minute": 0}}}
    _user(db, t.id, UserRole.OWNER, "Owner")
    db.commit()
    mails = []
    out = lre.tick(db, t, now=datetime(2026, 12, 5, 11, 0, tzinfo=IST), sender=lambda **kw: mails.append(kw) or True)
    assert out["status"] == "sent" and len(mails) == 1
    m = mails[0]
    assert (
        "Lead source, December 2026 so far" in m["html"]
        and m["attachments"][0]["filename"] == "lead-source-2026-12.xlsx"
    )
    assert "4 leads, 2 valid, 2 invalid" in m["text"]
