"""Contact type on the person + contact progress + the Leads saved views (Leads restructure, spec 3.3; migration 225).

Pinned: a person sets the contact type through an audited endpoint (leads.write; read_only 403; another workspace 404); HAIP
only suggests a type from signals it already has and never writes it; partner / vendor / other people leave the lead metrics,
the work queue and the default Leads list (a travel agent stays); contact progress follows the one contact rule (the AI's own
replies are not contact); the New / Booked / Partners views pick the right cards; vendors / other leave every Leads view,
report and dashboard count; a shop's welcome auto-reply is suggested as a vendor (a placeholder like "[template]" is not).
"""
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

from app.models.audit_event import AuditEvent
from app.models.call import Call, CallDirection
from app.models.conversation import ChannelType, Conversation, Message
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.models.pipeline_stage import PipelineStage
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.models.user import UserRole
from app.services import contact_progress, contact_types, kpi_metrics, lead_metrics, work_queue_service as wq
from tests.api.test_reports_leads import _headers, _tenant, _user

NOW = datetime.now(timezone.utc)


@pytest.fixture(autouse=True)
def _fresh_now():
    global NOW
    NOW = datetime.now(timezone.utc)


def _person(db, tid, name, contact_type=None, lead_type="guest", minutes_ago=30, stage_id=None, owner=None):
    g = Guest(id=str(uuid.uuid4()), tenant_id=tid, name=name, phone=f"+9196{uuid.uuid4().int % 10**8:08d}",
              lead_identified_at=NOW - timedelta(minutes=minutes_ago), first_touch_channel="whatsapp",
              contact_type=contact_type, created_at=NOW - timedelta(days=1))
    db.add(g); db.flush()
    inq = Inquiry(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, stage=InquiryStage.NEW, source=InquirySource.WA_DIRECT,
                  lead_type=lead_type, stage_id=stage_id, assigned_to=owner.id if owner else None,
                  created_at=NOW - timedelta(minutes=minutes_ago))
    db.add(inq); db.flush()
    return g, inq


def _conv(db, tid, g):
    c = Conversation(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, channel=ChannelType.WHATSAPP, is_open=True)
    db.add(c); db.flush(); return c


def _msg(db, tid, conv, direction, minutes_ago, **kw):
    db.add(Message(id=str(uuid.uuid4()), tenant_id=tid, conversation_id=conv.id, direction=direction, channel=conv.channel,
                   body="Is it free on Saturday?", created_at=NOW - timedelta(minutes=minutes_ago), **kw))
    db.flush()


def _call(db, tid, g, direction, status, minutes_ago=5, duration=60):
    db.add(Call(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, ivr_provider="vobiz", ivr_call_id=f"c-{uuid.uuid4().hex[:8]}",
                direction=direction, from_number=g.phone, to_number="+918000000000", duration_seconds=duration,
                ivr_dial_status=status, created_at=NOW - timedelta(minutes=minutes_ago)))
    db.flush()


# ── a person sets it, audited; HAIP only suggests ─────────────────────────────────────────────────────────────

def test_staff_set_the_contact_type_audited_and_the_suggestion_is_never_applied(client, db):
    t = _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    g, inq = _person(db, t.id, "Creator", lead_type="partner")
    db.commit()
    h = _headers(owner)

    detail = client.get(f"/api/v1/leads/{inq.id}", headers=h).json()
    assert detail["contact_type"] == "guest"                                     # the suggestion is not written
    assert detail["contact_type_suggestion"]["type"] == "partner_collab"
    db.refresh(g)
    assert g.contact_type is None

    r = client.put(f"/api/v1/leads/{inq.id}/contact-type", headers=h, json={"contact_type": "partner_collab"})
    assert r.status_code == 200, r.text
    assert r.json() == {"contact_type": "partner_collab", "contact_type_suggestion": None, "contact_type_ai": None}
    ev = db.query(AuditEvent).filter_by(tenant_id=t.id, target_id=g.id, action="guest.contact_type_changed").one()
    assert ev.payload == {"before": "guest", "after": "partner_collab"}
    assert client.put(f"/api/v1/leads/{inq.id}/contact-type", headers=h, json={"contact_type": "vip"}).status_code == 422


