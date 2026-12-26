"""Safety words (services/safety_watch.py): an emergency message alerts people when it is saved, whatever the AI is set to."""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest

from app.models.agent_consult import AgentConsult
from app.models.conversation import Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.ops import OpsAlertSend, OpsEscalationEvent, OpsItem, ShiftPattern, StaffDuty
from app.models.property import Property, Stay
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import booking_agenda_service, dpdp_erasure_service, escalation_policy, roster_service, safety_watch
from app.services import guest_ops_tickets as tickets
from app.services import ops_escalation_service as esc
from app.workers.tasks import safety as safety_task
from app.workers.tasks.whatsapp import _handle_inbound_message
from tests.ops_helpers import ist, shift, staff
from tests.ops_helpers import tenant as ops_tenant
from tests.workers.test_agent_consult_flow import run_turn, setup_thread
from tests.workers.test_process_instagram_dm_phase3 import _make_ig_integration

PHONE = "919876500011"
NIGHT = ist(2026, 10, 20, 3)
SMOKE = "There is smoke in the caravan"


@pytest.fixture(autouse=True)
def queued():
    with patch("app.workers.tasks.ops_escalation.queue_delivery") as q:
        yield q


def _team(db, t):
    """A manager on duty at all hours and an owner."""
    boss = staff(db, t.id, "Manager", "ops_manager")
    for day in range(7):
        shift(db, t.id, boss.id, "ops_manager", day, 0, 24)
    owner = User(
        id=str(uuid.uuid4()),
        tenant_id=t.id,
        email=f"{uuid.uuid4().hex[:8]}@example.com",
        name="Owner",
        role=UserRole.OWNER,
        hashed_password="x",
        is_active=True,
    )
    db.add(owner)
    db.commit()
    return boss, owner


def _book(db, t, guest_id, days_in=0, days_out=2, status="confirmed"):
    today = booking_agenda_service.tenant_today(db, t.id)
    p = Property(id=str(uuid.uuid4()), tenant_id=t.id, name="Ratha 1", slug=uuid.uuid4().hex[:8], is_active=True)
    db.add(p)
    db.flush()
    s = Stay(
        id=str(uuid.uuid4()),
        tenant_id=t.id,
        guest_id=guest_id,
        property_id=p.id,
        check_in=today + timedelta(days=days_in),
        check_out=today + timedelta(days=days_out),
        status=status,
    )
    db.add(s)
    db.commit()
    return s


def _say(db, t, text, msg_id=None, phone=PHONE, **msg):
    body = {"id": msg_id or f"wamid.{uuid.uuid4().hex}", "from": phone, "type": "text", "text": {"body": text}, **msg}
    with patch("app.workers.tasks.concierge_draft.concierge_draft.apply_async"):
        _handle_inbound_message(db, t, body, contacts=[])
    db.commit()


def _guest(db, t, booked=True, **kw):
    """A guest who has written before."""
    _say(db, t, "Hi")
    g = db.query(Guest).filter_by(tenant_id=t.id).one()
    if booked:
        _book(db, t, g.id, **kw)
    return g


def _items(db, t):
    return db.query(OpsItem).filter_by(tenant_id=t.id).order_by(OpsItem.created_at).all()


def _alerted(db, item):
    return {s.staff_id or s.user_id for s in db.query(OpsAlertSend).filter_by(item_id=item.id, status="queued")}


def _check(db, t, g, text, now=NIGHT, message_id=None, personal=False):
    sends = safety_watch.check(
        db,
        t.id,
        guest_id=g.id,
        conversation_id="c1",
        message_id=message_id or uuid.uuid4().hex,
        text=text,
        personal=personal,
        now=now,
    )
    db.commit()
    return sends


