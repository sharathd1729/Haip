"""Low confidence alone no longer turns the AI's reply into a "let me check with the team, 15 minutes" promise; a phone number, a
sticker or "Looking forward to hearing from you" never opens a consult; another business's advert or auto-reply gets no reply.

Live (Rathaa, Nov 2026, synthetic copies): 54 of the last 60 consults expired unanswered. Most opened only for low confidence on
easy turns ("please share the JLR itineraries", a bare phone number, "Looking forward to hearing from you"), so the guest got the
holding line and then silence while a good AI reply sat unsent; spam auto-replies (a clothing shop, a safari operator) opened
consults and were promised a callback.
"""
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest

from app.models.agent_consult import AgentConsult
from app.models.conversation import ChannelType, Conversation, Message
from app.models.guest import Guest
from app.models.tenant import Tenant
from app.services import agent_escalation_rules as r
from app.workers.tasks.concierge_draft import concierge_draft

T0 = datetime.now(timezone.utc) - timedelta(minutes=30)
HOLDING = "Let me check this with our team"


@pytest.mark.parametrize("text", ["+917406260850", "98450 11111", "me@example.com", "[ig_reel]", "[template]", "(no text)", "",
                                  "Looking forward to hearing from you.", "I am looking forward to it", "Okay\n+91 98450 11111"])
def test_turns_with_nothing_to_answer(text):
    assert r.is_no_question(text)


@pytest.mark.parametrize("text", ["Hi", "price for 2 nights?", "Looking forward, but what is the price?",
                                  "please share JLR x Ratha itineraries", "we are 4 adults, my number is 9845011111"])
def test_turns_with_something_to_answer(text):
    assert not r.is_no_question(text)


SPAM = [
    "Thanks For Messaging us. Please Feel Free to call us on 90000 00000 for any kind of inquiry regarding IELTS and spoken English",
    "Greetings from Sree Taurus Clothing!! Thanks for u r message.. Branded shirts from 650, call us now",
    "WELCOME TO RANTHAMBORE TIGER SAFARI. BOOK YOUR SAFARI TODAY! LIMITED SAFARI SLOTS AVAILABLE! For Bookings, WhatsApp Us",
    "Hi! Welcome to our production channel. We create Short Films, Web Series & Album Songs. For enquiries contact us",
    # Live replies to the Dec 2026 campaign (synthetic copies of the wording)
    "Hello! Thank you for contacting me. I'm currently unavailable and my team will reply soon",
    "Hi! Thank you for contacting *LA VISITA EXOTIC!* We make your travels memorable with curated tours",
    "Hi...Sir Thank you for contacting spa11calicut! Please let us know how we can help you",
    "Greetings from Jade Hospitainment! Thank you for considering us for your stay. Please share your dates",
    "Hey, welcome to *Jade Hospitainment*. We offer 15+ private villas, farmhouses & Event venues across Bangalore",
    "Hello! Welcome to Pride Fashions! Thank you for messaging us. Discover our latest collection today",
]
REAL = [
    "Thank you for contacting me back, we are 4 people for 20 Dec, can you share price?",
    "Hi, welcome back! We want to plan an anniversary trip for 2 in January",
    "Thanks for your interest earlier, we are 6 adults and want Coorg on 20 Dec",
    "Hello Ratha! I'd like to enquire about a caravan journey. Travel date 18 Dec, 9 guests, Bangalore to Rameshwaram",
    "We are a family of 4, can you call us tomorrow about the Coorg package? thanks for your message earlier",
    "please share JLR x Ratha – Exclusive Caravan Itineraries",
]


@pytest.mark.parametrize("text", SPAM)
def test_business_broadcasts(text):
    assert r.is_business_broadcast(text)


@pytest.mark.parametrize("text", REAL)
def test_guest_messages_are_not_broadcasts(text):
    assert not r.is_business_broadcast(text)


# ── through the real reply task ──────────────────────────────────────────────

def _world(db, guest_text: str, threshold: float = 0.78, consult_enabled: bool = True):
    t = Tenant(id=str(uuid.uuid4()), name="Ratha", slug=f"t-{uuid.uuid4().hex[:6]}", plan="growth",
               wa_ai_mode_default="autonomous", wa_ai_confidence_threshold=threshold,
               brand_config={"agent_consult": {"enabled": consult_enabled}})
    db.add(t)
    db.flush()
    g = Guest(id=str(uuid.uuid4()), tenant_id=t.id, name="Guest A", phone=f"+9198{uuid.uuid4().int % 10**8:08d}",
              lead_identified_at=T0)
    db.add(g)
    db.flush()
    c = Conversation(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=g.id, channel=ChannelType.WHATSAPP, is_open=True,
                     ai_mode="autonomous")
    db.add(c)
    db.flush()
    m = Message(id=str(uuid.uuid4()), tenant_id=t.id, conversation_id=c.id, direction="inbound", channel="whatsapp",
                body=guest_text, created_at=datetime.now(timezone.utc) - timedelta(minutes=1))
    db.add(m)
    db.commit()
    return t, c, m


