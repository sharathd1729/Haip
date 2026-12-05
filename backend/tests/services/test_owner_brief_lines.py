"""The owner brief's short lines and its delivery (spec 3.6, Dec 2026).

Pinned: the normal range (median of the same weekday in the 4 weeks before +/- 1.5 x MAD) and when it flags; each line follows
the reader's capabilities (no money without revenue.read, no line at all without its read capability); another workspace never
counts; delivery prefs are validated and audited; WhatsApp goes only as the approved template, and a missing template is the
"template_needed" state recorded on the person (email still goes); the settings endpoints are self-service for owners and
managers, the template draft needs settings.manage and lands in the caller's own workspace only.
"""
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch

from app.api.v1.endpoints.messaging import TemplateCategory, TemplateStatus, WATemplate
from app.models.guest import Guest
from app.models.user import User, UserRole
from app.services import owner_brief_delivery as delivery
from app.services import owner_brief_lines as obl
from app.services.date_presets import IST
from tests.api.test_business_overview import _tenant, _user

NOW = datetime.now(IST).replace(hour=8, minute=0, second=0, microsecond=0)        # the morning brief: yesterday
YDAY = (NOW - timedelta(days=1)).replace(hour=12).astimezone(UTC)
ALL = {"leads.read", "calls.read", "bookings.read", "revenue.read", "marketing.read"}


def _leads(db, tid, when, n):
    for _ in range(n):
        db.add(Guest(id=str(uuid.uuid4()), tenant_id=tid, name="L", phone=f"+9198{uuid.uuid4().int % 10**8:08d}",
                     lead_identified_at=when, lead_identified_via="whatsapp"))
    db.flush()


def _line(lines, key):
    return next((ln for ln in lines if ln["key"] == key), None)


# ── the normal range ──────────────────────────────────────────────────────────────────────────────────────────

def test_band_and_flag():
    assert obl.band([2, 3, None]) is None                         # fewer than 3 usable weeks: no judgement
    assert obl.band([2, 3, 4, 3]) == (2.0, 4.0)                   # median 3, MAD 0.5 -> spread max(0.75, 1) = 1
    assert obl.flag(9, [2, 3, 4, 3]) == "high" and obl.flag(0, [2, 3, 4, 3]) == "low" and obl.flag(4, [2, 3, 4, 3]) is None
    lo, hi = obl.band([10000, 10000, 10000], money=True)          # money: at least 20% of the median
    assert (lo, hi) == (8000.0, 12000.0)


# ── the lines ────────────────────────────────────────────────────────────────────────────────────────────────

def test_leads_line_compares_with_last_week_and_flags_an_unusual_day(db):
    t, other = _tenant(db), _tenant(db)
    _leads(db, t.id, YDAY, 9)
    for k, n in ((1, 2), (2, 3), (3, 2), (4, 3)):
        _leads(db, t.id, YDAY - timedelta(weeks=k), n)
    _leads(db, other.id, YDAY, 50)                                # another workspace
    db.commit()
    lines = obl.build(db, t, kind="morning", now=NOW, caps={"leads.read"})
    assert [ln["key"] for ln in lines] == ["leads"]               # only what the reader may see
    ln = lines[0]
    weekday = f"{(NOW - timedelta(days=1)):%A}"
    assert ln["text"] == f"9 new leads (last {weekday}: 2)"
    assert ln["flag"] == "high" and ln["good"] is True and ln["note"].startswith(f"Higher than a normal {weekday}")
    day = (NOW - timedelta(days=1)).date().isoformat()
    assert ln["href"] == f"/dashboard/leads?from={day}&to={day}"


def test_a_normal_day_has_no_flag_and_money_needs_revenue_read(db):
    t = _tenant(db)
    for k in range(5):
        _leads(db, t.id, YDAY - timedelta(weeks=k), 3)
    db.commit()
    lines = obl.build(db, t, kind="morning", now=NOW, caps={"leads.read", "bookings.read"})
    assert _line(lines, "leads")["flag"] is None and _line(lines, "leads")["note"] is None
    assert _line(lines, "money") is None and "₹" not in " ".join(ln["text"] for ln in lines)
    assert _line(lines, "stays")["text"].startswith("Today: 0 checking in")


# ── delivery settings ─────────────────────────────────────────────────────────────────────────────────────────

def test_prefs_validate_and_audit(db):
    t = _tenant(db)
    u, _ = _user(db, t.id, UserRole.OWNER)
    assert delivery.channel(u) == "email" and delivery.wants(u, "evening")
    try:
        delivery.update(db, u, {"channel": "whatsapp"})
        raise AssertionError("WhatsApp without a phone must be refused")
    except ValueError as exc:
        assert "phone" in str(exc)
    u.phone = "+919812345678"
    out = delivery.update(db, u, {"channel": "both", "evening": False})
    assert out["channel"] == "both" and out["evening"] is False and out["morning"] is True
    assert not delivery.wants(u, "evening") and delivery.by_whatsapp(u) and delivery.by_email(u)
    assert u.notification_prefs[delivery.OPT_IN]                  # choosing WhatsApp is recorded as consent
    from app.models.audit_event import AuditEvent
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="notifications.owner_brief_changed").count() == 1