# ── The words ─────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "text",
    [
        SMOKE,
        "there’s a fire",
        "the caravan is on fire!!",
        "I can smell gas in the kitchen",
        "gas leak",
        "He is not breathing",
        "please call an ambulance",
        "we met with an accident",
        "brakes failed",
        "My son is missing",
        "there is a snake in the room",
        "got an electric shock from the tap",
        "This is an emergency",
        "burning  smell\nfrom the AC",
        "smoke!!",
        "heavy smoke",
        "room filled with smoke",
        "smoke all over",
        "gas cylinder is leaking",
        "LPG leak",
        "cylinder blast",
        "my father is not responding",
        "he is not waking up",
        "difficulty in breathing",
        "she can't breath",
        "got shock from geyser",
        "my son fell into pool",
        "my children are missing",
        "my wife is missing since morning",
        "somebody broke in",
        "thief in the villa",
        "there are snakes in the room",
        "caravan toppled",
        "vehicle has overturned",
        "no brakes",
        "the bonfire has spread to the tent",
        "campfire caught the tent, help",
        "Is there any doctor? he is unconscious",
        "my son fell in the pool 5 minutes ago",
        "he stopped breathing 2 minutes ago, please come",
        "she is unconscious since 5 min, cancel everything and come",
        "There is a smoke in the van",
        "a smoke is coming from the AC",
        "due to smoke in the room we are outside",
        "My son is missing.",
        "my son is missing, please help",
        "my son is missing!!",
        "smokes coming from ac",
        "my wife got shocked by the geyser",
        "getting current from the tap",
        "breathing difficulty",
        "pain in the chest",
        "heartattack",
        "she fell unconcious",
        "he fell from the stairs and is not moving",
        "lot of blood",
        "need a doctor urgently",
        "he is having fits",
        "he consumed poison",
        "i want to kill myself",
        "can't find my son",
        "someone is trying to break in",
        "somebody is attacking us",
        "my wife was molested",
        "please call the police",
        "AC blast",
        "burnt smell from AC",
        "brakes stopped working",
        "child locked in caravan",
        "Please help, he is dying",
        "baby is choking",
        "she is turning blue",
        "asthma attack",
        "he took too many tablets",
        "her face is swelling",
        "father is not getting up",
        "she broke her leg",
        "dog bit my daughter",
        "he is dead",
        "someone entered our villa",
        "a man is trying to enter the room",
        "men harassing my wife",
        "he is touching my daughter",
        "my daughter is lost",
        "kids are not found",
        "caravan fell into a ditch",
        "van is sinking in water",
        "crashed into a tree",
        "we hit a truck",
        "breaks failed",
        "driver is drunk",
        "flood water entering",
        "ceiling fell on my mother",
        "tree fell on the caravan",
        "transformer blast",
        "stuck in the lift",
        "cobra in the garden",
        "elephant near the caravan",
        "SOS",
        "HELP US",
        "Do something he is not breathing",
        "Did CPR he is not breathing",
        "please come, is not breathing",
        "my son fell in the swimming pool",
        "she fell into our infinity pool",
        "she is not able to breathe",
        "she isn't able to breathe",
        "engine is smoking",
        "we need doctor",
        "please call doctor fast",
        "Help!",
        "please help me!!",
        "help help",
        "my child got lost",
        "getting shock when touching the caravan body",
        "Fire!!",
        "FIRE FIRE",
        "fire please help",
        "fire in caravan",
        "kitchen fire",
        "sir fire in the kitchen please come",
        "leopard outside the caravan",
        "elephant entered the villa",
        "there is a wild elephant near us",
        "we had an accident and are stuck in traffic, he is bleeding",
        "someone entered our room at night",
        "a man is following us",
        "My mother needs a doctor urgently",
        "he needs a doctor",
        "Need help urgently",
        "I need help now",
        "Someone is in our room",
        "There is a stranger in the villa",
        "someone is trying to come in",
        "We are trapped",
        "we are locked in the caravan",
        "my child is trapped",
        "She fell down the stairs",
        "My mother slipped in bathroom and cannot get up",
        "My husband is hitting me",
        "Dog has bitten my son",
        "she is having labour pain",
        "van is rolling down",
        "driver fell asleep",
        "Boat capsized",
        "wall is giving shock",
        "my 5 year old is missing",
        "My father fell in the bathroom",
        "my father has fallen down",
        "my daughter got burnt with hot water",
        "someone is badly hurt",
        "urgent help needed",
        "my kid swallowed a battery",
        "he has a knife",
        "bees attacked us",
        "we are locked inside",
        "drunk men outside our villa banging the door",
        "need police",
        "doctor needed",
        "she is having an allergic reaction",
        "gas is smelling",
        "need medical help",
        "need medical help urgently",
        "my father fell",
        "Please come fast my father fell",
        "hot water fell on my son",
        "ceiling fan fell on my wife",
        "caravan got hit by truck",
        "gas smell all over!!",
        "my husband passed out",
        "she is fainting",
        "he is about to faint",
        "truck hit our caravan",
        "the car hit us",
        "we got hit by a truck",
        "we crashed",
        "my kid fell from bed",
        "he hit his head",
        "please arrange a doctor",
        "doctor please",
        "staff is misbehaving with my wife",
        "your driver touched my daughter",
        "he is unresponsive",
        "i think he's dying",
        "current is coming from the tap",
        "switch is giving current",
        "lift is stuck",
        "kid locked himself in bathroom",
        "he took too many sleeping pills",
        "I'm feeling suicidal",
        "I need help urgently, he fell down",
        "put out the fire!!",
        "plz help us fast",
        "please help urgent",
        "we are in danger",
        "save me",
        "unknown person entered our room",
        "strangers entered the villa",
        "someone attacked my husband",
        "your staff is beating my brother",
        "hidden camera in the room",
        "door is jammed we cant come out",
        "caravan door not opening we are stuck inside",
        "water has entered the villa",
        "caravan is stuck in water",
        "chest is paining",
        "he is not opening his eyes",
        "my kid drank phenyl",
        "my wife's water broke",
        "need first aid",
        "caravan engine smoking",
        "the caravan has hit another car",
        "power bank exploded",
        "pool giving current",
        "please send fire extinguisher fast",
        "petrol leak",
        "petrol is leaking under the caravan, strong fumes",
        "people attacking our caravan",
        "someone help",
        "we are being followed",
        "gas detector beeping",
        "There is a fire in our villa, ground floor",
        "My father has chest pain, we are on the ground floor",
        "my father is not breathing / he had surgery last month",
        "my mother is unconscious, she had a stroke 2 years ago",
        "there's a man inside the room",
        "we are trapped inside",
        "I want to die",
        "we have a medical emergency",
        "We are in a medical emergency",
        "Medical emergency support needed",
        "Urgent help needed, room 204",
        "Urgent help needed villa 3",
        "Urgent help needed, caravan broke down",
        "Immediate help needed, room is flooding",
        "My son is stuck in the school bus",
        "Please send help",
        "Please send help fast",
        "send someone fast",
        "please come fast",
        "Papa is not waking up",
        "There is someone in the villa",
        "My wife is in labour",
        "My father collapsed",
        "he had a heart attck",
        "bee attack my kids",
        "urgent help needed for my father",
        "he has chest pain and a heart history",
    ],
)
def test_clear_phrases(text):
    assert escalation_policy.find_safety(text)["strong"] is True
    assert not safety_watch.good_news(text)


@pytest.mark.parametrize(
    "text",
    [
        "Is there a hospital nearby?",
        "AC is sparking",
        "my hand is bleeding",
        "wallet stolen",
        "short-circuit",
        "everyone is vomiting",
        "he had a heart attack in 2020",
        "for emergency please come fast",
        "Is there any snake in the property?",
        "What if there is an accident, who pays?",
        "I had an accident last month so need wheelchair access",
        "due to medical emergency we need to cancel",
        "Is snake in the area common?",
        "What happens if the caravan had an accident",
        "in case there is an accident is insurance there",
        "Have your caravans had an accident before?",
        "any drowning risk",
        "the fire started late but we enjoyed",
        "it's an emergency, need villa for tonight",
        "Do we need an ambulance permit?",
        "Has anyone drowned in the pool?",
        "Are there any snakes in the property? We are coming with kids",
        "My father had a heart attack last year so please send ground floor options",
        "there was an accident on the highway so we are stuck in traffic",
        "Help",
        "please help me",
        "we need help",
        "we all have food poisoning",
        "my son got a shock",
        "there was a blast",
        "flames in the kitchen",
        "tyre has burst",
        "feeling giddy",
        "kid ate something poisonous",
        "Call the fire station",
        "My father had a heart attack and he was hospitalised last year, is there a hospital nearby?",
        "My mother broke her leg, do you have ground floor rooms?",
        "My mom fell from the stairs, ground floor preferred",
        "we feel dizzy",
        "I have breathing problem, need non smoking room",
        "robbers",
        "someone died",
        "carbon monoxide smell",
        "friend consumed too much alcohol not responding",
        "mother has breathing problem so no AC",
        "my son has asthma attack history need nonsmoking room",
        "had an accident so cannot travel next week",
        "will there be strangers in the villa",
        "will elephants come near the caravan",
        "Is water entering in monsoon",
        "there was a snake in our last stay elsewhere",
        "do you arrange doctor for a wedding event",
        "baby has high fever",
        "there was an accident on highway so we will be late",
        "Is it possible to call a doctor if needed",
        "can we see tigers near the villa",
        "do elephants come near the villa",
        "last time my kid almost drowned",
        "almost had a heart attack seeing the price",
        "we are feeling suffocated",
        "Tyre burst on the way, will be late",
        "my son has breathing issues, avoid carpets please",
        "we saw elephants near the villa in your photos",
        "one evening there was a burning smell in the room",
        "he had a stroke",
        "My father has breathing issues, is the altitude high",
        "Mother has breathing problem, need ground floor",
        "My wife broke her leg so we want ground floor",
        "We have to cancel, my husband met with an accident",
    ],
)
def test_single_words(text):
    assert escalation_policy.find_safety(text)["strong"] is False
    assert not safety_watch.good_news(text)


