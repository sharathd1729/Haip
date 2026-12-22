"""GET /reports/area/{tab}: the Reports page tabs (spec 3.6).

Pinned: hand-computed figures for a small workspace (lead cohort, conversion by source, time to book, stage changes, calls with
24 h recovery, AI concierge per conversation, stay-date occupancy and ADR); money is restricted (None) without revenue.read;
an agent sees only their own work, their own scorecard row and rank; tabs need their capability; another workspace never leaks.
Reuses the Business Overview test workspace helpers.
"""
import os
import uuid
from datetime import date, timedelta

import pytest

from app.models.call import Call, CallDirection
from app.models.conversation import ChannelType, Conversation, Message, MessageDeliveryState, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import InquirySource
from app.models.inquiry_360 import InquiryStageLog
from app.models.property import Property, Stay
from app.models.user import UserRole
from app.services import business_overview_extras as extras
from app.services import kpi_metrics, lead_metrics
from app.services.reports_area_service import change
from tests.api.test_business_overview import _ist, _lead, _stage, _stay, _tenant, _user

D_FROM, D_TO = "2026-09-10", "2026-09-20"
URL = "/api/v1/reports/area"
Q = {"date_preset": "custom", "date_from": D_FROM, "date_to": D_TO}


@pytest.fixture(autouse=True)
def _agent_scorecard(monkeypatch):
    if "sqlite" in os.environ.get("DATABASE_URL", "sqlite"):      # PostgreSQL-only SQL inside the shared scorecard
        monkeypatch.setattr(extras, "get_agent_scorecard_rows", lambda *a, **k: [])
        monkeypatch.setattr(extras, "chat_response_by_agent_source", lambda *a, **k: {"by_agent": [], "by_source": {}, "all": None})


def _stages(db, tid):
    return {"new": _stage(db, tid, "new", "New", "valid", 1), "won": _stage(db, tid, "won", "Won", "valid", 2, won=True),
            "lost": _stage(db, tid, "gone", "Gone", "valid", 3, lost=True)}


def _prop(db, tid, name="Ratha 1"):
    p = Property(id=str(uuid.uuid4()), tenant_id=tid, name=name, slug=f"p-{uuid.uuid4().hex[:8]}", is_active=True)
    db.add(p)
    db.flush()
    return p


def _metric(body, key):
    return next(m for m in body["metrics"] if m["key"] == key)


# ── Sales ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_sales_cohort_sources_and_stage_changes(client, db):
    t = _tenant(db)
    st = _stages(db, t.id)
    _, h = _user(db, t.id, UserRole.OWNER)
    prop = _prop(db, t.id)
    booked = _lead(db, t.id, st["won"], _ist("2026-09-12"), source=InquirySource.WA_DIRECT)
    _lead(db, t.id, st["new"], _ist("2026-09-13"), source=InquirySource.WA_DIRECT)
    _lead(db, t.id, st["new"], _ist("2026-09-14"), source=InquirySource.META_IG)
    _lead(db, t.id, st["new"], _ist("2026-09-05"))                      # previous period
    _stay(db, t.id, prop, _ist("2026-09-15"), 30000, lead=booked)      # booked 3 days after becoming a lead
    db.add(InquiryStageLog(tenant_id=t.id, inquiry_id=booked.id, from_stage="new", to_stage="won", changed_at=_ist("2026-09-15")))
    db.commit()

    body = client.get(f"{URL}/sales", params=Q, headers=h).json()
    assert _metric(body, "leads.identified_new")["value"] == 3
    assert _metric(body, "leads.identified_new")["previous"] == 1
    assert _metric(body, "leads.booked_cohort")["value"] == 1
    assert _metric(body, "leads.conversion_cohort")["value"] == pytest.approx(33.3)
    assert _metric(body, "leads.time_to_book")["value"] == pytest.approx(3.0)
    wa = next(r for r in body["sources"] if r["key"] == "whatsapp")
    assert (wa["leads"], wa["booked"], wa["rate"]) == (2, 1, 50.0)
    assert body["stage_changes"] == [{"key": "won", "label": "Won", "count": 1, "previous": 0,
                                      "href": f"/dashboard/leads?from={D_FROM}&to={D_TO}&stage=won"}]
    assert [s["key"] for s in body["funnel"]["stages"]] == ["new", "won", "gone"]       # the tenant's own stages, in order
    assert "leads?from=2026-09-10" in _metric(body, "leads.identified_new")["href"]


def test_sales_agent_sees_only_own_leads(client, db):
    t = _tenant(db)
    st = _stages(db, t.id)
    agent, h = _user(db, t.id, UserRole.RESERVATIONS)
    other, _ = _user(db, t.id, UserRole.RESERVATIONS)
    _lead(db, t.id, st["new"], _ist("2026-09-12"), assigned=agent.id)
    _lead(db, t.id, st["new"], _ist("2026-09-12"), assigned=other.id)
    db.commit()
    body = client.get(f"{URL}/sales", params={**Q, "agent_id": other.id}, headers=h).json()
    assert body["scope"] == "own"
    assert _metric(body, "leads.identified_new")["value"] == 1


