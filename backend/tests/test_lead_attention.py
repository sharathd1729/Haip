"""GET /leads/attention and the Leads list's ``ids`` filter (Leads 360 canvas, 13 Dec 2026).

The bands come from the work queue (My day's one source), joined to each enquiry's stage: a lead whose number arrived 45
minutes ago with nobody contacting them is past the 15-minute new-lead target, so it is late in its stage.
"""
import uuid
from datetime import datetime, timedelta, timezone

from app.models.conversation import ChannelType, Conversation, Message
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.models.pipeline_stage import PipelineStage
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.core.security import create_access_token
from app.services import lead_attention


def _stage(db, tid, key="general_enquiry", label="General Enquiry", order=1):
    s = PipelineStage(id=str(uuid.uuid4()), tenant_id=tid, key=key, label=label, order=order, category="valid",
                      color="#145441")
    db.add(s); db.flush(); return s


def _lead(db, tid, stage, minutes=45, assigned_to=None, name="Lead"):
    now = datetime.now(timezone.utc)
    g = Guest(id=str(uuid.uuid4()), tenant_id=tid, name=name, phone=f"+9198{uuid.uuid4().int % 10**8:08d}",
              first_touch_channel="whatsapp", lead_identified_at=now - timedelta(minutes=minutes))
    db.add(g); db.flush()
    inq = Inquiry(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, stage=InquiryStage.NEW, stage_id=stage.id,
                  assigned_to=assigned_to, source=InquirySource.WA_DIRECT, created_at=now - timedelta(days=1))
    c = Conversation(id=str(uuid.uuid4()), tenant_id=tid, guest_id=g.id, channel=ChannelType.WHATSAPP, is_open=True)
    db.add_all([inq, c]); db.flush()
    db.add(Message(id=str(uuid.uuid4()), tenant_id=tid, conversation_id=c.id, direction="inbound",
                   channel=ChannelType.WHATSAPP, body="Is the villa free this weekend?",
                   created_at=now - timedelta(minutes=minutes)))
    db.flush()
    return inq