CLEAR = (
    "there is a fire",
    "urgent help needed",
    "immediate help required",
    "medical emergency",
    "he is not breathing",
    "my father has chest pain",
    "gas is leaking",
    "smoke is coming",
    "my son is stuck in the lift",
    "someone is entering our room",
    "she fainted",
    "my mother is unconscious",
    "there is a snake in the villa",
    "caravan is on fire",
    "please send help",
    "call the ambulance",
    "we are locked inside",
    "my wife is bleeding badly",
)
AROUND = (
    " please",
    " room 204",
    ", room 204",
    " villa 3",
    ", our caravan is tilting",
    " in the villa",
    " in room 12",
    " on the ground floor",
    ", ground floor",
    ", booking under Rao",
    ", he had surgery last year",
    ", she was fine last week",
    ", come fast",
    ", we have a booking today",
    ", near the pool",
    ", our stay is till Sunday",
    " since 10 minutes",
    " 5 minutes ago",
)


def test_nothing_a_guest_adds_makes_a_clear_emergency_quieter():
    messages = [f"{hello}{danger}{more}" for hello in ("", "Hi sir, ") for danger in CLEAR for more in AROUND]
    quieter = [m for m in messages if not (escalation_policy.find_safety(m) or {}).get("strong")]
    assert quieter == []


def test_a_danger_that_goes_on_is_never_good_news():
    going_on = (
        "all over|everywhere|again|still|coming|inside|in the room|is so much|is too much|now|is back|started|is there|"
        "over the stove|out of control|gone to the kitchen|all around|has got us|not gone|is very strong|is all over now"
    )
    for danger in (
        "smoke",
        "gas smell",
        "gas leak",
        "the fire",
        "burning smell",
        "sparks",
        "a snake",
        "electric shock",
    ):
        for what in going_on.split("|"):
            for text in (f"{danger} {what}", f"Yes {danger} {what} sir", f"ok thanks but {danger} {what}"):
                assert not safety_watch.good_news(text), text


@pytest.mark.parametrize(
    "text",
    [
        "Is smoke allowed?",
        "Can we smoke in the caravan?",
        "Is there a fire pit?",
        "bonfire and campfire please",
        "That's fire 🔥",
        "Emergency contact: Asha",
        "sparkling water and a fireplace",
        "please light the fire by 7pm",
        "Can fire be arranged?",
        "Fire TV stick",
        "smoke from barbecue ok?",
        "This is an emergency booking",
        "My daughter is missing one slipper",
        "your team is not responding to my email",
        "we had a blast",
        "there is snake park near bannerghatta",
        "kids are missing in guest list",
        "we are dying to visit",
        "my laptop fell in the pool",
        "suicide point visit",
        "AC blast cooling",
        "the house is burning hot",
        "we want an accident free trip",
        "fits of laughter",
        "is the gas stove leak proof?",
        "he is not responding on whatsapp",
        "can't find my daughter's shoes",
        "is there a place to have a smoke",
        "first floor, firm bed",
        "send police verification form",
        "Please help us with quote",
        "need help with the booking",
        "Can we have a fire in the garden?",
        "shocked to see the price",
        "I need help urgently, my payment failed",
        "Need urgent help, payment got deducted twice",
        "we are locked in for 24th",
        "SOS! need villa this weekend",
        "SOS villa needed for new year",
        "is there a fire extinguisher in the caravan",
        "urgent help needed for booking on 25th",
        "we can't come out before 7pm",
        "i need first aid box",
        "in danger of missing flight can you pick up early",
        "two men are entering tomorrow to decorate",
        "car battery died",
        "I need immediate help regarding my reservation",
        "please send help desk number",
        "send someone fast to clean the room",
        "come fast forward to the date part",
        "need urgent help in booking",
        "need urgent help in room booking",
        "we are locked in on the price",
        "is there someone in the villa to receive us",
        "we can't get out of office before 7",
        "Lots of smoke in Delhi so we want to escape",
        "My kid got bitten by mosquito last time, do you have nets",
        "driver is not responding",
        "your person is not responding",
        "my mother can't get up the stairs",
        "save us a table",
        "plz help with the booking",
        "current is coming now, thanks",
        "we crashed at the villa early",
        "We had a blast last time",
        "driver is sleeping where at night",
        "someone is trying to get in touch with me from your side",
        "my son is allergic to nuts",
        "can we get a knife to cut fruit",
        "the toast was burnt",
        "keys are locked inside the car",
        "is police verification needed",
        "need lots of smoke for entry",
        "I'm drowning in work",
        "he is not waking up early",
        "snake bite kit available?",
        "My dog bites strangers, is it ok to bring",
        "Is someone in the villa to receive us?",
        "help us plan our anniversary",
        "save us a slot",
        "trapped in traffic",
        "do we see elephants near the property",
        "bear in mind we are 4",
        "people are following your page",
        "someone entered the wrong date in booking",
        "he is dead tired",
        "do you need a doctor's certificate",
        "Is the caravan smoking or non smoking?",
        "",
        None,
    ],
)
def test_harmless_messages(text):
    assert escalation_policy.find_safety(text) is None


def test_the_ai_still_answers_smoke_questions_but_never_a_clear_emergency():
    assert escalation_policy.should_escalate("Is smoke allowed?", "faq", None) is None
    assert escalation_policy.should_escalate("he is not breathing", "faq", None)["category"] == "safety_medical"


# ── WhatsApp ──────────────────────────────────────────────────────────────────


def test_a_booked_guest_alerts_the_manager_and_the_owner_once_with_the_ai_off(db, queued):
    t = ops_tenant(db)
    boss, owner = _team(db, t)
    g = _guest(db, t)
    db.query(Conversation).filter_by(guest_id=g.id).update({"ai_mode": "off"})
    db.commit()
    _say(db, t, SMOKE, msg_id="wamid.S")
    _say(db, t, SMOKE, msg_id="wamid.S")  # Meta sends it again
    (item,) = _items(db, t)
    assert (item.severity, item.category, item.source, item.duty) == ("critical", "safety", "guest_chat", "ops_manager")
    assert item.stay_id and item.title.startswith("Ratha 1") and "smoke" in item.summary
    assert _alerted(db, item) == {boss.id, owner.id}
    assert queued.call_count == 1 and len(queued.call_args.args[1]) >= 2