def test_a_dismissed_suggestion_stays_away(client, db):
    t = _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    collab = PipelineStage(id=str(uuid.uuid4()), tenant_id=t.id, key="collaboration_engagement", label="Collab", order=9,
                           category="marketing")
    db.add(collab); db.flush()
    g, inq = _person(db, t.id, "In collab stage", stage_id=collab.id)
    db.commit()
    assert contact_types.suggestion(db, t.id, g)["type"] == "partner_collab"
    r = client.post(f"/api/v1/leads/{inq.id}/contact-type/dismiss", headers=_headers(owner), json={"contact_type": "partner_collab"})
    assert r.status_code == 200 and r.json()["contact_type_suggestion"] is None
    db.refresh(g)
    assert g.contact_type is None and g.contact_type_dismissed == "partner_collab"


def test_read_only_is_refused_and_another_workspace_is_not_found(client, db):
    t, other = _tenant(db), _tenant(db)
    ro, owner = _user(db, t.id, UserRole.READ_ONLY), _user(db, t.id, UserRole.OWNER)
    _, mine = _person(db, t.id, "Mine")
    theirs_guest, theirs = _person(db, other.id, "Elsewhere")
    db.commit()
    body = {"contact_type": "vendor"}
    assert client.put(f"/api/v1/leads/{mine.id}/contact-type", headers=_headers(ro), json=body).status_code == 403
    assert client.post(f"/api/v1/leads/{mine.id}/contact-type/dismiss", headers=_headers(ro), json=body).status_code == 403
    assert client.put(f"/api/v1/leads/{theirs.id}/contact-type", headers=_headers(owner), json=body).status_code == 404
    assert client.post(f"/api/v1/leads/{theirs.id}/contact-type/dismiss", headers=_headers(owner), json=body).status_code == 404
    db.refresh(theirs_guest)
    assert theirs_guest.contact_type is None


# ── only guests and travel agents are sales ───────────────────────────────────────────────────────────────────

def test_partners_vendors_and_others_leave_lead_metrics_and_the_work_queue(db):
    t, other = _tenant(db), _tenant(db)
    _person(db, t.id, "Guest")
    _person(db, t.id, "Agent", contact_type="travel_agent")
    _person(db, t.id, "Creator", contact_type="partner_collab")
    _person(db, t.id, "Seller", contact_type="vendor")
    _person(db, t.id, "Cousin", contact_type="other")
    _person(db, other.id, "Elsewhere")
    db.commit()
    start, end = NOW - timedelta(days=1), NOW + timedelta(minutes=1)
    assert lead_metrics.count_new_leads(db, t.id, start, end) == 2
    assert kpi_metrics.count_leads(db, t.id, start, end) == 2
    tenant = db.query(Tenant).filter_by(id=t.id).one()
    titles = {i["title"] for i in wq.build(db, tenant, scope_user_id=None)["items"] if i["kind"] == "new_lead"}
    assert titles == {"Guest", "Agent"}


def test_a_missed_call_from_a_vendor_is_not_a_callback(db):
    t = _tenant(db)
    seller, _ = _person(db, t.id, "Seller", contact_type="vendor")
    guest, _ = _person(db, t.id, "Guest")
    _call(db, t.id, seller, CallDirection.INBOUND, "no-answer", minutes_ago=20, duration=0)
    _call(db, t.id, guest, CallDirection.INBOUND, "no-answer", minutes_ago=20, duration=0)
    db.commit()
    tenant = db.query(Tenant).filter_by(id=t.id).one()
    callers = {i["guest_id"] for i in wq.build(db, tenant, scope_user_id=None)["items"] if i["kind"] == "callback"}
    assert seller.id not in callers and guest.id in callers


# ── contact progress (system-set) ─────────────────────────────────────────────────────────────────────────────

def test_contact_progress_follows_the_one_contact_rule(db):
    t, other = _tenant(db), _tenant(db)
    new, _ = _person(db, t.id, "New")
    bot_only, _ = _person(db, t.id, "Bot only")
    _msg(db, t.id, _conv(db, t.id, bot_only), "outbound", 5, sent_autonomously=True, is_ai_generated=True)
    tried, _ = _person(db, t.id, "Tried")
    _call(db, t.id, tried, CallDirection.OUTBOUND, "no-answer", duration=0)
    texted, _ = _person(db, t.id, "Texted, no reply")
    _msg(db, t.id, _conv(db, t.id, texted), "outbound", 5)
    talked, _ = _person(db, t.id, "Answered")
    _call(db, t.id, talked, CallDirection.OUTBOUND, "completed", duration=120)
    chat, _ = _person(db, t.id, "Chatting")
    c = _conv(db, t.id, chat)
    _msg(db, t.id, c, "inbound", 10)
    _msg(db, t.id, c, "outbound", 5)
    gone, _ = _person(db, t.id, "Unreachable")
    for m in (30, 20, 10):
        _call(db, t.id, gone, CallDirection.OUTBOUND, "no-answer", minutes_ago=m, duration=0)
    theirs, _ = _person(db, other.id, "Elsewhere")
    _call(db, other.id, theirs, CallDirection.OUTBOUND, "completed", duration=120)
    db.commit()

    got = contact_progress.for_guest_rows(db, t.id, [new, bot_only, tried, texted, talked, chat, gone, theirs])
    assert got == {new.id: "new", bot_only.id: "new", tried.id: "tried", texted.id: "tried", talked.id: "in_touch",
                   chat.id: "in_touch", gone.id: "unreachable", theirs.id: "new"}   # another workspace's call never counts


