"""The Ask HAIP agent: it looks things up step by step, only PREPARES changes, and runs exactly what was stored once the
owner approves."""
import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.ask_haip import AskHaipFreeformQuery
from app.models.audit_event import AuditEvent
from app.models.conversation import Message
from app.models.inquiry import Inquiry
from app.models.property import BlockedDate, Property, Stay
from app.models.stay_finance import StayPaymentLink
from app.services import ask_haip_agent as agent
from app.services.analyst import ask_haip_jobs as jobs
from tests.test_analyst_ask_haip import URL, _entitle, _Store
from tests.test_increment1_defect_specs import _h
from tests.test_quote_calculator_api import lead, person, w  # noqa: F401  (fixture)


def run(db, user, *replies, question="do it"):
    """The agent with a scripted model: each reply is one step. Returns (result, what the model was shown)."""
    model = MagicMock()
    model.complete = AsyncMock(side_effect=[{"content": r if isinstance(r, str) else json.dumps(r)} for r in replies])
    with patch("app.adapters.llm.get_llm", return_value=model):
        out = asyncio.run(agent.run(db, user, question))
    return out, [c.kwargs["user_message"] for c in model.complete.await_args_list]


def test_it_looks_things_up_then_answers_without_showing_phone_numbers(db, w):
    person(db, w.t.id, name="Meera Nair", phone="+919876543210")
    out, seen = run(db, w.owner, {"tool": "search_guests", "args": {"query": "Meera"}},
                    {"answer": "Found Meera.", "links": [{"label": "Leads", "href": "/dashboard/leads"},
                                                         {"label": "Bad", "href": "https://evil.example"}]},
                    question="find Meera")
    assert out["narrative"] == "Found Meera." and out["steps"] == ["Searched guests"] and out["actions"] == []
    assert "Meera Nair" in seen[1] and "9876543210" not in seen[1]
    assert [link["href"] for link in out["links"]] == ["/dashboard/leads"]
    row = db.query(AskHaipFreeformQuery).filter_by(tenant_id=w.t.id).one()
    assert row.question == "find Meera" and row.generated_sql == "-- agent: search_guests" and row.user_id == w.owner.id


def test_a_change_is_only_prepared_until_approved(db, w):
    inq = lead(db, w)
    out, _ = run(db, w.owner, {"tool": "assign_lead", "args": {"inquiry_id": inq.id, "user_id": w.res.id}},
                 {"answer": "Ready for you to approve."})
    (action,) = out["actions"]
    assert action["title"] == f"Give Kiran Reddy's enquiry to {w.res.name}" and action["status"] == "waiting"
    db.expire_all()
    assert db.get(Inquiry, inq.id).assigned_to is None      # nothing happened yet
    assert agent.execute(db, w.owner, action) == "Done."
    db.expire_all()
    assert db.get(Inquiry, inq.id).assigned_to == w.res.id
    assert db.query(AuditEvent).filter_by(tenant_id=w.t.id, action="askhaip.action_done").count() == 1


def test_an_id_the_model_invented_makes_no_card(db, w):
    out, seen = run(db, w.owner, {"tool": "assign_lead", "args": {"inquiry_id": "made-up", "user_id": w.res.id}},
                    {"answer": "I couldn't find that lead."})
    assert out["actions"] == [] and "Error: No lead with that id" in seen[1]


def test_blocking_dates_and_a_task(db, w):
    unit = db.query(Property).filter_by(tenant_id=w.t.id).first()
    out, _ = run(db, w.owner,
                 {"tool": "block_dates", "args": {"property_id": unit.id, "from": "2027-02-01", "to": "2027-02-03",
                                                  "reason": "maintenance"}},
                 {"tool": "create_task", "args": {"title": "Service the van", "due_date": "2027-01-28"}},
                 {"answer": "Two things to approve."})
    block, task = out["actions"]
    assert block["title"] == f"Block dates for {unit.name}" and block["lines"][0] == "Off sale 01 Feb 2027 to 02 Feb 2027, free again 03 Feb"
    assert db.query(BlockedDate).filter_by(tenant_id=w.t.id).count() == 0
    agent.execute(db, w.owner, block)
    agent.execute(db, w.owner, task)
    assert db.query(BlockedDate).filter_by(tenant_id=w.t.id).one().reason == "maintenance"