@pytest.mark.parametrize("days_in,days_out,booked", [(1, 3, True), (-3, -1, True), (2, 4, False), (-5, -2, False)])
def test_a_booking_counts_from_one_day_before_to_one_day_after(db, days_in, days_out, booked):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t, days_in=days_in, days_out=days_out)
    _say(db, t, "someone is bleeding")
    (item,) = _items(db, t)
    assert bool(item.stay_id) is booked
    assert item.severity == ("critical" if booked else "normal")
    assert item.guest_id == g.id


def test_no_booking_clear_phrase_rings_the_manager_at_night_and_the_owner_only_if_nobody_answers(db):
    t = ops_tenant(db)
    boss, owner = _team(db, t)
    g = _guest(db, t, booked=False)
    assert _check(db, t, g, "there is a fire in the van")
    (item,) = _items(db, t)
    assert (item.severity, item.source, item.dispatch_after) == ("critical", "system", None)
    assert _alerted(db, item) == {boss.id}
    for minutes in (6, 12):  # the person on duty is rung twice, then the owner (no manager login here)
        assert owner.id not in _alerted(db, item)
        esc.tick(db, t.id, NIGHT + timedelta(minutes=minutes))
        db.commit()
    assert owner.id in _alerted(db, item)


def test_no_booking_single_word_waits_until_morning(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t, booked=False)
    assert _check(db, t, g, "Is there a hospital nearby?") == []
    (item,) = _items(db, t)
    assert item.severity == "normal" and esc._aware(item.dispatch_after) == ist(2026, 10, 20, 7)
    assert _check(db, t, g, "he is not breathing", NIGHT + timedelta(minutes=1))  # now it is clear: no more waiting
    db.refresh(item)
    assert len(_items(db, t)) == 1 and item.severity == "critical" and item.dispatch_after is None


def test_suppliers_and_private_phones_do_not_ring_for_one_word(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t, booked=False)
    assert _check(db, t, g, "I am at the hospital", personal=True) == []
    g.contact_type = "vendor"
    db.commit()
    assert _check(db, t, g, "fire equipment dealer") == []
    assert _items(db, t) == []


def test_a_later_message_joins_and_alerts_again_after_five_minutes_even_when_accepted(db):
    t = ops_tenant(db)
    boss, owner = _team(db, t)
    g = _guest(db, t)
    now = datetime.now(UTC)
    _check(db, t, g, SMOKE, now)
    (item,) = _items(db, t)
    assert _check(db, t, g, "smoke everywhere", now + timedelta(minutes=2)) == []
    esc.acknowledge(db, item, staff_id=boss.id, now=now + timedelta(minutes=3))
    db.commit()
    again = _check(db, t, g, "the kitchen is on fire", now + timedelta(minutes=6), message_id="m3")
    rows = db.query(OpsAlertSend).filter(OpsAlertSend.id.in_(again)).all()
    assert {r.staff_id or r.user_id for r in rows} == {boss.id, owner.id}
    assert all(r.step < 0 for r in rows)  # deliver() skips an accepted item's ordinary steps
    assert _check(db, t, g, "the kitchen is on fire", now + timedelta(minutes=20), message_id="m3") == []
    assert len(_items(db, t)) == 1
    assert (
        db.query(OpsEscalationEvent).filter_by(item_id=item.id, event="guest_message").count() == 3
    )  # with the first one


def test_a_new_emergency_on_an_unanswered_item_climbs_to_the_owner(db):
    t = ops_tenant(db)
    _, owner = _team(db, t)
    g = _guest(db, t, booked=False)
    _check(db, t, g, "Is there a hospital nearby?")
    (item,) = _items(db, t)
    item.escalation_exhausted, item.repeat_count, item.dispatch_after = True, esc.MAX_REPEATS, None
    db.commit()
    _check(db, t, g, "he is not breathing")
    for minutes in (6, 12):
        esc.tick(db, t.id, NIGHT + timedelta(minutes=minutes))
        db.commit()
    assert owner.id in _alerted(db, item)


def test_writing_again_does_not_push_the_next_alert_back(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t, booked=False)
    _check(db, t, g, SMOKE)
    (item,) = _items(db, t)
    item.ack_due_at = NIGHT + timedelta(minutes=10)
    db.query(OpsEscalationEvent).filter_by(item_id=item.id).update({"created_at": NIGHT})
    db.commit()
    assert _check(db, t, g, SMOKE, NIGHT + timedelta(minutes=6))
    db.refresh(item)
    assert esc._aware(item.ack_due_at) == NIGHT + timedelta(minutes=10)


@pytest.mark.parametrize(
    "text,again",
    [
        ("Yes the gas leak is fixed, thank you", False),
        ("yes fire is out, thanks", False),
        ("Yes all good, no more smoke smell", False),
        ("No, still gas smell", True),
        ("Yes but smoke is coming again", True),
        ("ok there is a fire in the kitchen now", True),
        ("yes he stopped breathing", True),
        ("It isn't fixed, gas is leaking", True),
        ("Nobody fixed it, gas is leaking", True),
        ("Smoke is gone. My son is unconscious", True),
        ("fire is out, he is having chest pain", True),
        ("gas leak fixed. my wife fainted", True),
        ("all ok with gas leak. there is a snake in the room", True),
        ("the smoke is gone my son is unconscious", True),
        ("yes the smell of gas is gone now", False),
        ("Fire out of control", True),
        ("The fire has gone to the next room", True),
        ("Yes there is fire over the stove", True),
        ("Fire has gone out of control, ok please come", True),
        ("ok fire in the kitchen", True),
        ("gas leak is fixed. My mother needs a doctor", True),
        ("Please get the gas leak fixed", True),
        ("is the gas leak fixed?", True),
        ("your team lied that the gas leak is fixed", True),
        ("gas leak is fixed, my son is dizzy", True),
        ("Not ok", True),
        ("Everything is not fine", True),
        ("It isn\u2019t fixed", True),
        ("not resolved", True),
        ("hasnt been fixed", True),
        ("Yes but it came back", True),
        ("ok but please send someone", True),
        ("ok come fast", True),
        ("Smoke all over now", True),
        ("gas leak is all over", True),
        ("fire alarm stopped working", True),
        ("yes we have a problem", True),
        ("The smell is back", True),
        ("It is leaking", True),
        ("The smell is there", True),
        ("he is in pain", True),
        ("same", True),
        ("dont think so", True),
        ("fixed \u274c", True),
        ("No, " + "it is really just the way it was when we first wrote to you about it " * 2, True),
        ("It was fixed, now burning smell", True),
        ("Fixed, now smoke", True),
        ("Put out the fire sir", True),
        ("No gas smell now, thank you", False),
        ("No smell", False),
        ("No smoke sir", False),
        ("gas problem solved, thanks", False),
        ("No smoke now, all ok", False),
        ("fire put out, thanks", False),
        ("Yes thank you so much the gas leak is fixed now and your team was really quick and kind", False),
    ],
)
def test_is_it_fixed_yes_closes_it_and_a_new_danger_starts_again(db, text, again):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    _check(db, t, g, "gas leak", datetime.now(UTC))
    (item,) = _items(db, t)
    esc.resolve(db, item)  # staff marked it fixed: HAIP asks the guest
    db.commit()
    _say(db, t, text)
    db.refresh(item)
    assert item.status == ("open" if again else "resolved")
    assert len(_items(db, t)) == 1


