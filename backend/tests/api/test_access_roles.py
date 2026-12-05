"""Owner-defined access roles (migration 224, spec section 5): /roles CRUD, matrix edits for custom roles, the
last-owner and owner-role guards, custom roles vs require_roles, the access map, and tenant isolation."""
import uuid

import pytest
from sqlalchemy import text

from app.core.security import create_access_token, get_password_hash
from app.models.audit_event import AuditEvent
from app.models.capability import RoleCapability, TenantRole
from app.models.tenant import Tenant
from app.models.user import CustomRole, User, UserRole
from app.services import access_map, access_roles_service, authz_service
from tests.conftest import seed_capabilities


def _tenant(db):
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"t-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(t); db.flush()
    seed_capabilities(db, t.id)
    return t


def _user(db, tenant_id, role=UserRole.OWNER, active=True):
    u = User(id=str(uuid.uuid4()), tenant_id=tenant_id, name="U", email=f"u-{uuid.uuid4().hex[:6]}@t.com",
             hashed_password=get_password_hash("pw"), role=role, is_active=active)
    db.add(u); db.commit(); return u


def _h(user):
    return {"Authorization": "Bearer " + create_access_token(
        {"sub": user.id, "tenant_id": user.tenant_id, "role": user.role.value})}


@pytest.fixture(autouse=True)
def _no_cache(monkeypatch):
    """Capability lookups always read the DB (no Redis between tests)."""
    monkeypatch.setattr(authz_service, "_rget", lambda key: None)
    monkeypatch.setattr(authz_service, "_rset", lambda *a, **k: None)


# ── role column ──────────────────────────────────────────────────────────────

def test_role_column_keeps_enum_names_and_holds_custom_keys(db):
    t = _tenant(db)
    owner = _user(db, t.id)
    custom = _user(db, t.id, role="social_media")
    stored = dict(db.execute(text("SELECT id, role FROM users WHERE tenant_id = :t"), {"t": t.id}).all())
    assert stored[owner.id] == "OWNER"            # what the old SQLAlchemy Enum wrote: no data rewrite
    assert stored[custom.id] == "social_media"
    db.expire_all()
    assert db.get(User, owner.id).role is UserRole.OWNER
    back = db.get(User, custom.id).role
    assert isinstance(back, CustomRole) and back.value == "social_media" and back != UserRole.OWNER


# ── seeding ──────────────────────────────────────────────────────────────────

def test_new_tenant_gets_built_in_roles_and_templates(db):
    t = _tenant(db)
    keys = {r.key: r.is_system for r in db.query(TenantRole).filter_by(tenant_id=t.id)}
    assert keys["owner"] is True and keys["read_only"] is True
    assert {"social_media", "wa_campaigns", "operations", "accounts"} <= {k for k, s in keys.items() if not s}
    social = {k for (k,) in db.query(RoleCapability.capability_key)
              .filter_by(tenant_id=t.id, role="social_media", allowed=True)}
    assert "ig_automations.manage" in social and "conversations.instagram" in social
    assert "leads.scope.all" not in social and "settings.manage" not in social


def test_access_map_lists_each_key_once_and_only_known_keys():
    keys = access_map.all_mapped_keys()
    assert len(keys) == len(set(keys))
    assert set(keys) <= set(authz_service._DEFAULT_GRANTS)
    new = {k for k, *_ in access_map.NEW_CAPABILITIES}
    assert new <= set(authz_service._DEFAULT_GRANTS)


def test_access_map_endpoint_for_any_signed_in_person(client, db):
    t = _tenant(db)
    resp = client.get("/api/v1/capabilities/access-map", headers=_h(_user(db, t.id, UserRole.FOH)))
    assert resp.status_code == 200
    assert {m["key"] for m in resp.json()["modules"]} >= {"leads", "inbox", "ig_automations", "wa_campaigns"}


# ── /roles list ──────────────────────────────────────────────────────────────

def test_list_roles_with_member_counts(client, db):
    t = _tenant(db)
    owner = _user(db, t.id)
    _user(db, t.id, UserRole.CONCIERGE)
    _user(db, t.id, UserRole.CONCIERGE)
    resp = client.get("/api/v1/roles", headers=_h(owner))
    assert resp.status_code == 200
    rows = {r["key"]: r for r in resp.json()}
    assert resp.json()[0]["key"] == "owner"
    assert rows["concierge"]["member_count"] == 2 and rows["owner"]["member_count"] == 1
    assert "conversations.send" in rows["concierge"]["capabilities"]


def test_list_roles_forbidden_without_users_read(client, db):
    t = _tenant(db)
    assert client.get("/api/v1/roles", headers=_h(_user(db, t.id, UserRole.CONCIERGE))).status_code == 403


def test_list_roles_is_tenant_scoped(client, db):
    a, b = _tenant(db), _tenant(db)
    db.add(TenantRole(tenant_id=a.id, key="night_desk", label="Night desk")); db.commit()
    keys = {r["key"] for r in client.get("/api/v1/roles", headers=_h(_user(db, b.id))).json()}
    assert "night_desk" not in keys
    assert "night_desk" not in {r["key"] for r in access_roles_service.list_roles(db, b.id)}
    assert "night_desk" in {r["key"] for r in access_roles_service.list_roles(db, a.id)}