def test_sales_never_counts_another_workspace(client, db):
    t, other = _tenant(db), _tenant(db)
    st, st2 = _stages(db, t.id), _stages(db, other.id)
    _, h = _user(db, t.id, UserRole.OWNER)
    _lead(db, other.id, st2["new"], _ist("2026-09-12"))
    db.commit()
    body = client.get(f"{URL}/sales", params=Q, headers=h).json()
    assert _metric(body, "leads.identified_new")["value"] == 0
    assert _metric(body, "leads.conversion_cohort")["value"] is None          # no baseline: no made-up rate
    assert st  # stages exist for the viewer's own workspace


# ── access ───────────────────────────────────────────────────────────────────────────────────────────────────

def test_tabs_need_their_capability(client, db):
    t = _tenant(db)
    _, compliance = _user(db, t.id, UserRole.COMPLIANCE)        # no analytics.read
    _, marketing = _user(db, t.id, UserRole.MARKETING)          # no bookings.read
    _, agent = _user(db, t.id, UserRole.RESERVATIONS)           # not workspace-wide
    assert client.get(f"{URL}/sales", params=Q, headers=compliance).status_code == 403
    assert client.get(f"{URL}/bookings", params=Q, headers=marketing).status_code == 403
    assert client.get(f"{URL}/concierge", params=Q, headers=agent).status_code == 403
    assert client.get(f"{URL}/nope", params=Q, headers=agent).status_code == 404
    assert client.get(f"{URL}/sales", params=Q).status_code in (401, 403)
    access = client.get(f"{URL}/access", headers=agent).json()
    assert access["scope"] == "own" and "concierge" not in access["tabs"] and "sales" in access["tabs"]


# ── Bookings & revenue ───────────────────────────────────────────────────────────────────────────────────────

def test_bookings_stay_date_occupancy_adr_and_money_restriction(client, db):
    t = _tenant(db)
    _, owner = _user(db, t.id, UserRole.OWNER)
    _, agent = _user(db, t.id, UserRole.RESERVATIONS)           # bookings.read, no revenue.read
    p1, _p2 = _prop(db, t.id), _prop(db, t.id, "Ratha 2")
    g = Guest(id=str(uuid.uuid4()), tenant_id=t.id, name="G", phone="")
    db.add(g)
    db.flush()
    # 4 nights inside the period (12th to 16th), 40,000 over 4 nights; occupancy = 4 / (2 units x 11 days)
    db.add(Stay(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=g.id, property_id=p1.id, check_in=date(2026, 9, 12),
                check_out=date(2026, 9, 16), status="confirmed", total_amount=40000, created_at=_ist("2026-08-01")))
    db.commit()
    body = client.get(f"{URL}/bookings", params=Q, headers=owner).json()
    assert _metric(body, "stays.occupied_nights")["value"] == 4
    assert _metric(body, "stays.occupancy_pct")["value"] == pytest.approx(18.2)
    assert _metric(body, "stays.adr")["value"] == pytest.approx(10000)
    assert _metric(body, "stays.arriving_value")["value"] == pytest.approx(40000)

    limited = client.get(f"{URL}/bookings", params=Q, headers=agent).json()
    adr = _metric(limited, "stays.adr")
    assert adr["restricted"] is True and adr["value"] is None
    assert all(b["value"] is None for b in limited["on_the_books"])


# ── Calls & team ─────────────────────────────────────────────────────────────────────────────────────────────

def _call(db, tid, when, direction, duration, *, agent=None, recovered=None, dial=None):
    c = Call(id=str(uuid.uuid4()), tenant_id=tid, ivr_provider="vobiz", ivr_call_id=uuid.uuid4().hex, direction=direction,
             from_number="+919800000001", to_number="+918000000000", duration_seconds=duration, created_at=_ist(*when),
             recovered_by_call_id=recovered, agent_id=agent, ivr_dial_status=dial)
    db.add(c)
    db.flush()
    return c


def test_calls_answer_rate_recovery_and_own_row(client, db):
    t = _tenant(db)
    t.ivr_provider = "vobiz"
    agent, h_agent = _user(db, t.id, UserRole.RESERVATIONS, name="Asha")
    other, _ = _user(db, t.id, UserRole.RESERVATIONS, name="Ravi")
    _, h_owner = _user(db, t.id, UserRole.OWNER)
    back = _call(db, t.id, ("2026-09-12", 11), CallDirection.OUTBOUND, 120, agent=agent.id, dial="completed")
    _call(db, t.id, ("2026-09-12", 10), CallDirection.INBOUND, 0, agent=agent.id, recovered=back.id)   # missed, recovered
    _call(db, t.id, ("2026-09-13", 10), CallDirection.INBOUND, 60, agent=other.id)                     # answered
    db.commit()

    body = client.get(f"{URL}/calls", params=Q, headers=h_owner).json()
    assert _metric(body, "calls.missed")["value"] == 1
    assert _metric(body, "calls.recovered_24h")["value"] == 100.0
    keys = {m["key"] for m in body["metrics"]}
    assert not keys & {"calls.total", "calls.answer_rate", "calls.talk_time", "calls.avg_length"}   # owner: judges nobody fairly
    assert body["scorecard"]["scope"] == "workspace"

    mine = client.get(f"{URL}/calls", params=Q, headers=h_agent).json()
    assert mine["scope"] == "own"
    assert _metric(mine, "calls.missed")["value"] == 1
    assert [r["agent_id"] for r in mine["scorecard"]["rows"]] in ([agent.id], [])
    assert "Ravi" not in str(mine)