def test_the_villa_they_are_in_now_wins_over_tomorrows(db):
    t = ops_tenant(db)
    g = _guest(db, t, days_in=-1, days_out=1)
    now_in = db.query(Stay).filter_by(tenant_id=t.id).one().id
    _book(db, t, g.id, days_in=1, days_out=3)
    assert safety_watch.booking_now(db, t.id, g.id).id == now_in


def test_an_owner_who_is_the_only_one_is_alerted_once(db):
    t = ops_tenant(db)
    _, owner = _team(db, t)
    db.query(ShiftPattern).filter_by(tenant_id=t.id).delete()
    db.commit()
    g = _guest(db, t)
    _check(db, t, g, SMOKE)
    (item,) = _items(db, t)
    assert db.query(OpsAlertSend).filter_by(item_id=item.id, user_id=owner.id, channel="push").count() == 1


@pytest.mark.parametrize("days_in,days_out,owner_told", [(1, 3, True), (-3, -1, True), (None, None, False)])
def test_the_guest_is_told_honestly_even_without_a_stay_today(db, days_in, days_out, owner_told):
    t, g, c, m = setup_thread(db, "there is a fire in the caravan")
    t_id, c_id = t.id, c.id
    if days_in is not None:
        _book(db, t, g.id, days_in=days_in, days_out=days_out)
    safety_watch.check(db, t.id, guest_id=g.id, conversation_id=c.id, message_id=m.id, text=m.body)
    db.commit()
    run_turn(db, t, c, m, reply="Enjoy!", intent={"intent": "general", "stay_issue": "none"})
    ack = db.query(Message).filter_by(conversation_id=c_id, sender_kind="ai_holding").one()
    assert "112" in ack.body and ("the owner" in ack.body) is owner_told
    assert db.query(OpsItem).filter_by(tenant_id=t_id).count() == 1
    assert db.query(AgentConsult).filter_by(tenant_id=t_id).count() == 0


def test_stop_does_not_hide_an_emergency_and_a_shared_place_is_not_one(db):
    t = ops_tenant(db)
    _team(db, t)
    _guest(db, t)
    place = {"name": "Apollo Hospital", "address": "MG Road", "latitude": 1, "longitude": 2}
    _say(db, t, "", type="location", location=place)
    assert _items(db, t) == []
    _say(db, t, "stop messaging me, there is a fire")
    assert len(_items(db, t)) == 1


def test_a_failed_alert_keeps_the_message_and_is_tried_again(db):
    t = ops_tenant(db)
    _team(db, t)
    _guest(db, t)
    with (
        patch.object(esc, "create_item", side_effect=RuntimeError("boom")),
        patch.object(safety_task, "queue_check") as again,
    ):
        _say(db, t, SMOKE)
    m = db.query(Message).filter_by(tenant_id=t.id, body=SMOKE).one()
    again.assert_called_once_with(t.id, m.id)
    assert _items(db, t) == []
    t_id, m_id = t.id, m.id
    with patch.object(safety_task, "SessionLocal", return_value=db), patch.object(db, "close"):
        assert safety_task.check_message.run(t_id, m_id)["alerts"] >= 2
        assert safety_task.check_message.run(t_id, m_id)["alerts"] == 0
    assert db.query(OpsItem).filter_by(tenant_id=t_id).count() == 1


def test_an_alert_that_fails_at_the_last_write_is_tried_again(db):
    t = ops_tenant(db)
    _team(db, t)
    _guest(db, t)
    with (
        patch.object(safety_watch, "append_audit", side_effect=lambda db, **kw: db.add(OpsItem())),
        patch.object(safety_task, "queue_check") as again,
    ):
        _say(db, t, SMOKE)
    m = db.query(Message).filter_by(tenant_id=t.id, body=SMOKE).one()
    again.assert_called_once_with(t.id, m.id)
    assert _items(db, t) == []


def test_message_and_alert_are_saved_together(db):
    """If the server stops before the save, neither exists, so the retry starts clean."""
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    order = []
    real = db.commit
    with patch.object(db, "commit", side_effect=lambda: (order.append(len(db.query(OpsItem).all())), real())):
        safety_watch.on_inbound(db, t.id, guest_id=g.id, conversation_id="c", message_id="m", text=SMOKE)
    assert order == [1]  # the first commit already carries the item


def test_another_workspace_is_never_alerted(db):
    t, other = ops_tenant(db), ops_tenant(db)
    _team(db, t)
    _team(db, other)
    _guest(db, t)
    _say(db, t, SMOKE)
    assert len(_items(db, t)) == 1 and _items(db, other) == []
    assert db.query(OpsAlertSend).filter_by(tenant_id=other.id).count() == 0


def test_the_ai_step_finds_the_open_item_and_opens_no_second_one(db):
    t, g, c, m = setup_thread(db, "sparks are coming out of the AC")
    _book(db, t, g.id)
    t_id = t.id
    safety_watch.check(db, t.id, guest_id=g.id, conversation_id=c.id, message_id="earlier", text=m.body)
    db.commit()
    run_turn(db, t, c, m, reply="Try the switch.", intent={"intent": "complaint", "stay_issue": "maintenance"})
    (item,) = _items(db, db.get(Tenant, t_id))
    assert item.source_ref == "msg:earlier"