# ── the Leads saved views ─────────────────────────────────────────────────────────────────────────────────────

def test_the_leads_views(client, db):
    t, other = _tenant(db), _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    won = PipelineStage(id=str(uuid.uuid4()), tenant_id=t.id, key="sold", label="Sold", order=5, is_closed_won=True)
    rnr = PipelineStage(id=str(uuid.uuid4()), tenant_id=t.id, key="rnr", label="RNR", order=2, category="invalid")
    db.add_all([won, rnr]); db.flush()
    _person(db, t.id, "Junk", stage_id=rnr.id)
    _person(db, t.id, "Fresh")
    called, _ = _person(db, t.id, "Called")
    _call(db, t.id, called, CallDirection.OUTBOUND, "completed", duration=90)
    _person(db, t.id, "Sold one", stage_id=won.id)
    stayed, _ = _person(db, t.id, "Stayed")
    prop = Property(id=str(uuid.uuid4()), tenant_id=t.id, name="Villa", slug=f"villa-{uuid.uuid4().hex[:6]}", type="villa")
    db.add(prop); db.flush()
    db.add(Stay(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=stayed.id, property_id=prop.id, status="checked_out",
                check_in=date(2026, 10, 1), check_out=date(2026, 10, 3)))
    _person(db, t.id, "Creator", contact_type="partner_collab")
    _person(db, t.id, "Pitch", lead_type="vendor")
    _person(db, t.id, "Shop", contact_type="vendor")
    _person(db, t.id, "Wrong number", contact_type="other")
    _person(db, other.id, "Elsewhere", contact_type="vendor")
    db.commit()
    h = _headers(owner)

    def names(qs):
        r = client.get(f"/api/v1/leads?{qs}", headers=h)
        assert r.status_code == 200, r.text
        return {c["display_name"] for c in r.json()["leads"]}

    default = names("")
    assert "Creator" not in default and "Pitch" not in default and {"Fresh", "Called"} <= default
    assert names("view=business") == {"Creator"}                     # partners only
    hidden = {"Pitch", "Shop", "Wrong number"}                          # vendors / other: in no Leads view at all
    for qs in ("", "people=all", "view=business", "view=new", "view=booked&people=all", "stage=board", "lead_type=vendor"):
        assert not hidden & names(qs), qs
    assert names("view=booked&people=all") == {"Sold one", "Stayed"}
    assert "Fresh" in names("view=new") and "Called" not in names("view=new")
    cards = {c["display_name"]: c for c in client.get("/api/v1/leads", headers=h).json()["leads"]}
    assert cards["Called"]["contact_progress"] == "in_touch" and cards["Fresh"]["contact_progress"] == "new"
    assert client.get("/api/v1/leads?view=hot", headers=h).status_code == 422
    board = names("stage=board")                                       # the phone's "every board stage" list
    assert "Sold one" in board and "Junk" not in board


def test_new_not_attended_counts_an_agents_call_but_not_a_guests_missed_call(client, db):
    """Owner rule (14 Dec 2026): the Leads "New, not attended" list. An agent who called has attended the lead even when the
    guest did not pick up; a guest who called and got no answer has not been attended."""
    t = _tenant(db)
    owner = _user(db, t.id, UserRole.OWNER)
    _person(db, t.id, "Fresh")
    tried, _ = _person(db, t.id, "Tried")
    _call(db, t.id, tried, CallDirection.OUTBOUND, "no-answer", duration=0)        # the agent called, nobody picked up
    missed, _ = _person(db, t.id, "Missed")
    _call(db, t.id, missed, CallDirection.INBOUND, "no-answer", duration=0)        # the guest called, nobody answered
    db.commit()
    r = client.get("/api/v1/leads?view=new", headers=_headers(owner))
    assert r.status_code == 200, r.text
    assert {c["display_name"] for c in r.json()["leads"]} == {"Fresh", "Missed"}
    # The stage columns ask for everyone else, so each person shows once (owner, 14 Dec 2026: New is its own board column).
    r = client.get("/api/v1/leads?view=attended", headers=_headers(owner))
    assert r.status_code == 200, r.text
    assert {c["display_name"] for c in r.json()["leads"]} == {"Tried"}


