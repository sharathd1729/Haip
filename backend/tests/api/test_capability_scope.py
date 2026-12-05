"""Phase 0b: owner-made roles actually work. Endpoint guards are capabilities (a custom role passes when the owner gives
it the key), and the saved scope / channel switches filter the lists: leads (leads.scope.all), inbox
(conversations.scope.all + one key per channel, counts too) and calls (calls.scope.all)."""
import uuid

import pytest

from app.core.security import create_access_token, get_password_hash
from app.models.call import Call, CallDirection
from app.models.capability import RoleCapability
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import authz_service
from tests.conftest import seed_capabilities


@pytest.fixture(autouse=True)
def _no_cache(monkeypatch):
    monkeypatch.setattr(authz_service, "_rget", lambda key: None)
    monkeypatch.setattr(authz_service, "_rset", lambda *a, **k: None)


def _tenant(db):
    t = Tenant(id=str(uuid.uuid4()), name="Neelgiri Stays", slug=f"n-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(t); db.flush()
    seed_capabilities(db, t.id)
    return t


def _user(db, tenant_id, role=UserRole.OWNER):
    u = User(id=str(uuid.uuid4()), tenant_id=tenant_id, name="Asha", email=f"u-{uuid.uuid4().hex[:6]}@t.test",
             hashed_password=get_password_hash("pw"), role=role, is_active=True)
    db.add(u); db.commit()
    return u


def _h(user):
    role = user.role.value if hasattr(user.role, "value") else user.role
    return {"Authorization": "Bearer " + create_access_token({"sub": user.id, "tenant_id": user.tenant_id, "role": role})}


def _grant(db, tenant_id, role, *keys):
    for key in keys:
        row = db.query(RoleCapability).filter_by(tenant_id=tenant_id, role=role, capability_key=key).first()
        if row is None:
            db.add(RoleCapability(id=str(uuid.uuid4()), tenant_id=tenant_id, role=role, capability_key=key, allowed=True))
        else:
            row.allowed = True
    db.commit()


def _guest(db, tenant_id):
    g = Guest(id=str(uuid.uuid4()), tenant_id=tenant_id, name="Ravi Kumar",
              phone=f"+9198{uuid.uuid4().int % 10**8:08d}")
    db.add(g); db.flush()
    return g


def _conv(db, tenant_id, channel, assigned_to=None, source=None):
    c = Conversation(id=str(uuid.uuid4()), tenant_id=tenant_id, guest_id=_guest(db, tenant_id).id, channel=channel,
                     assigned_to=assigned_to, source=source, is_open=True, last_message_at="2026-12-01T10:00:00+00:00")
    db.add(c); db.flush()
    db.add(Message(id=str(uuid.uuid4()), tenant_id=tenant_id, conversation_id=c.id, direction=MessageDirection.INBOUND,
                   channel=channel, body="Is the villa free on Saturday?"))
    db.commit()
    return c


def _call(db, tenant_id, agent_id):
    c = Call(id=str(uuid.uuid4()), tenant_id=tenant_id, agent_id=agent_id, ivr_provider="vobiz",
             ivr_call_id=f"c-{uuid.uuid4().hex[:10]}", direction=CallDirection.INBOUND,
             from_number="+919800000001", to_number="+918000000000", duration_seconds=60)
    db.add(c); db.commit()
    return c


# ── custom role on a converted endpoint ─────────────────────────────────────

def test_custom_role_gets_a_former_role_gated_endpoint_once_granted(client, db):
    t = _tenant(db)
    social = _user(db, t.id, role="social_media")
    assert client.get("/api/v1/instagram/automations/pause", headers=_h(social)).status_code == 200   # template grant
    assert client.get("/api/v1/settings/ai", headers=_h(social)).status_code == 403                  # no ai.read
    _grant(db, t.id, "social_media", "ai.read")
    assert client.get("/api/v1/settings/ai", headers=_h(social)).status_code == 200
    assert client.patch("/api/v1/settings/ai", json={}, headers=_h(social)).status_code == 403       # no ai.manage


def test_built_in_roles_keep_their_access_on_converted_endpoints(client, db):
    t = _tenant(db)
    assert client.get("/api/v1/settings/ai", headers=_h(_user(db, t.id, UserRole.MANAGER))).status_code == 200
    assert client.get("/api/v1/settings/ai", headers=_h(_user(db, t.id, UserRole.CONCIERGE))).status_code == 403
    assert client.get("/api/v1/audit/events", headers=_h(_user(db, t.id, UserRole.COMPLIANCE))).status_code == 200
    assert client.get("/api/v1/audit/events", headers=_h(_user(db, t.id, UserRole.MANAGER))).status_code == 403


# ── leads ────────────────────────────────────────────────────────────────────

def _lead(db, tenant_id, assigned_to=None):
    inq = Inquiry(id=str(uuid.uuid4()), tenant_id=tenant_id, guest_id=_guest(db, tenant_id).id,
                  stage=InquiryStage.NEW, source=InquirySource.PHONE, assigned_to=assigned_to)
    db.add(inq); db.commit()
    return inq


def test_leads_own_vs_all(client, db):
    t = _tenant(db)
    owner, agent = _user(db, t.id), _user(db, t.id, UserRole.RESERVATIONS)
    teammates = _lead(db, t.id, assigned_to=owner.id)
    mine = _lead(db, t.id, assigned_to=agent.id)
    feed = "/api/v1/leads/{}/feed"
    assert client.get(feed.format(mine.id), headers=_h(agent)).status_code == 200
    assert client.get(feed.format(teammates.id), headers=_h(agent)).status_code == 404       # only their own
    assert client.get(feed.format(teammates.id), headers=_h(owner)).status_code == 200
    _grant(db, t.id, "reservations", "leads.scope.all")
    assert client.get(feed.format(teammates.id), headers=_h(agent)).status_code == 200       # everyone's


def test_leads_never_cross_tenants(client, db):
    t, other = _tenant(db), _tenant(db)
    theirs = _lead(db, other.id)
    assert client.get(f"/api/v1/leads/{theirs.id}/feed", headers=_h(_user(db, t.id))).status_code == 404


# ── inbox ────────────────────────────────────────────────────────────────────

def _ids(client, user, query=""):
    res = client.get(f"/api/v1/conversations{query}", headers=_h(user))
    assert res.status_code == 200
    return {c["id"] for c in res.json()}


def test_inbox_channel_keys_hide_other_channels_and_counts(client, db):
    t = _tenant(db)
    owner, social = _user(db, t.id), _user(db, t.id, role="social_media")   # template: Instagram, own scope
    ig = _conv(db, t.id, ChannelType.INSTAGRAM)
    wa = _conv(db, t.id, ChannelType.WHATSAPP)
    personal = _conv(db, t.id, ChannelType.WHATSAPP, source="personal_bridge")
    assert _ids(client, owner) == {ig.id, wa.id}
    assert _ids(client, social) == {ig.id}
    assert _ids(client, social, "?source=personal_bridge") == set()
    assert _ids(client, owner, "?source=personal_bridge") == {personal.id}
    assert client.get(f"/api/v1/conversations/{wa.id}", headers=_h(social)).status_code == 404
    assert client.get(f"/api/v1/conversations/{ig.id}", headers=_h(social)).status_code == 200
    assert client.get("/api/v1/conversations/counts", headers=_h(social)).json()["unassigned"] == 1
    assert client.get("/api/v1/conversations/counts", headers=_h(owner)).json()["unassigned"] == 2


def test_inbox_own_vs_all(client, db):
    t = _tenant(db)
    owner, social = _user(db, t.id), _user(db, t.id, role="social_media")
    mine = _conv(db, t.id, ChannelType.INSTAGRAM, assigned_to=social.id)
    teammates = _conv(db, t.id, ChannelType.INSTAGRAM, assigned_to=owner.id)
    new = _conv(db, t.id, ChannelType.INSTAGRAM)
    assert _ids(client, social) == {mine.id, new.id}            # own + unassigned, never a teammate's
    _grant(db, t.id, "social_media", "conversations.scope.all")
    assert _ids(client, social) == {mine.id, teammates.id, new.id}


def test_inbox_never_crosses_tenants(client, db):
    t, other = _tenant(db), _tenant(db)
    theirs = _conv(db, other.id, ChannelType.INSTAGRAM)
    owner = _user(db, t.id)
    assert theirs.id not in _ids(client, owner)
    assert client.get(f"/api/v1/conversations/{theirs.id}", headers=_h(owner)).status_code == 404


# ── calls ────────────────────────────────────────────────────────────────────

def _call_ids(client, user):
    res = client.get("/api/v1/calls", headers=_h(user))
    assert res.status_code == 200
    return {c["id"] for c in res.json()["items"]}


def test_calls_own_vs_all(client, db):
    t = _tenant(db)
    owner, ops = _user(db, t.id), _user(db, t.id, role="operations")   # template: no calls.scope.all
    mine, theirs = _call(db, t.id, ops.id), _call(db, t.id, owner.id)
    assert _call_ids(client, owner) == {mine.id, theirs.id}
    assert _call_ids(client, ops) == {mine.id}
    assert client.get(f"/api/v1/calls/{theirs.id}", headers=_h(ops)).status_code == 404
    _grant(db, t.id, "operations", "calls.scope.all")
    assert _call_ids(client, ops) == {mine.id, theirs.id}


def test_every_built_in_role_still_sees_every_call(client, db):
    t = _tenant(db)
    owner = _user(db, t.id)
    call = _call(db, t.id, owner.id)
    for role in (UserRole.FOH, UserRole.COMPLIANCE, UserRole.READ_ONLY, UserRole.CONCIERGE):
        assert _call_ids(client, _user(db, t.id, role)) == {call.id}


def test_calls_never_cross_tenants(client, db):
    t, other = _tenant(db), _tenant(db)
    _call(db, other.id, None)
    assert _call_ids(client, _user(db, t.id)) == set()