@pytest.mark.parametrize(
    "text,answer,status",
    [
        ("Yes the gas leak is fixed, thank you", "confirmed", "resolved"),
        (
            "Yes thank you so much the gas leak is fixed now and your team was really quick and kind",
            "confirmed",
            "resolved",
        ),
    ],
)
def test_the_ai_step_takes_yes_fixed_as_good_news(db, text, answer, status):
    t, g, c, m = setup_thread(db, text)
    _book(db, t, g.id)
    t_id = t.id
    now = datetime.now(UTC)
    safety_watch.check(db, t.id, guest_id=g.id, conversation_id=c.id, message_id="first", text="gas leak", now=now)
    (item,) = _items(db, t)
    esc.resolve(db, item)
    safety_watch.check(db, t.id, guest_id=g.id, conversation_id=c.id, message_id=m.id, text=m.body, now=now)
    db.commit()
    assert tickets.on_guest_message(db, t.id, g.id, m.body) == answer
    run_turn(db, t, c, m, reply="Glad it is sorted!", intent={"intent": "general"})
    assert [i.status for i in _items(db, db.get(Tenant, t_id))] == [status]
    said = [x.body for x in db.query(Message).filter_by(tenant_id=t_id, direction=MessageDirection.OUTBOUND)]
    assert said == ["Glad it is sorted!"]
    assert db.query(AgentConsult).filter_by(tenant_id=t_id).count() == 0


def test_a_second_emergency_reaches_an_owner_who_works_alone(db):
    t = ops_tenant(db)
    owner = _team(db, t)[1]
    db.query(ShiftPattern).delete()
    db.query(StaffDuty).delete()
    db.commit()
    g = _guest(db, t, booked=False)
    _check(db, t, g, "there is a fire")
    (item,) = _items(db, t)
    esc.acknowledge(db, item, user_id=owner.id, now=NIGHT + timedelta(minutes=1))
    db.commit()
    again = _check(db, t, g, "he is not breathing", NIGHT + timedelta(minutes=10))
    assert {s.user_id for s in db.query(OpsAlertSend).filter(OpsAlertSend.id.in_(again))} == {owner.id}


def test_no_more_hot_water_is_not_a_yes():
    for text in ("No more hot water, please get it fixed", "no more ac now ok please check", "No more power, thanks"):
        assert tickets.guest_answer(text) == "no"
    assert tickets.guest_answer("Yes all good, no more smoke smell") == "yes"


def test_other_tickets_still_close_on_a_happy_answer():
    for text in (
        "AC is working again, thanks",
        "yes hot water is back again",
        "yes, wifi is back, thanks again",
        "yes all good, nothing else needed",
        "yes done. don't worry",
        "yes it isn't leaking now",
        "Power came back, thank you",
        "water came back, all good",
    ):
        assert tickets.guest_answer(text) == "yes", text
    for text in ("Not ok", "AC isn't working", "it won't work", "nobody came", "not fixed yet"):
        assert tickets.guest_answer(text) == "no", text