def _headers(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': user.id, 'tenant_id': user.tenant_id, 'role': user.role.value})}"}


def test_band_rule():
    assert lead_attention.band_for({"severity": "late", "lane": "now"}) == "late"
    assert lead_attention.band_for({"severity": "critical", "lane": "chase"}) == "late"
    assert lead_attention.band_for({"severity": "fresh", "lane": "now"}) == "due_now"
    assert lead_attention.band_for({"severity": "fresh", "lane": "today"}) == "due_today"


def test_late_lead_is_counted_in_its_stage(client, db, tenant_and_user, capabilities_seeded):
    tid = tenant_and_user["tenant"].id
    stage = _stage(db, tid)
    inq = _lead(db, tid, stage, minutes=45)
    db.commit()
    h = {"Authorization": f"Bearer {tenant_and_user['access_token']}"}
    r = client.get("/api/v1/leads/attention", headers=h)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["leads"][inq.id]["band"] == "late" and body["leads"][inq.id]["stage_key"] == "general_enquiry"
    # Nobody has attended it yet: it is late under New, not in its stage (the stage column leaves it out until someone
    # replies or calls; owner, 14 Dec 2026).
    assert body["leads"][inq.id]["new"] is True and body["new"] == {"late": 1, "due": 0}
    assert "general_enquiry" not in body["by_stage"] and body["totals"]["late"] == 1
    assert body["lists"]["late"] == [inq.id] and body["scope"] == "team"
    # the quick list opens exactly those leads; the stage counts still cover everything
    other = _lead(db, tid, stage, minutes=2, name="Fresh")
    db.commit()
    page = client.get(f"/api/v1/leads?ids={inq.id}", headers=h).json()
    assert [l["inquiry_id"] for l in page["leads"]] == [inq.id]
    assert client.get("/api/v1/leads?ids=", headers=h).json()["leads"] == []
    assert other.id not in {l["inquiry_id"] for l in page["leads"]}
    assert client.get("/api/v1/leads?ids=" + ",".join(["x"] * 201), headers=h).status_code == 422


def test_an_attended_lead_counts_in_its_stage(client, db, tenant_and_user, capabilities_seeded):
    tid = tenant_and_user["tenant"].id
    stage = _stage(db, tid)
    inq = _lead(db, tid, stage, minutes=90)
    conv = db.query(Conversation).filter_by(tenant_id=tid, guest_id=inq.guest_id).first()
    now = datetime.now(timezone.utc)
    db.add(Message(id=str(uuid.uuid4()), tenant_id=tid, conversation_id=conv.id, direction="outbound", sender_kind="human",
                   channel=ChannelType.WHATSAPP, body="Yes, it is free. How many of you?", created_at=now - timedelta(minutes=60)))
    db.add(Message(id=str(uuid.uuid4()), tenant_id=tid, conversation_id=conv.id, direction="inbound",
                   channel=ChannelType.WHATSAPP, body="Four adults", created_at=now - timedelta(minutes=45)))
    db.commit()
    body = client.get("/api/v1/leads/attention", headers={"Authorization": f"Bearer {tenant_and_user['access_token']}"}).json()
    info = body["leads"][inq.id]                     # waiting for our reply, but a person has answered before
    assert "new" not in info and sum(body["by_stage"]["general_enquiry"].values()) == 1 and body["new"] == {"late": 0, "due": 0}


def test_new_is_split_by_the_lead_rule(client, db, tenant_and_user, capabilities_seeded):
    """New, valid = nobody attended + the workspace's lead rule is met (default: phone + travel date); New, needs details =
    nobody attended + something the rule asks for is missing. Both lists come from the same New view (owner, 14 Dec 2026)."""
    from datetime import date

    tid = tenant_and_user["tenant"].id
    stage = _stage(db, tid)
    dated = _lead(db, tid, stage, minutes=45, name="Has dates")
    dated.check_in = (date.today() + timedelta(days=20)).isoformat()
    undated = _lead(db, tid, stage, minutes=45, name="No dates")
    db.commit()
    h = {"Authorization": f"Bearer {tenant_and_user['access_token']}"}

    body = client.get("/api/v1/leads/attention", headers=h).json()
    assert body["new"] == {"late": 2, "due": 0}
    assert body["new_valid"] == {"late": 1, "due": 0} and body["new_needs"] == {"late": 1, "due": 0}
    assert body["leads"][dated.id]["new_valid"] is True and body["leads"][undated.id]["new_valid"] is False

    ids = lambda v: {l["inquiry_id"] for l in client.get(f"/api/v1/leads?view=new&validity={v}", headers=h).json()["leads"]}
    assert ids("valid") == {dated.id} and ids("invalid") == {undated.id}


def test_the_board_can_ask_for_the_newest_lead_first(client, db, tenant_and_user, capabilities_seeded):
    tid = tenant_and_user["tenant"].id
    stage = _stage(db, tid)
    older = _lead(db, tid, stage, name="Older")
    newer = _lead(db, tid, stage, name="Newer")
    now = datetime.now(timezone.utc)
    older.created_at, older.updated_at = now - timedelta(days=3), now          # touched last, but arrived first
    newer.created_at, newer.updated_at = now - timedelta(hours=2), now - timedelta(days=1)
    db.commit()
    h = {"Authorization": f"Bearer {tenant_and_user['access_token']}"}
    order = lambda qs: [l["inquiry_id"] for l in client.get(f"/api/v1/leads?{qs}", headers=h).json()["leads"]]
    assert order("sort=newest") == [newer.id, older.id]
    assert order("") == [older.id, newer.id]                                       # default: last changed first
    assert client.get("/api/v1/leads?sort=oldest", headers=h).status_code == 422


def test_needs_sign_in(client):
    assert client.get("/api/v1/leads/attention").status_code == 401


def test_agent_sees_own_and_unowned_only(client, db, tenant_and_user, capabilities_seeded):
    tid = tenant_and_user["tenant"].id
    stage = _stage(db, tid)
    agent = User(id=str(uuid.uuid4()), tenant_id=tid, name="Agent", email=f"a-{uuid.uuid4().hex[:6]}@t.com",
                 role=UserRole.CONCIERGE, is_active=True)
    peer = User(id=str(uuid.uuid4()), tenant_id=tid, name="Peer", email=f"p-{uuid.uuid4().hex[:6]}@t.com",
                role=UserRole.CONCIERGE, is_active=True)
    db.add_all([agent, peer]); db.flush()
    mine = _lead(db, tid, stage, assigned_to=agent.id, name="Mine")
    theirs = _lead(db, tid, stage, assigned_to=peer.id, name="Theirs")
    db.commit()
    body = client.get("/api/v1/leads/attention", headers=_headers(agent)).json()
    assert mine.id in body["leads"] and theirs.id not in body["leads"] and body["scope"] == "mine"


def test_other_workspace_never_shows(client, db, tenant_and_user, capabilities_seeded):
    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"la-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(other); db.flush()
    foreign = _lead(db, other.id, _stage(db, other.id), minutes=45)
    db.commit()
    h = {"Authorization": f"Bearer {tenant_and_user['access_token']}"}
    assert foreign.id not in client.get("/api/v1/leads/attention", headers=h).json()["leads"]
    assert client.get(f"/api/v1/leads?ids={foreign.id}", headers=h).json()["leads"] == []