# ── a shop's auto-reply is a vendor; reports and dashboards never count one ──────────────────────────────────

RAJBANNI = ("Hello! \U0001f44b Welcome to Rajbanni Textile Hub.\n\nWomen's wear sabhi variety available hai:\n- Sarees\n- Kurtis & Sets\n\n"
            "All India Delivery | Wholesale Prices\n\nWhatsApp for enquiry: +91-99748 05558\n\n1000+ resellers trust us.\n\n"
            "Reply karein ya \"Hi\" likhein - Team will contact you soon!")


def test_a_shop_welcome_text_is_suggested_as_vendor_even_with_trade_words(db):
    from app.models.conversation import MessageDirection
    from app.services import lead_auto_create

    t = _tenant(db)
    shop, _ = _person(db, t.id, "Rajbanni", lead_type="b2b")            # "resellers" once made it B2B -> travel agent
    conv = _conv(db, t.id, shop)
    db.add(Message(id=str(uuid.uuid4()), tenant_id=t.id, conversation_id=conv.id, direction=MessageDirection.INBOUND,
                   channel=conv.channel, body=RAJBANNI, created_at=NOW - timedelta(minutes=9)))
    db.add(Message(id=str(uuid.uuid4()), tenant_id=t.id, conversation_id=conv.id, direction=MessageDirection.INBOUND,
                   channel=conv.channel, body="[template]", created_at=NOW - timedelta(minutes=8)))
    db.commit()
    assert contact_types.suggestion(db, t.id, shop)["type"] == "vendor"   # the "[template]" after it is skipped
    assert lead_auto_create.lead_type_for_message(RAJBANNI) == "vendor"   # a new chat like this starts as a vendor


def test_an_instagram_template_placeholder_alone_never_makes_a_guest_a_vendor(db):
    from app.models.conversation import MessageDirection

    t = _tenant(db)
    g, _ = _person(db, t.id, "Real guest")
    conv = _conv(db, t.id, g)
    _msg(db, t.id, conv, MessageDirection.INBOUND, 10)                  # "Is it free on Saturday?"
    db.add(Message(id=str(uuid.uuid4()), tenant_id=t.id, conversation_id=conv.id, direction=MessageDirection.INBOUND,
                   channel=conv.channel, body="[template]", created_at=NOW - timedelta(minutes=5)))
    db.commit()
    assert contact_types.suggestion(db, t.id, g) is None


def test_reports_and_dashboards_never_count_a_vendor(db):
    from app.services import lead_report_service, leads_service

    t = _tenant(db)
    valid = PipelineStage(id=str(uuid.uuid4()), tenant_id=t.id, key="active", label="Active", order=1, category="valid")
    db.add(valid); db.flush()
    _person(db, t.id, "Guest", stage_id=valid.id)
    _person(db, t.id, "Shop", contact_type="vendor", stage_id=valid.id)
    _person(db, t.id, "Pitch", lead_type="vendor", stage_id=valid.id)
    db.commit()
    lo, hi = NOW - timedelta(days=1), NOW + timedelta(minutes=1)
    assert kpi_metrics.count_leads(db, t.id, lo, hi) == 1
    assert sum(r["total_leads"] for r in leads_service.get_source_breakdown(db, t.id)) == 1
    assert sum(r["total_leads"] for r in leads_service.get_daily_lead_funnel(db, t.id, lo, hi)) == 1
    report = lead_report_service.build_lead_report(db, t.id, lead_report_service.LeadFilters(lead_types=["guest", "vendor"]),
                                                   ["name"])
    assert report.total == 1


def test_real_lead_sql_is_per_workspace(db):
    t, other = _tenant(db), _tenant(db)
    _person(db, other.id, "Their vendor", contact_type="vendor")
    mine, _ = _person(db, t.id, "Mine")
    db.commit()
    rows = db.query(Inquiry.guest_id).filter(Inquiry.tenant_id == t.id, *contact_types.real_lead_sql(t.id)).all()
    assert [r[0] for r in rows] == [mine.id]
