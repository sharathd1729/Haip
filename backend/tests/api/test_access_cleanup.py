"""Access cleanup (migration 229): the inline role-name checks left after phase 0b are capabilities, and every action on
one conversation by id honours the Inbox list's visibility (inbox_service.apply_access).

Built-in roles keep exactly today's behaviour with the default matrix; an owner-made role gets the action once granted
the key; a built-in role loses it when the owner switches the cell off."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.models.capability import RoleCapability
from app.models.conversation import ChannelType
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquiryStage
from app.models.pipeline_stage import PipelineStage
from app.models.user import UserRole
from app.services import authz_service, quote_calc_service
from app.services.inquiry_service import InvalidStageTransition, may_reverse, update_stage_by_id
from app.services.pipeline_stage_service import seed_default_pipeline_stages
from tests.api.test_capability_scope import _conv, _grant, _h, _tenant, _user


@pytest.fixture(autouse=True)
def _no_cache(monkeypatch):
    monkeypatch.setattr(authz_service, "_rget", lambda key: None)
    monkeypatch.setattr(authz_service, "_rset", lambda *a, **k: None)


def _revoke(db, tenant_id, role, key):
    db.query(RoleCapability).filter_by(tenant_id=tenant_id, role=role, capability_key=key).update({"allowed": False})
    db.commit()


# ── Single-conversation actions follow the Inbox list's visibility ──────────────────────────────────────────────────


def _actions(conv_id):
    msg = str(uuid.uuid4())
    return [
        ("post", f"/api/v1/conversations/{conv_id}/messages", {"body": "Hello"}),
        ("post", f"/api/v1/conversations/{conv_id}/messages/{msg}/approve", {}),
        ("post", f"/api/v1/conversations/{conv_id}/messages/{msg}/reject", {}),
        ("post", f"/api/v1/conversations/{conv_id}/messages/{msg}/retry", None),
        ("patch", f"/api/v1/conversations/{conv_id}", {"status": "resolved"}),
        ("post", f"/api/v1/conversations/{conv_id}/snooze", {"until": "2030-01-01T09:00:00+05:30"}),
        ("get", f"/api/v1/conversations/{conv_id}/timeline", None),
    ]


def _call(client, user, method, url, body):
    kw = {"headers": _h(user)}
    if body is not None:
        kw["json"] = body
    return getattr(client, method)(url, **kw)


def test_own_scope_person_cannot_act_on_a_teammates_chat(client, db):
    t = _tenant(db)
    owner, social = _user(db, t.id), _user(db, t.id, role="social_media")  # template: Instagram only, own scope
    teammates = _conv(db, t.id, ChannelType.INSTAGRAM, assigned_to=owner.id)
    for method, url, body in _actions(teammates.id):
        assert _call(client, social, method, url, body).status_code == 404, url
    # Their own chat and an unassigned one open, like the list.
    mine = _conv(db, t.id, ChannelType.INSTAGRAM, assigned_to=social.id)
    new = _conv(db, t.id, ChannelType.INSTAGRAM)
    for conv in (mine, new):
        r = client.patch(f"/api/v1/conversations/{conv.id}", json={"assigned_to": social.id}, headers=_h(social))
        assert r.status_code == 200, r.text
    # Once the owner gives the role everyone's chats, the teammate's chat opens too.
    _grant(db, t.id, "social_media", "conversations.scope.all")
    r = client.patch(f"/api/v1/conversations/{teammates.id}", json={"status": "resolved"}, headers=_h(social))
    assert r.status_code == 200, r.text


def test_chat_on_a_channel_the_role_lacks_is_closed_to_actions(client, db):
    t = _tenant(db)
    social = _user(db, t.id, role="social_media")  # no conversations.whatsapp
    wa = _conv(db, t.id, ChannelType.WHATSAPP)
    for method, url, body in _actions(wa.id):
        assert _call(client, social, method, url, body).status_code == 404, url
    assert client.post(f"/api/v1/conversations/{wa.id}/send-packages", headers=_h(social)).status_code in (403, 404)


def test_built_in_roles_still_act_on_every_chat(client, db):
    t = _tenant(db)
    owner = _user(db, t.id)
    for role in (UserRole.OWNER, UserRole.MANAGER, UserRole.RESERVATIONS, UserRole.CONCIERGE, UserRole.FOH):
        person = _user(db, t.id, role)
        conv = _conv(db, t.id, ChannelType.WHATSAPP, assigned_to=owner.id)
        r = client.patch(f"/api/v1/conversations/{conv.id}", json={"status": "resolved"}, headers=_h(person))
        assert r.status_code == 200, (role, r.text)


def test_conversation_actions_never_cross_tenants(client, db):
    mine, theirs = _tenant(db), _tenant(db)
    conv = _conv(db, theirs.id, ChannelType.WHATSAPP)
    owner = _user(db, mine.id)
    for method, url, body in _actions(conv.id):
        assert _call(client, owner, method, url, body).status_code == 404, url


# ── leads.reopen: move a lead back / reopen a lost one (inquiry_service) ─────────────────────────────────────────────


def _lead_at(db, tid, key):
    if not db.query(PipelineStage).filter_by(tenant_id=tid).count():
        seed_default_pipeline_stages(db, tid)
        db.commit()
    st = {s.key: s for s in db.query(PipelineStage).filter_by(tenant_id=tid)}
    g = Guest(id=str(uuid.uuid4()), tenant_id=tid, name="Meera Iyer", phone=f"+9198{uuid.uuid4().int % 10**8:08d}")
    db.add(g)
    db.flush()
    inq = Inquiry(
        id=str(uuid.uuid4()),
        tenant_id=tid,
        guest_id=g.id,
        stage_id=st[key].id,
        stage=InquiryStage.LOST if st[key].is_closed_lost else InquiryStage.NEW,
        created_at=datetime.now(UTC) - timedelta(days=2),
    )
    db.add(inq)
    db.commit()
    return inq, st


def test_reverse_follows_leads_reopen(db):
    t = _tenant(db)
    owner, manager, agent = _user(db, t.id), _user(db, t.id, UserRole.MANAGER), _user(db, t.id, UserRole.RESERVATIONS)
    custom = _user(db, t.id, role="operations")
    assert may_reverse(db, t.id, owner.id, "owner") and may_reverse(db, t.id, manager.id, "manager")
    assert not may_reverse(db, t.id, agent.id, "reservations") and not may_reverse(db, t.id, custom.id, "operations")
    _grant(db, t.id, "operations", "leads.reopen")
    assert may_reverse(db, t.id, custom.id, "operations")
    _revoke(db, t.id, "manager", "leads.reopen")
    assert not may_reverse(db, t.id, manager.id, "manager")
    # A script naming a role with no user row keeps that role's default; "system" never reverses.
    assert may_reverse(db, t.id, None, "owner") and not may_reverse(db, t.id, None, "system")


def test_backward_move_needs_leads_reopen(db):
    t = _tenant(db)
    agent, custom = _user(db, t.id, UserRole.RESERVATIONS), _user(db, t.id, role="operations")
    inq, st = _lead_at(db, t.id, "unsuitable")
    back = st["active"] if st["active"].order < st["unsuitable"].order else st["general_enquiry"]
    with pytest.raises(InvalidStageTransition):
        update_stage_by_id(
            db,
            tenant_id=t.id,
            inquiry_id=inq.id,
            new_stage_id=back.id,
            actor_user_id=agent.id,
            actor_role="reservations",
            reason="guest is back",
        )
    _grant(db, t.id, "operations", "leads.reopen")
    update_stage_by_id(
        db,
        tenant_id=t.id,
        inquiry_id=inq.id,
        new_stage_id=back.id,
        actor_user_id=custom.id,
        actor_role="operations",
        reason="guest is back",
    )
    db.refresh(inq)
    assert inq.stage_id == back.id


def test_reverse_check_reads_only_the_actors_workspace(db):
    a, b = _tenant(db), _tenant(db)
    owner_b = _user(db, b.id)
    _revoke(db, a.id, "owner", "leads.reopen")  # workspace A's cell must not decide for B's owner
    assert may_reverse(db, b.id, owner_b.id, "owner")
    assert not may_reverse(db, a.id, _user(db, a.id).id, "owner")


# ── quotes.approve (quote_calc_service / booking_compose privileged) ─────────────────────────────────────────────────


def test_quote_approval_follows_quotes_approve(db):
    t = _tenant(db)
    owner, manager, agent = _user(db, t.id), _user(db, t.id, UserRole.MANAGER), _user(db, t.id, UserRole.RESERVATIONS)
    custom = _user(db, t.id, role="accounts")
    assert quote_calc_service.privileged(db, owner) and quote_calc_service.privileged(db, manager)
    assert not quote_calc_service.privileged(db, agent) and not quote_calc_service.privileged(db, custom)
    _grant(db, t.id, "accounts", "quotes.approve")
    assert quote_calc_service.privileged(db, custom)


def test_quote_approval_never_reads_another_workspace(db):
    a, b = _tenant(db), _tenant(db)
    _grant(db, a.id, "reservations", "quotes.approve")
    assert not quote_calc_service.privileged(db, _user(db, b.id, UserRole.RESERVATIONS))


# ── guests.identity: POST /leads/{id}/signals ───────────────────────────────────────────────────────────────────────


def test_add_signal_follows_guests_identity(client, db):
    t = _tenant(db)
    inq, _ = _lead_at(db, t.id, "active")
    url = f"/api/v1/leads/{inq.id}/signals"
    body = {"type": "email", "value": "meera@example.com"}
    assert client.post(url, json=body, headers=_h(_user(db, t.id, UserRole.CONCIERGE))).status_code == 403
    custom = _user(db, t.id, role="accounts")
    assert client.post(url, json=body, headers=_h(custom)).status_code == 403
    _grant(db, t.id, "accounts", "guests.identity")
    assert client.post(url, json=body, headers=_h(custom)).status_code != 403
    other = _tenant(db)  # another workspace's owner never reaches this lead
    assert client.post(url, json=body, headers=_h(_user(db, other.id))).status_code == 404


# ── reports.business: the whole-workspace view of the owner dashboards ──────────────────────────────────────────────


def test_lead_activity_owner_view_follows_reports_business(client, db):
    t = _tenant(db)
    owner, agent = _user(db, t.id), _user(db, t.id, UserRole.RESERVATIONS)
    custom = _user(db, t.id, role="accounts")
    url = f"/api/v1/leads-activity?date=2026-12-01&agent_id={owner.id}"
    assert client.get(url, headers=_h(_user(db, t.id, UserRole.MANAGER))).json()["agent_id"] == owner.id
    assert client.get(url, headers=_h(agent)).json()["agent_id"] == agent.id  # scoped to themselves
    assert client.get(url, headers=_h(custom)).json()["agent_id"] == custom.id
    _grant(db, t.id, "accounts", "reports.business")
    assert client.get(url, headers=_h(custom)).json()["agent_id"] == owner.id


# ── the new keys are in the catalogue, the defaults and the Roles editor ───────────────────────────────────────────


def test_cleanup_keys_are_mapped_and_defaulted():
    from app.services import access_map

    keys = {k for k, *_ in access_map.CLEANUP_CAPABILITIES}
    assert keys == {"leads.reopen", "quotes.approve", "guests.identity", "mcp.use"}
    assert keys <= set(access_map.all_mapped_keys())
    assert authz_service._DEFAULT_GRANTS["leads.reopen"] == {"owner", "manager"}
    assert authz_service._DEFAULT_GRANTS["guests.identity"] == {"owner", "manager", "reservations"}
    assert not any(k in authz_service._TEMPLATE_GRANTS[r] for r in authz_service._TEMPLATE_GRANTS for k in keys)
