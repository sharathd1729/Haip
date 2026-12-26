"""An invite to an email that had a login here before: the new person gets the invite's name and role and nothing the last
person left behind; an email that is already on the team can be neither invited nor taken over through an invite link."""
import uuid
from datetime import UTC, datetime, timedelta

from app.core.security import create_access_token, get_password_hash, verify_password
from app.models.audit_event import AuditEvent
from app.models.mobile_device import MobileDevice
from app.models.tenant import Tenant
from app.models.user import RefreshToken, User, UserInvitation, UserRole
from tests.conftest import seed_capabilities


def _tenant(db):
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"t-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(t)
    db.flush()
    seed_capabilities(db, t.id)
    return t


def _user(db, tenant_id, email, role, **kw):
    u = User(id=str(uuid.uuid4()), tenant_id=tenant_id, name="Old Person", email=email, role=role,
             hashed_password=get_password_hash("old-pass"), **kw)
    db.add(u)
    db.commit()
    return u


def _invite(db, tenant_id, by, email):
    inv = UserInvitation(tenant_id=tenant_id, invited_by=by.id, email=email, name="New Person", role=UserRole.RESERVATIONS,
                         token=uuid.uuid4().hex, expires_at=datetime.now(UTC) + timedelta(days=1))
    db.add(inv)
    db.commit()
    return inv


def _accept(client, inv):
    return client.post("/api/v1/auth/accept-invitation", json={"token": inv.token, "password": "new-pass-123"})


def test_reused_email_gets_the_invited_role_and_none_of_the_old_access(client, db):
    t, other = _tenant(db), _tenant(db)
    owner = _user(db, t.id, "owner@t.com", UserRole.OWNER)
    old = _user(db, t.id, "desk@t.com", UserRole.MANAGER, is_active=False, phone="+919800000001", is_mfa_enabled=True,
                mfa_secret="S", whatsapp_alerts_opt_in_at=datetime.now(UTC))
    elsewhere = _user(db, other.id, "desk@t.com", UserRole.MANAGER, phone="+919800000002")
    db.add_all([RefreshToken(user_id=old.id, tenant_id=t.id, token_hash="old"),
                MobileDevice(tenant_id=t.id, user_id=old.id, device_id="d1", token_hash="dev")])
    db.commit()

    r = _accept(client, _invite(db, t.id, owner, "desk@t.com"))
    assert r.status_code == 200, r.text
    assert (r.json()["user"]["role"], r.json()["user"]["name"]) == ("reservations", "New Person")
    db.expire_all()
    u = db.get(User, old.id)
    assert (u.role, u.name, u.is_active) == (UserRole.RESERVATIONS, "New Person", True)
    assert (u.phone, u.whatsapp_alerts_opt_in_at, u.mfa_secret, u.is_mfa_enabled) == (None, None, None, False)
    assert db.query(RefreshToken).filter_by(token_hash="old").one().is_revoked
    assert db.query(RefreshToken).filter_by(user_id=u.id, is_revoked=False).count() == 1      # the new person's own
    assert db.query(MobileDevice).filter_by(device_id="d1").one().revoked_at is not None
    audit = db.query(AuditEvent).filter_by(tenant_id=t.id, action="user.invitation.accept").one()
    assert audit.payload == {"role": "reservations", "reopened_old_login": True}
    assert db.get(User, elsewhere.id).phone == "+919800000002"                                # other workspace untouched


def test_an_active_member_cannot_be_invited_or_taken_over(client, db):
    t = _tenant(db)
    owner = _user(db, t.id, "owner@t.com", UserRole.OWNER)
    manager = _user(db, t.id, "manager@t.com", UserRole.MANAGER)
    h = {"Authorization": "Bearer " + create_access_token({"sub": manager.id, "tenant_id": t.id, "role": "manager"})}
    r = client.post("/api/v1/users/invitations", headers=h, json={"email": "owner@t.com", "name": "X", "role": "reservations"})
    assert r.status_code == 400 and "already on your team" in r.json()["detail"]

    assert _accept(client, _invite(db, t.id, manager, "owner@t.com")).status_code == 409      # an invite made earlier
    db.expire_all()
    assert verify_password("old-pass", db.get(User, owner.id).hashed_password)