def test_whatsapp_waits_for_the_template_then_sends_it(db):
    t = _tenant(db)
    u, _ = _user(db, t.id, UserRole.OWNER)
    u.phone = "+919812345678"
    db.commit()
    brief = {"kind": "morning", "day_label": "Tue, 20 Oct", "lines": [{"label": "Leads", "text": "3 new leads"}]}
    with patch("app.services.lead_alert_sender.wa_credentials", return_value=("pnid", "tok")):
        assert delivery.whatsapp_state(db, u)[0] == "template_needed"
        assert delivery.send_whatsapp(db, u, brief, "Ratha") == "template_needed"
        assert u.notification_prefs[delivery.LAST]["status"] == "template_needed"
        db.add(WATemplate(tenant_id=t.id, name="haip_owner_brief_v1", language="en", category=TemplateCategory.UTILITY,
                          status=TemplateStatus.APPROVED, components=[]))
        db.commit()
        adapter = MagicMock()
        adapter.send_template = AsyncMock(return_value={"messages": [{"id": "wamid.1"}]})
        with patch("app.services.lead_alert_sender._adapter", return_value=adapter):
            assert delivery.send_whatsapp(db, u, brief, "Ratha") == "sent"
    kw = adapter.send_template.call_args.kwargs
    assert kw["template_name"] == "haip_owner_brief_v1" and kw["to"] == "+919812345678"
    assert [p["text"] for p in kw["components"][0]["parameters"]] == ["morning brief", "Ratha", "Tue, 20 Oct", "Leads: 3 new leads."]


def test_task_uses_each_persons_channel_and_times(db):
    from sqlalchemy.orm import Session as SASession

    from app.workers.tasks import daily_owner_report as task
    t = _tenant(db)
    _leads(db, t.id, YDAY, 1)
    for email, prefs in (("mail@x.com", {}), ("wa@x.com", {"owner_brief_channel": "whatsapp"}),
                         ("nomorning@x.com", {"owner_brief_morning": False})):
        db.add(User(id=str(uuid.uuid4()), tenant_id=t.id, name="U", email=email, phone="+919800000001", hashed_password="x",
                    role=UserRole.OWNER, is_active=True, notification_prefs=prefs))
    db.commit()
    assert sorted(u.email for u in task.recipients(db, t.id, "morning")) == ["mail@x.com", "wa@x.com"]
    seen = []
    send = AsyncMock(return_value=True)
    wa = MagicMock(side_effect=lambda db_, u, brief, name: seen.append((u.email, bool(brief["lines"]))) or "template_needed")
    with patch.object(task, "SessionLocal", lambda: SASession(bind=db.connection())), \
         patch("app.services.email_service._send", send), patch.object(task.delivery, "send_whatsapp", wa):
        out = task.send_daily_owner_report.run(t.id, kind="morning")
    assert out["sent"] == 1 and send.call_args.args[0] == "mail@x.com"
    assert seen == [("wa@x.com", True)] and out["whatsapp_held"] == {"template_needed": 1}   # the short lines went with it


# ── endpoints ────────────────────────────────────────────────────────────────────────────────────────────────

URL = "/api/v1/notifications/owner-brief"


def test_endpoints_self_service_roles_and_tenant(client, db):
    t, other = _tenant(db), _tenant(db)
    _, h = _user(db, t.id, UserRole.OWNER)
    _, agent = _user(db, t.id, UserRole.CONCIERGE)
    r = client.get(URL, headers=h)
    assert r.status_code == 200 and r.json()["channel"] == "email" and r.json()["eligible"] is True
    r = client.put(URL, headers=h, json={"evening": False})
    assert r.status_code == 200 and r.json()["evening"] is False
    assert client.put(URL, headers=h, json={"channel": "sms"}).status_code == 422
    assert client.put(URL, headers=h, json={"channel": "whatsapp"}).status_code == 422       # no phone yet
    assert client.put(URL, headers=agent, json={"evening": False}).status_code == 403
    assert client.post(f"{URL}/template", headers=agent).status_code == 403
    assert client.get(URL).status_code == 401
    r = client.post(f"{URL}/template", headers=h)
    assert r.status_code == 200 and r.json()["created"] == ["haip_owner_brief_v1"]
    assert db.query(WATemplate).filter_by(tenant_id=other.id, name="haip_owner_brief_v1").count() == 0