# ── create / rename / delete ─────────────────────────────────────────────────

def test_create_role_copies_access_and_audits(client, db, monkeypatch):
    cleared = []
    monkeypatch.setattr(access_roles_service, "invalidate_tenant", cleared.append)
    t = _tenant(db)
    owner = _user(db, t.id)
    resp = client.post("/api/v1/roles", json={"label": "Night desk", "copy_from": "foh"}, headers=_h(owner))
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["key"] == "night_desk" and body["is_system"] is False and body["member_count"] == 0
    foh = {k for (k,) in db.query(RoleCapability.capability_key).filter_by(tenant_id=t.id, role="foh", allowed=True)}
    assert set(body["capabilities"]) == foh
    assert cleared == [t.id]
    assert db.query(AuditEvent).filter_by(tenant_id=t.id, action="role.create").count() == 1
    # Same name again is refused; a built-in key is never reused for a custom role.
    assert client.post("/api/v1/roles", json={"label": "night desk"}, headers=_h(owner)).status_code == 409
    again = client.post("/api/v1/roles", json={"label": "Owner"}, headers=_h(owner))
    assert again.status_code == 409  # label clash with the built-in Owner role


def test_custom_label_matching_a_built_in_key_gets_a_different_key(client, db):
    t = _tenant(db)
    owner = _user(db, t.id)
    db.query(TenantRole).filter_by(tenant_id=t.id, key="manager").update({"label": "Boss"}); db.commit()
    resp = client.post("/api/v1/roles", json={"label": "Manager"}, headers=_h(owner))
    assert resp.status_code == 201 and resp.json()["key"] == "manager_2"


def test_create_role_forbidden_for_manager(client, db):
    t = _tenant(db)
    resp = client.post("/api/v1/roles", json={"label": "X"}, headers=_h(_user(db, t.id, UserRole.MANAGER)))
    assert resp.status_code == 403


def test_create_role_cannot_copy_another_tenants_role(client, db):
    a, b = _tenant(db), _tenant(db)
    db.add(TenantRole(tenant_id=a.id, key="night_desk", label="Night desk")); db.commit()
    resp = client.post("/api/v1/roles", json={"label": "Y", "copy_from": "night_desk"}, headers=_h(_user(db, b.id)))
    assert resp.status_code == 404


def test_rename_role(client, db):
    t = _tenant(db)
    owner = _user(db, t.id)
    resp = client.patch("/api/v1/roles/foh", json={"label": "Reception"}, headers=_h(owner))
    assert resp.status_code == 200 and resp.json()["label"] == "Reception" and resp.json()["key"] == "foh"
    ev = db.query(AuditEvent).filter_by(tenant_id=t.id, action="role.update").one()
    assert ev.payload["before"]["label"] == "Front desk"


def test_rename_forbidden_and_cross_tenant(client, db):
    a, b = _tenant(db), _tenant(db)
    db.add(TenantRole(tenant_id=a.id, key="night_desk", label="Night desk")); db.commit()
    assert client.patch("/api/v1/roles/foh", json={"label": "Z"},
                        headers=_h(_user(db, a.id, UserRole.MANAGER))).status_code == 403
    assert client.patch("/api/v1/roles/night_desk", json={"label": "Z"}, headers=_h(_user(db, b.id))).status_code == 404


def test_owner_role_cannot_be_deleted(client, db):
    t = _tenant(db)
    assert client.delete("/api/v1/roles/owner", headers=_h(_user(db, t.id))).status_code == 400


def test_delete_role_with_members_needs_reassign(client, db, monkeypatch):
    monkeypatch.setattr(access_roles_service, "invalidate_tenant", lambda t: None)
    t = _tenant(db)
    owner = _user(db, t.id)
    member = _user(db, t.id, role="operations")
    assert client.delete("/api/v1/roles/operations", headers=_h(owner)).status_code == 409
    resp = client.delete("/api/v1/roles/operations?reassign_to=foh", headers=_h(owner))
    assert resp.status_code == 204
    db.expire_all()
    assert db.get(User, member.id).role is UserRole.FOH
    assert db.query(TenantRole).filter_by(tenant_id=t.id, key="operations").first() is None
    assert db.query(RoleCapability).filter_by(tenant_id=t.id, role="operations").count() == 0


def test_delete_empty_role_and_cross_tenant(client, db, monkeypatch):
    monkeypatch.setattr(access_roles_service, "invalidate_tenant", lambda t: None)
    a, b = _tenant(db), _tenant(db)
    assert client.delete("/api/v1/roles/accounts", headers=_h(_user(db, b.id, UserRole.MANAGER))).status_code == 403
    db.query(TenantRole).filter_by(tenant_id=a.id, key="accounts").delete(); db.commit()
    assert client.delete("/api/v1/roles/accounts", headers=_h(_user(db, a.id))).status_code == 404
    assert db.query(TenantRole).filter_by(tenant_id=b.id, key="accounts").count() == 1
    assert client.delete("/api/v1/roles/accounts", headers=_h(_user(db, b.id))).status_code == 204


