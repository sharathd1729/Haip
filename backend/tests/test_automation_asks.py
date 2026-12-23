"""Ask HAIP switches: the words are matched to one fixed item, the card says what will happen, and nothing changes until the
owner approves it."""
import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.audit_event import AuditEvent
from app.models.tenant import Tenant
from app.services import automation_asks as asks
from app.services import lead_playbook_settings as playbooks
from app.workers.tasks.analyst_tasks import _switch_answer
from tests.test_analyst_ask_haip import _entitle
from tests.test_increment1_defect_specs import _h
from tests.test_quote_calculator_api import lead, w  # noqa: F401  (fixture)

URL = "/api/v1/analyst/switches"


def tenant(db, w):
    db.expire_all()
    return db.get(Tenant, w.t.id)


def match(db, w, question, reply=None):
    model = MagicMock()
    model.complete = AsyncMock(return_value={"content": reply or '{"key": "none"}'})
    with patch("app.adapters.llm.get_llm", return_value=model):
        return asyncio.run(asks.match(db, tenant(db, w), question)), model.complete


def test_a_question_is_left_alone_and_the_model_only_picks_from_the_list(db, w):
    found, model = match(db, w, "How many leads came in last month?")
    assert found is None and not model.called
    found, _ = match(db, w, "send me an alert when it rains", '{"key": "weather_alert", "on": true}')
    assert found is None
    found, model = match(db, w, "tell me on WhatsApp when a new lead is not called", 'ok {"key": "team_new_lead", "on": true}')
    assert model.called and found["card"]["key"] == "team_new_lead" and found["card"]["current"] is False
    found, _ = match(db, w, "free the dates if they don't pay in 2 days", '{"key": "hold_hours", "on": true}')
    assert found["card"]["hours"] == 48


def test_the_card_shows_the_wording_without_another_business_in_it(db, w):
    found, model = match(db, w, "Turn on: WhatsApp a guest after a missed call")
    card = found["card"]
    assert not model.called and card["on"] is True
    text = card["messages"][0]["text"]
    assert "[guest name]" in text and "{{" not in text and "Kiran" not in text and "Ratha" not in text
    assert any("WhatsApp is not connected" in n for n in card["needs"])
    assert playbooks.playbook(tenant(db, w), "missed_inbound_call")["active"] is False      # showing changes nothing


def test_the_list_only_offers_what_the_business_can_use(db, w):
    t = tenant(db, w)
    t.business_type = None
    db.commit()
    found, _ = match(db, w, asks.LIST_QUESTION)
    keys = {i["key"] for i in found["list"]}
    assert "missed_call" in keys and "midstay_check" not in keys
    t = tenant(db, w)
    t.business_type = "caravan"
    db.commit()
    assert "midstay_check" in {i["key"] for i in match(db, w, asks.LIST_QUESTION)[0]["list"]}


def test_approve_switches_one_thing_and_keeps_the_draft_messages(client, db, w):
    _entitle(db, w.t.id)
    r = client.post(URL, json={"key": "missed_call", "on": True}, headers=_h(w.owner))
    assert r.status_code == 200, r.text
    assert r.json()["on"] is True and any("draft" in line for line in r.json()["done"])
    assert playbooks.playbook(tenant(db, w), "missed_inbound_call")["active"] is True
    assert playbooks.playbook(tenant(db, w), "unanswered_outbound")["active"] is False
    assert db.query(AuditEvent).filter_by(tenant_id=w.t.id, action="askhaip.switch_applied").count() == 1
    r = client.post(URL, json={"key": "missed_call", "on": False}, headers=_h(w.owner))
    assert r.json()["on"] is False


def test_money_switches_write_the_setting_the_settings_page_reads(client, db, w):
    from app.services import balance_reminder_service as brs
    from app.services.invoice_profile_service import payment_automation

    _entitle(db, w.t.id)
    assert client.post(URL, json={"key": "hold_hours", "on": True, "hours": 24}, headers=_h(w.owner)).status_code == 200
    assert payment_automation(tenant(db, w)).hold_hours == 24
    client.post(URL, json={"key": "balance_reminder", "on": False}, headers=_h(w.owner))
    assert brs.chosen(tenant(db, w)) is False
    assert brs.restore_unchosen_off(db, tenant(db, w), apply=False) == "owner_off"     # counted as the owner's choice


def test_holding_dates_needs_a_number_of_hours(db, w):
    with pytest.raises(ValueError):
        asks.apply(db, tenant(db, w), w.owner.id, "hold_hours", True)


def test_only_the_owner_and_only_listed_things(client, db, w):
    _entitle(db, w.t.id)
    assert client.post(URL, json={"key": "missed_call"}, headers=_h(w.res)).status_code == 403
    with pytest.raises(ValueError):
        asks.apply(db, tenant(db, w), w.owner.id, "invoices", False)
    assert client.post(URL, json={"key": "delete_everything"}, headers=_h(w.owner)).status_code == 422


def test_ask_haip_answers_with_the_card(db, w):
    out = _switch_answer(db, w.t.id, "Turn on: Follow up after a quote")
    assert out["switch_card"]["key"] == "quote_followup" and "approve" in out["narrative"]