def test_a_guest_message_shows_the_exact_words_and_cannot_be_sent_twice(db, w):
    from tests.test_quote_calculator_api import inbound

    guest = person(db, w.t.id, name="Neel")
    inbound(db, w.t.id, guest.id)
    conv_id = db.query(Message).filter_by(tenant_id=w.t.id).one().conversation_id
    out, _ = run(db, w.owner, {"tool": "send_message", "args": {"conversation_id": conv_id, "text": "Yes, it is free."}},
                 {"answer": "Approve to send."})
    (action,) = out["actions"]
    assert action["title"] == "Send this WhatsApp message to Neel" and action["lines"] == ["Yes, it is free."]
    with patch("app.workers.tasks.send_whatsapp.send_whatsapp.delay"):
        assert agent.execute(db, w.owner, action) == "Sent."
        agent.execute(db, w.owner, action)          # the same press again
    assert db.query(Message).filter_by(tenant_id=w.t.id, body="Yes, it is free.").count() == 1


def test_automations_become_the_same_approve_card(db, w):
    out, _ = run(db, w.owner, {"tool": "switch_automation", "args": {"key": "missed_call", "on": True}},
                 {"answer": "Approve it below."})
    assert out["switch_cards"][0]["key"] == "missed_call" and out["actions"] == []


def test_the_model_saying_nothing_useful_falls_back(db, w):
    with pytest.raises(agent.AgentUnavailable):
        run(db, w.owner, "I think you have many leads", "still not json")


def test_approving_over_the_api_is_once_and_only_by_the_person_who_asked(client, db, w):
    _entitle(db, w.t.id)
    inq = lead(db, w)
    action = {"id": "a1", "tool": "add_note", "title": "Add a note", "lines": [], "status": "waiting",
              "args": {"inquiry_id": inq.id, "note": "Called, wants March"}}
    with _Store(), patch("app.core.cache.idem_check_and_set", side_effect=[True, False]):
        jobs.finish(w.t.id, "job1", {"status": "done", "user_id": w.owner.id, "actions": [action]})
        url = f"{URL}/job1/actions/a1"
        assert client.post(url, headers=_h(w.res)).status_code == 403
        assert client.post(f"{URL}/job1/actions/nope", headers=_h(w.owner)).status_code == 404
        r = client.post(url, headers=_h(w.owner))
        assert r.status_code == 200, r.text
        assert client.post(url, headers=_h(w.owner)).status_code == 409


def _book(db, w, **args):
    """A booking through the agent for an existing lead, with a price the owner named."""
    inq = lead(db, w)
    ask = {"inquiry_id": inq.id, "check_in": "2027-02-10", "check_out": "2027-02-12", "guests": 4, "rate_per_day": 10000,
           "price": 25000, **args}
    return run(db, w.owner, {"tool": "create_booking", "args": ask}, {"answer": "Approve to book."}), inq


def test_a_booking_is_only_made_on_approval_at_the_price_shown(db, w):
    (out, _), inq = _book(db, w)
    (action,) = out["actions"]
    assert action["title"] == "Book Kiran Reddy" and "25,000" in action["lines"][1]
    assert "Nothing is sent to the guest" in action["lines"]
    assert db.query(Stay).filter_by(tenant_id=w.t.id).count() == 0
    message = agent.execute(db, w.owner, action)
    stay = db.query(Stay).filter_by(tenant_id=w.t.id).one()
    assert message.startswith("Booked ") and float(stay.total_amount) == 25000 and stay.inquiry_id == inq.id
    assert action["href"] == f"/dashboard/bookings/{stay.id}"
    assert db.query(Message).filter_by(tenant_id=w.t.id).count() == 0      # no guest message was asked for


def test_a_booking_with_something_missing_makes_no_card(db, w):
    (out, seen), _ = _book(db, w, guests=0)
    assert out["actions"] == [] and "Still needed" in seen[1]


def test_a_payment_link_shows_the_amount_and_is_only_made_on_approval(db, w):
    (out, _), _inq = _book(db, w)
    agent.execute(db, w.owner, out["actions"][0])
    stay = db.query(Stay).filter_by(tenant_id=w.t.id).one()
    with patch("app.services.payment_link_service.razorpay_credentials", return_value={"key_id": "rzp_test_x", "key_secret": "y"}), \
         patch("app.adapters.payments.razorpay.create_payment_link", return_value={"id": "plink_1", "short_url": "https://rzp.io/i/abc"}):
        over, seen = run(db, w.owner, {"tool": "payment_link", "args": {"booking_id": stay.id, "amount": 999999}},
                         {"answer": "Too much."})
        assert over["actions"] == [] and "what is still owed" in seen[1]
        out, _ = run(db, w.owner, {"tool": "payment_link", "args": {"booking_id": stay.id, "amount": 5000}},
                     {"answer": "Approve it."})
        (action,) = out["actions"]
        assert "5,000" in action["title"] and "Not sent to the guest: you get the link to share" in action["lines"]
        assert db.query(StayPaymentLink).filter_by(tenant_id=w.t.id).count() == 0
        assert agent.execute(db, w.owner, action) == "Link made: https://rzp.io/i/abc"
    assert float(db.query(StayPaymentLink).filter_by(tenant_id=w.t.id).one().amount) == 5000