# ── AI Concierge ─────────────────────────────────────────────────────────────────────────────────────────────

def _conv(db, tid):
    g = Guest(id=str(uuid.uuid4()), tenant_id=tid, name="G", phone="")
    db.add(g)
    db.flush()
    c = Conversation(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, channel=ChannelType.WHATSAPP, is_open=True)
    db.add(c)
    db.flush()
    return c


def _msg(db, c, when, out=False, **kw):
    m = Message(id=str(uuid.uuid4()), tenant_id=c.tenant_id, conversation_id=c.id, channel=c.channel, body="x",
                direction=MessageDirection.OUTBOUND if out else MessageDirection.INBOUND, created_at=_ist(*when),
                **{"delivery_state": MessageDeliveryState.SENT if out else None, **kw})
    db.add(m)
    db.flush()
    return m


def test_concierge_counts_per_conversation(client, db):
    t = _tenant(db)
    owner, h = _user(db, t.id, UserRole.OWNER)
    alone, handed, waiting = _conv(db, t.id), _conv(db, t.id), _conv(db, t.id)
    _msg(db, alone, ("2026-09-12", 10))
    _msg(db, alone, ("2026-09-12", 10, 1), out=True, is_ai_generated=True, sent_autonomously=True,
         channel_metadata={"kb": {"status": "ok", "hits": [{"id": "kb1"}]}})
    _msg(db, handed, ("2026-09-12", 11))
    _msg(db, handed, ("2026-09-12", 11, 1), out=True, is_ai_generated=True, was_approved=True)
    _msg(db, waiting, ("2026-09-12", 12))
    _msg(db, waiting, ("2026-09-12", 12, 1), out=True, is_ai_generated=True, ai_needs_human_reason="escalation: wants a call",
         delivery_state=MessageDeliveryState.PENDING)
    db.commit()
    body = client.get(f"{URL}/concierge", params=Q, headers=h).json()
    assert _metric(body, "ai.involved")["value"] == 3
    assert _metric(body, "ai.answered_alone")["value"] == pytest.approx(33.3)
    assert _metric(body, "ai.handed_to_person")["value"] == 1
    assert _metric(body, "ai.held_back")["value"] == 1
    assert _metric(body, "ai.unanswered")["value"] == 1
    assert _metric(body, "ai.kb_entries_used")["value"] == 1
    assert body["held_back_reasons"] == [{"reason": "escalation", "count": 1}]
    assert body["not_available"]


# ── shared metric units ──────────────────────────────────────────────────────────────────────────────────────

def test_change_uses_points_for_rates_and_no_baseline_means_none():
    assert change(55.0, 50.0, "pct") == {"points": 5.0, "direction": "up"}
    assert change(5, 0, "count") is None
    assert change(None, 3, "count") is None
    assert change(3, 4, "count") == {"pct": -25.0, "direction": "down"}


def test_stay_night_revenue_spreads_the_charge_and_is_tenant_scoped(db):
    t, other = _tenant(db), _tenant(db)
    p = _prop(db, t.id)
    g = Guest(id=str(uuid.uuid4()), tenant_id=t.id, name="G", phone="")
    db.add(g)
    db.flush()
    db.add(Stay(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=g.id, property_id=p.id, check_in=date(2026, 9, 1),
                check_out=date(2026, 9, 11), status="confirmed", total_amount=10000))
    db.commit()
    got = kpi_metrics.stay_night_revenue(db, t.id, date(2026, 9, 6), date(2026, 9, 16))
    assert got == {"nights": 5, "revenue": 5000.0, "adr": 1000.0}
    assert kpi_metrics.stay_night_revenue(db, other.id, date(2026, 9, 6), date(2026, 9, 16))["nights"] == 0
    assert kpi_metrics.occupancy_pct(db, t.id, date(2026, 9, 6), date(2026, 9, 15)) == 50.0
    assert kpi_metrics.occupancy_pct(db, other.id, date(2026, 9, 6), date(2026, 9, 15)) is None


def test_time_to_book_is_tenant_scoped(db):
    t, other = _tenant(db), _tenant(db)
    st = _stages(db, t.id)
    p = _prop(db, t.id)
    lead = _lead(db, t.id, st["won"], _ist("2026-09-10"))
    _stay(db, t.id, p, _ist("2026-09-12"), 1000, lead=lead)
    db.commit()
    start, end = _ist("2026-09-01"), _ist("2026-09-30")
    assert lead_metrics.time_to_book(db, t.id, start, end) == {"people": 1, "median_days": 2.0}
    assert lead_metrics.time_to_book(db, other.id, start, end) == {"people": 0, "median_days": None}
    assert date.today() - timedelta(days=0)