def _llm(confidence: float):
    def factory(task):
        class _LLM:
            provider = "scripted"

            async def complete(self, **kwargs):
                if task == "concierge_intent":
                    return {"tool_use": {"intent": "general"}}
                return {"tool_use": {"reply": "Thanks! Our Wild Karnataka trip covers Kabini, Bandipur and Bheemeshwari. "
                                              "What dates are you thinking of?", "confidence": confidence,
                                     "citations": [], "needs_human": False}}
        return _LLM()
    return factory


def _run(db, t, c, m, confidence):
    sent = []
    with patch("app.workers.tasks.concierge_draft.get_llm", _llm(confidence)), \
         patch("app.workers.tasks.concierge_draft.SessionLocal", return_value=db), patch.object(db, "close"), \
         patch("app.services.push_service.send_to_tenant"), patch("app.workers.tasks.concierge_draft._emit_sse"), \
         patch("app.services.agent_consult_notify.emit_sse"), \
         patch("app.services.lead_alert_sender.deliver", return_value=False), \
         patch("app.workers.tasks.concierge_draft._send_whatsapp_typing_indicator"), \
         patch("app.workers.tasks.send_whatsapp.send_whatsapp.delay", side_effect=lambda **kw: sent.append(kw["message_id"])):
        concierge_draft.run(message_id=m.id, conversation_id=c.id, tenant_id=t.id)
    after = db.query(Message).filter(Message.conversation_id == c.id, Message.direction == "outbound").all()
    consults = db.query(AgentConsult).filter_by(tenant_id=t.id, conversation_id=c.id).count()
    return sent, after, consults


def test_a_low_confidence_reply_is_sent_with_no_holding_line_and_no_consult(db):
    t, c, m = _world(db, "please share JLR x Ratha – Exclusive Caravan Itineraries")
    sent, after, consults = _run(db, t, c, m, confidence=0.7)
    assert consults == 0
    assert len(sent) == 1 and not any(HOLDING in (x.body or "") for x in after)
    assert any(x.id == sent[0] and "Wild Karnataka" in x.body for x in after)


def test_with_consults_switched_off_low_confidence_still_waits_for_a_person(db):
    t, c, m = _world(db, "please share JLR x Ratha – Exclusive Caravan Itineraries", consult_enabled=False)
    sent, after, consults = _run(db, t, c, m, confidence=0.7)
    assert sent == [] and consults == 0                                   # unchanged: the draft waits in the Inbox


def test_a_bare_phone_number_opens_no_consult(db):
    t, c, m = _world(db, "+917406260850")
    sent, after, consults = _run(db, t, c, m, confidence=0.6)
    assert consults == 0 and not any(HOLDING in (x.body or "") for x in after)


def test_another_businesss_auto_reply_gets_no_reply_and_no_consult(db):
    t, c, m = _world(db, SPAM[0])
    sent, after, consults = _run(db, t, c, m, confidence=0.9)
    assert sent == [] and consults == 0 and not any(HOLDING in (x.body or "") for x in after)


def test_a_custom_route_gets_the_ai_reply_and_one_follow_up_task(db):
    from app.models.task import Task
    t, c, m = _world(db, "Can you do a custom route from Bangalore to Rameshwaram and Kanyakumari for 6 of us?")
    sent, after, consults = _run(db, t, c, m, confidence=0.9)
    assert consults == 0 and len(sent) == 1 and not any(HOLDING in (x.body or "") for x in after)
    tasks = db.query(Task).filter_by(tenant_id=t.id, conversation_id=c.id).all()
    assert len(tasks) == 1 and tasks[0].title.startswith("Follow up: ") and "custom route" in tasks[0].title


def test_a_second_soft_turn_does_not_add_a_second_task(db):
    from app.models.task import Task
    t, c, m = _world(db, "Can you do a custom route from Bangalore to Rameshwaram and Kanyakumari for 6 of us?")
    _run(db, t, c, m, confidence=0.9)
    m2 = Message(id=str(uuid.uuid4()), tenant_id=t.id, conversation_id=c.id, direction="inbound", channel="whatsapp",
                 body="And can we add Madurai on the way back?", created_at=datetime.now(timezone.utc))
    db.add(m2)
    db.commit()
    _run(db, t, c, m2, confidence=0.9)
    assert db.query(Task).filter_by(tenant_id=t.id, conversation_id=c.id).count() == 1


def test_a_discount_request_still_asks_a_person(db):
    t, c, m = _world(db, "Can you give us a discount on the Coorg trip? Final price please, kuch kam karo")
    sent, after, consults = _run(db, t, c, m, confidence=0.9)
    ai_reply = next(x for x in after if "Wild Karnataka" in (x.body or ""))
    assert consults == 1 and ai_reply.id not in sent                      # hard reasons still hold the AI's reply