# ── matrix edits ─────────────────────────────────────────────────────────────

def test_matrix_edit_for_custom_role_audits_before_after_and_clears_cache(client, db, monkeypatch):
    cleared = []
    monkeypatch.setattr(access_roles_service, "invalidate_tenant", cleared.append)
    t = _tenant(db)
    resp = client.put("/api/v1/capabilities/matrix", headers=_h(_user(db, t.id)),
                      json={"edits": [{"role": "social_media", "capability_key": "wa_campaigns.read", "allowed": True}]})
    assert resp.status_code == 200, resp.text
    assert cleared == [t.id]
    ev = db.query(AuditEvent).filter_by(tenant_id=t.id, action="role_capabilities.change").one()
    assert ev.payload["edits"][0] == {"role": "social_media", "capability_key": "wa_campaigns.read",
                                      "before": False, "allowed": True}


def test_owner_role_cannot_lose_users_manage(client, db):
    t = _tenant(db)
    resp = client.put("/api/v1/capabilities/matrix", headers=_h(_user(db, t.id)),
                      json={"edits": [{"role": "owner", "capability_key": "users.manage", "allowed": False}]})
    assert resp.status_code == 400


def test_matrix_rejects_another_tenants_role(client, db):
    a, b = _tenant(db), _tenant(db)
    db.add(TenantRole(tenant_id=a.id, key="night_desk", label="Night desk")); db.commit()
    resp = client.put("/api/v1/capabilities/matrix", headers=_h(_user(db, b.id)),
                      json={"edits": [{"role": "night_desk", "capability_key": "leads.read", "allowed": True}]})
    assert resp.status_code == 400


def test_capability_change_reaches_the_person_without_relogin(client, db, monkeypatch):
    """The cache is cleared on change, so the next /capabilities/mine shows the new grant."""
    monkeypatch.setattr(access_roles_service, "invalidate_tenant", lambda t: None)
    t = _tenant(db)
    owner, social = _user(db, t.id), _user(db, t.id, role="social_media")
    before = {c["key"] for c in client.get("/api/v1/capabilities/mine", headers=_h(social)).json()}
    assert "ig_automations.manage" in before and "wa_campaigns.read" not in before
    client.put("/api/v1/capabilities/matrix", headers=_h(owner),
               json={"edits": [{"role": "social_media", "capability_key": "wa_campaigns.read", "allowed": True}]})
    after = {c["key"] for c in client.get("/api/v1/capabilities/mine", headers=_h(social)).json()}
    assert "wa_campaigns.read" in after


def test_custom_role_denied_by_require_roles_but_allowed_by_capability(client, db):
    t = _tenant(db)
    social = _user(db, t.id, role="social_media")
    assert client.get("/api/v1/users", headers=_h(social)).status_code == 403          # require_roles(owner, manager)
    assert client.get("/api/v1/roles", headers=_h(social)).status_code == 403          # no users.read yet
    db.query(RoleCapability).filter_by(tenant_id=t.id, role="social_media", capability_key="users.read") \
        .update({"allowed": True}); db.commit()
    assert client.get("/api/v1/roles", headers=_h(social)).status_code == 200


# ── Team page guards ─────────────────────────────────────────────────────────

def test_last_owner_cannot_lose_role_or_be_switched_off(client, db):
    t = _tenant(db)
    owner = _user(db, t.id)
    assert client.patch(f"/api/v1/users/{owner.id}", json={"role": "manager"}, headers=_h(owner)).status_code == 409
    assert client.patch(f"/api/v1/users/{owner.id}", json={"is_active": False}, headers=_h(owner)).status_code == 409
    second = _user(db, t.id)
    assert client.patch(f"/api/v1/users/{owner.id}", json={"role": "manager"}, headers=_h(second)).status_code == 200


def test_only_an_owner_gives_or_takes_the_owner_role(client, db):
    t = _tenant(db)
    _user(db, t.id)
    manager = _user(db, t.id, UserRole.MANAGER)
    agent = _user(db, t.id, UserRole.CONCIERGE)
    assert client.patch(f"/api/v1/users/{agent.id}", json={"role": "owner"}, headers=_h(manager)).status_code == 403
    invite = client.post("/api/v1/users/invitations", headers=_h(manager),
                         json={"name": "N", "email": "n@t.com", "role": "owner"})
    assert invite.status_code == 403


def test_team_page_can_assign_a_custom_role(client, db):
    t = _tenant(db)
    owner = _user(db, t.id)
    agent = _user(db, t.id, UserRole.CONCIERGE)
    resp = client.patch(f"/api/v1/users/{agent.id}", json={"role": "social_media"}, headers=_h(owner))
    assert resp.status_code == 200 and resp.json()["role"] == "social_media"
    assert client.patch(f"/api/v1/users/{agent.id}", json={"role": "no_such_role"}, headers=_h(owner)).status_code == 400
