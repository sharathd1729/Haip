"""Daily lead report, lead-source wise (lead_source_daily, 16 Dec 2026). Pinned: leads per IST day (a lead created at 20:00
UTC belongs to the next IST day), Campaign / Portals / Organic / Social media by the source's group, a lead from an ad is
Campaign, Valid by the workspace's rule, people without a usable phone / vendors / another workspace not counted, days after
today empty; settings owner/manager only, audited, checked; the Excel opens; the daily email carries the table + the file."""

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


def test_month_table_groups_days_and_validity(db):
    t, _ = _seed(db)
    r = lsd.build(db, t, date(2026, 12, 1), today=date(2026, 12, 10))
    by = {d["date"]: d for d in r["days"]}
    assert by["2026-12-03"]["groups"]["organic"] == {"valid": 1, "invalid": 0}
    assert by["2026-12-03"]["groups"]["social"] == {"valid": 0, "invalid": 1}
    assert by["2026-12-04"]["groups"]["campaign"] == {"valid": 1, "invalid": 0}  # the Instagram ad lead
    assert by["2026-12-04"]["groups"]["portals"] == {"valid": 0, "invalid": 1}
    assert by["2026-12-03"]["leads"] == 2 and by["2026-12-05"]["leads"] == 0
    assert by["2026-12-11"]["groups"] is None  # after today
    assert (r["leads"], r["valid"], r["invalid"]) == (4, 2, 2)
    assert "Leads from an ad" in r["groups"][0]["sources"]
    assert r["by_ad"] == [{"ad": "Itineraries reel", "valid": 1, "invalid": 0, "leads": 1}]
    xlsx = lsd.to_xlsx(r, "Demo")
    from openpyxl import load_workbook

    ws = load_workbook(io.BytesIO(xlsx)).active
    assert ws["B2"].value == "CAMPAIGN" and ws["J3"].value == "# Leads" and ws["A35"].value == "Total"


def test_groups_follow_the_workspace_settings(db):
    t, _ = _seed(db)
    t.brand_config = {"reports": {"lead_source": {"groups": {"meta_ig": "campaign"}, "paid_to_campaign": False}}}
    r = lsd.build(db, t, date(2026, 12, 1), today=date(2026, 12, 10))
    assert r["totals"]["campaign"] == {"valid": 1, "invalid": 1} and r["totals"]["social"] == {"valid": 0, "invalid": 0}


def test_endpoints_owner_only_cross_tenant_and_audited(client, db):
    t, other = _seed(db)
    owner, agent = _user(db, t.id, UserRole.OWNER, "Owner"), _user(db, t.id, UserRole.CONCIERGE)
    other_owner = _user(db, other.id, UserRole.OWNER, "O2")
    db.commit()
    r = client.get("/api/v1/reports/lead-source-daily?month=2026-12", headers=_headers(owner))
    assert r.status_code == 200 and r.json()["leads"] == 4
    assert (
        client.get("/api/v1/reports/lead-source-daily?month=2026-12", headers=_headers(other_owner)).json()["leads"]
        == 1
    )
    assert client.get("/api/v1/reports/lead-source-daily", headers=_headers(agent)).status_code == 403
    x = client.get("/api/v1/reports/lead-source-daily.xlsx?month=2026-12", headers=_headers(owner))
    assert x.status_code == 200 and x.content[:2] == b"PK"
    assert (
        client.put(
            "/api/v1/reports/lead-source-daily/settings", headers=_headers(agent), json={"paid_to_campaign": False}
        ).status_code
        == 403
    )
    assert (
        client.put(
            "/api/v1/reports/lead-source-daily/settings", headers=_headers(owner), json={"groups": {"nope": "organic"}}
        ).status_code
        == 422
    )
    assert (
        client.put(
            "/api/v1/reports/lead-source-daily/settings",
            headers=_headers(owner),
            json={"groups": {"meta_ig": "elsewhere"}},
        ).status_code
        == 422
    )
    s = client.put(
        "/api/v1/reports/lead-source-daily/settings",
        headers=_headers(owner),
        json={"groups": {"wa_direct": "campaign"}},
    )
    assert s.status_code == 200 and s.json()["groups"]["wa_direct"] == "campaign"
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="reports.lead_source_changed").count() == 1
    assert (
        client.get("/api/v1/reports/lead-source-daily/settings", headers=_headers(other_owner)).json()["groups"][
            "wa_direct"
        ]
        == "organic"
    )
    assert client.get("/api/v1/reports/lead-source-daily?month=Dec", headers=_headers(owner)).status_code == 422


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