def test_a_no_alerts_even_after_every_repeat_was_used(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    _check(db, t, g, SMOKE)
    (item,) = _items(db, t)
    last = roster_service.chain_length(db, t.id, item.duty, item.property_id) - 1
    item.repeat_count, item.escalation_exhausted, item.current_step = esc.MAX_REPEATS, True, last
    item.status, item.resolved_at = "confirming", datetime.now(UTC)
    db.commit()
    before = db.query(OpsAlertSend).filter_by(item_id=item.id).count()
    assert tickets.on_guest_message(db, t.id, g.id, "No") == "reopened"
    db.refresh(item)
    assert item.status == "open" and not item.escalation_exhausted
    assert db.query(OpsAlertSend).filter_by(item_id=item.id).count() > before


def test_a_different_emergency_does_not_wait_for_the_five_minutes(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    _check(db, t, g, "There is smoke in the kitchen")
    (item,) = _items(db, t)
    assert _check(db, t, g, "there is smoke in the kitchen!!", NIGHT + timedelta(minutes=1)) == []
    assert _check(db, t, g, "My son is unconscious", NIGHT + timedelta(minutes=2))
    db.refresh(item)
    assert item.summary == "My son is unconscious"
    esc.acknowledge(db, item, user_id="u-1", now=NIGHT + timedelta(minutes=3))
    db.commit()
    assert _check(db, t, g, "he is not breathing", NIGHT + timedelta(minutes=4))  # also when somebody has accepted it


def test_the_first_danger_said_again_is_a_repeat(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    _check(db, t, g, "there is smoke in the kitchen")
    assert _check(db, t, g, "my son is unconscious", NIGHT + timedelta(seconds=30))
    assert _check(db, t, g, "there is smoke in the kitchen still", NIGHT + timedelta(seconds=60)) == []


def test_good_news_and_a_question_open_no_second_emergency(db):
    text = "Yes the gas leak is fixed now, thank you\nWhat time is breakfast?"
    t, g, c, m = setup_thread(db, text)
    _team(db, t)
    _book(db, t, g.id)
    safety = {"category": "safety_medical", "keyword": "gas leak"}
    kw = dict(message_id=m.id, details=None)
    assert tickets.open_for_chat(db, t, c, g.id, burst_text=text, escalation=safety, **kw) is None
    assert _items(db, t) == []
    worse = "the smoke is gone\nmy son is unconscious"
    assert tickets.open_for_chat(db, t, c, g.id, burst_text=worse, escalation=safety, **kw) is not None


def test_the_item_keeps_every_problem_sent_just_before_the_emergency(db):
    text = "Toilet is blocked and overflowing\ngeyser gives shock"
    t, g, c, m = setup_thread(db, text)
    _team(db, t)
    _book(db, t, g.id)
    _check(db, t, g, "geyser gives shock", message_id=m.id)
    kw = dict(message_id=m.id, burst_text=text, details={"stay_issue": "maintenance"}, escalation=None)
    assert tickets.open_for_chat(db, t, c, g.id, **kw).critical
    (item,) = _items(db, t)
    assert item.summary == "geyser gives shock\nToilet is blocked and overflowing"


def test_the_alert_shows_the_emergency_and_not_the_chat_before_it(db):
    chat = "Hi sir, we reached the villa around 4 and the caretaker showed us the rooms, everything is neat. " * 6
    text = f"{chat}\nthere is a fire in the kitchen"
    t, g, c, m = setup_thread(db, text)
    _team(db, t)
    _book(db, t, g.id)
    kw = dict(burst_text=text, details=None, escalation=escalation_policy.should_escalate(text, None, t))
    assert tickets.open_for_chat(db, t, c, g.id, message_id=m.id, **kw).created  # opened by the AI step
    (item,) = _items(db, t)
    assert item.summary.startswith("there is a fire in the kitchen")
    item.summary = "there is a fire in the kitchen"
    db.commit()
    tickets.open_for_chat(db, t, c, g.id, message_id="m-later", **kw)  # joined by the AI step
    db.refresh(item)
    assert item.summary.startswith("there is a fire in the kitchen")
    assert safety_watch.danger_first("Hello\nPapa has gone very pale") == "Papa has gone very pale\nHello"


@pytest.mark.parametrize(
    "text, answer",
    [
        ("Thank you for your help", None),  # neither yes nor no, like "Thank you"
        ("Thanks for coming so quickly", None),
        ("thanks for sending someone", None),
        ("Yes thank you for coming", "yes"),
        ("Yes, nothing to worry", "yes"),
        ("All good now, thanks for your quick help", "yes"),
        ("Thanks for coming but it is still leaking", "no"),
        ("thanks for the help, please send him again", "no"),
        ("we are waiting for help", "no"),
        ("thanks for nothing", "no"),
        ("Thank you for coming, the smell is back", "no"),
    ],
)
def test_thanks_after_an_emergency_does_not_start_the_alarm_again(text, answer):
    assert tickets.guest_answer(text, safety=True) == answer


@pytest.mark.parametrize(
    "text, issue, category, severity",
    [
        ("Ok thanks\nPapa has gone very pale and cold", "safety", "safety", "critical"),  # only the AI understands it
        ("Ok\nplease send fire extinguisher fast", None, "safety", "critical"),
        ("Ok\nthere was a theft", None, "safety", "critical"),
        ("Yes the gas leak is fixed now, thank you\nBut the AC is not cooling", "maintenance", "maintenance", None),
        ("Smoke is gone, thanks\nbathroom tap broken", "maintenance", "maintenance", None),
    ],
)
def test_good_news_first_never_hides_what_comes_after_it(db, text, issue, category, severity):
    t, g, c, m = setup_thread(db, text)
    _team(db, t)
    _book(db, t, g.id)
    details = {"stay_issue": issue} if issue else None
    escalation = escalation_policy.should_escalate(text, None, t)
    kw = dict(message_id=m.id, burst_text=text, details=details, escalation=escalation)
    assert tickets.open_for_chat(db, t, c, g.id, **kw) is not None
    (item,) = _items(db, t)
    assert item.category == category and (severity is None or item.severity == severity)


def test_the_message_that_opened_it_does_not_alert_twice(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    _check(db, t, g, SMOKE, message_id="m-1")
    (item,) = _items(db, t)
    item.status = "confirming"
    db.commit()
    assert safety_watch.join(db, item, "m-1", SMOKE, True, NIGHT + timedelta(hours=1)) == []
    assert item.status == "confirming"


def test_thanks_or_another_question_is_neither_yes_nor_no():
    for text in (
        "thanks",
        "what time is checkout",
        "the gas is out",
        "ok now it is too much",
        "Ok sir is it safe now",
        "Thanks. Is it safe now",
    ):
        assert tickets.guest_answer(text, safety=True) is None


def test_good_news_wakes_nobody(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    assert _check(db, t, g, "The gas leak is fixed now, thank you") == [] and _items(db, t) == []
    _check(db, t, g, "there is a gas leak")
    later = NIGHT + timedelta(minutes=20)
    assert _check(db, t, g, "The gas leak is fixed now, thank you", later) == []
    (item,) = _items(db, t)
    assert item.status == "open" and "leak" in item.summary  # staff close it, not a guest's message


def test_the_second_alert_shows_the_new_message(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t, booked=False)
    _check(db, t, g, "Is there a hospital nearby?")
    new = "My father is unconscious, please come fast"
    assert _check(db, t, g, new, NIGHT + timedelta(minutes=20))
    (item,) = _items(db, t)
    assert item.summary == new and item.title.startswith("Possible emergency") and item.severity == "critical"


def test_the_ai_step_joins_an_emergency_the_words_do_not_know(db):
    text = "Papa has gone very pale and cold"
    t, g, c, m = setup_thread(db, text)
    _team(db, t)
    _book(db, t, g.id)
    _check(db, t, g, SMOKE)
    turn = tickets.open_for_chat(
        db, t, c, g.id, message_id=m.id, burst_text=text, details={"stay_issue": "safety"}, escalation=None
    )
    (item,) = [i for i in _items(db, t) if i.guest_id == g.id]
    assert escalation_policy.find_safety(text) is None and turn.item_id == item.id and item.summary == text


def test_a_review_of_an_old_stay_is_a_complaint_not_an_emergency(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t)
    today = booking_agenda_service.tenant_today(db, t.id)
    stay = db.query(Stay).filter_by(tenant_id=t.id, guest_id=g.id).one()
    stay.check_in, stay.check_out = today - timedelta(days=5), today - timedelta(days=3)
    db.commit()
    tickets.open_for_chat(
        db,
        t,
        Conversation(id=None),
        g.id,
        message_id=str(uuid.uuid4()),
        burst_text="2, one evening there was a burning smell in the room",
        details=None,
        escalation=None,
        stay=stay,
    )
    (item,) = _items(db, t)
    assert item.category == "complaint" and item.severity == "high"


def test_an_owner_who_is_also_on_duty_is_alerted_once(db):
    t = ops_tenant(db)
    boss, owner = _team(db, t)
    boss.user_id = owner.id
    db.commit()
    g = _guest(db, t)
    sends = _check(db, t, g, SMOKE)
    channels = [s.channel for s in db.query(OpsAlertSend).filter(OpsAlertSend.id.in_(sends))]
    assert channels and len(channels) == len(set(channels))


def test_erasing_a_guest_removes_their_name_and_words(db):
    t = ops_tenant(db)
    _team(db, t)
    g = _guest(db, t, booked=False)
    g.name = "Asha Menon"
    db.commit()
    _check(db, t, g, SMOKE)
    _check(db, t, g, "my name is Asha, he is not breathing", NIGHT + timedelta(minutes=9))
    (item,) = _items(db, t)
    assert "Asha" in item.title
    dpdp_erasure_service.erase_guest(db, t.id, g.id)
    db.commit()
    db.expire_all()
    (item,) = _items(db, t)
    kept = f"{item.title} {item.summary} {[e.detail for e in db.query(OpsEscalationEvent).filter_by(item_id=item.id)]}"
    assert "Asha" not in kept and "breathing" not in kept


# ── Instagram and personal WhatsApp ───────────────────────────────────────────


def _dm(db, t, integration, **payload):
    from app.workers.tasks.process_instagram_dm import process_instagram_dm

    data = {
        "ig_account_id": integration.config["instagram_business_account_id"],
        "sender_id": "ig-1",
        "message_id": uuid.uuid4().hex,
        "text": SMOKE,
        **payload,
    }
    with (
        patch("app.workers.tasks.process_instagram_dm.SessionLocal", return_value=db),
        patch.object(db, "close"),
        patch("app.workers.tasks.process_instagram_dm.backfill_instagram_guest_name.apply_async"),
        patch("app.workers.tasks.concierge_draft.concierge_draft.apply_async"),
    ):
        process_instagram_dm.run(data)


def test_instagram_rings_for_a_live_message_and_never_for_an_import(db):
    t = ops_tenant(db)
    _team(db, t)
    integration = _make_ig_integration(db, t.id, ig_account_id=f"ig-{uuid.uuid4().hex[:8]}")
    db.commit()
    old = datetime.now(UTC) - timedelta(hours=2)
    _dm(db, t, integration, suppress_automation=True)
    _dm(db, t, integration, timestamp=int(old.timestamp() * 1000))
    assert _items(db, t) == []
    _dm(db, t, integration, timestamp=int(datetime.now(UTC).timestamp() * 1000))
    assert [i.severity for i in _items(db, t)] == ["critical"]


def test_fire_alone_is_praise_on_instagram_and_an_alarm_on_whatsapp(db):
    t = ops_tenant(db)
    _team(db, t)
    integration = _make_ig_integration(db, t.id, ig_account_id=f"ig-{uuid.uuid4().hex[:8]}")
    db.commit()
    now = int(datetime.now(UTC).timestamp() * 1000)
    _dm(db, t, integration, text="Fire!!", timestamp=now)
    assert [i.severity for i in _items(db, t)] == ["normal"]
    _say(db, t, "Fire!!")
    assert [i.severity for i in _items(db, t)] == ["normal", "critical"]


def test_personal_whatsapp_rings_for_a_live_guest_only(db):
    from app.services import whatsapp_personal_service as svc
    from tests.services.test_whatsapp_personal_service import _make_agent, _make_session, _make_tenant

    t = _make_tenant(db)
    _team(db, t)
    session = _make_session(db, t.id, _make_agent(db, t.id).id)

    def say(**kw):
        row = {
            "bridge_message_id": uuid.uuid4().hex,
            "direction": "inbound",
            "body": SMOKE,
            "occurred_at": datetime.now(UTC),
            "from_phone": "+919811100022",
            "chat_jid": "919811100022@s.whatsapp.net",
            **kw,
        }
        return svc.ingest_chat_message(db, session, **row)

    say(history=True)
    say(direction="outbound")
    say(occurred_at=datetime.now(UTC) - timedelta(hours=3))
    say(chat_type="group", chat_jid="1@g.us")
    assert _items(db, t) == []
    assert say() is not None
    assert len(_items(db, t)) == 1


def test_a_personal_emergency_survives_a_failure_later_on(db):
    """The bridge never sends a message twice, so the alert is saved before anything else can fail."""
    from app.services import lead_reopen
    from app.services import whatsapp_personal_service as svc
    from tests.services.test_whatsapp_personal_service import _make_agent, _make_session, _make_tenant

    t = _make_tenant(db)
    _team(db, t)
    session = _make_session(db, t.id, _make_agent(db, t.id).id)
    db.commit()
    row = {"bridge_message_id": "b1", "body": SMOKE, "from_phone": "+919811100033", "occurred_at": datetime.now(UTC)}
    commits = []
    real = db.commit
    with (
        patch.object(db, "commit", side_effect=lambda: (commits.append(db.query(OpsItem).count()), real())),
        patch.object(lead_reopen, "on_contact", side_effect=RuntimeError("boom")),
        pytest.raises(RuntimeError),
    ):
        svc.ingest_chat_message(db, session, **row)
    assert commits[-1] == 1
    assert db.query(Message).filter_by(tenant_id=t.id).count() == 1


# ── Follow-ups from the 25 Dec release check ──────────────────────────────────


def test_trapped_inside_and_want_to_die_are_their_own_kinds_not_the_flood_one():
    flood = escalation_policy.find_safety("Water is entering")["kind"]
    assert escalation_policy.find_safety("We are trapped inside")["kind"] != flood
    assert escalation_policy.find_safety("we are trapped inside")["kind"] == escalation_policy.find_safety("we are trapped")["kind"]
    assert escalation_policy.find_safety("my son wants to die")["kind"] == escalation_policy.find_safety("I am suicidal")["kind"]
    assert escalation_policy.find_safety("he wants to die laughing") is None


def test_ground_floor_room_with_fire_is_still_found_but_a_room_wish_is_not_danger():
    assert escalation_policy.find_safety("fire in the ground floor room")
    assert escalation_policy.find_safety("there is smoke in the ground floor room")
    assert escalation_policy.find_safety("We need a ground floor room, we are old") is None


@pytest.mark.parametrize(
    "text",
    ["My daughter is missing room 204", "My daughter is missing on the ground floor", "My daughter is missing 5 minutes ago"],
)
def test_a_missing_person_followed_by_a_place_or_time_is_found(text):
    assert escalation_policy.find_safety(text)["strong"]


def test_a_missing_name_in_a_list_is_still_not_danger():
    assert escalation_policy.find_safety("my son is missing in the guest list") is None


def test_open_for_chat_compares_the_summary_line_by_line(db):
    text = "toilet\ngeyser gives shock"
    t, g, c, m = setup_thread(db, text)
    _team(db, t)
    _book(db, t, g.id)
    _check(db, t, g, "geyser gives shock", message_id=m.id)
    (item,) = _items(db, t)
    item.summary = "toilet"  # a single word that is only a substring of the burst, as a line it is the first line
    db.commit()
    kw = dict(message_id=m.id, burst_text="toilets are clean\n" + text, details={"stay_issue": "maintenance"}, escalation=None)
    tickets.open_for_chat(db, t, c, g.id, **kw)
    db.refresh(item)
    assert item.summary.startswith("geyser gives shock")  # "toilet" is a whole line of the burst: replaced by the danger


def test_danger_first_falls_back_to_the_last_line_that_is_not_good_news():
    assert safety_watch.danger_first("Hello\nYes it is fixed, thanks") == "Hello\nYes it is fixed, thanks"
    assert safety_watch.danger_first("Hello sir\nHow are you\nYes fixed, thanks").splitlines()[0] == "How are you"


def test_thanks_for_coming_only_allows_to_help_after_it():
    assert safety_watch.good_news("Ok thanks for coming to help") is True
    assert safety_watch.good_news("Ok thanks for coming help us") is False


@pytest.mark.parametrize("text", ["the condition is bad", "he is unwell", "waiting outside", "left without fixing"])
def test_after_thanks_these_words_are_still_asking_for_help(text):
    assert tickets.guest_answer(f"thanks, {text}", safety=True) == "no"
