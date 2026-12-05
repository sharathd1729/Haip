"""Owner-defined access roles (spec section 5.1, migration 224): list / create / copy / rename / delete roles, edit what
each role may do, and the guards that keep a workspace from locking itself out.

Rules:
  * A role is a tenant_roles row; users.role and role_capabilities.role hold its key.
  * The owner role cannot be deleted, cannot lose users.manage, and at least one active person always holds it.
    Only an owner may give or take the owner role.
  * A role with members is deleted only together with a reassign target (members and pending invitations move).
  * Every change writes one audit row with before/after and clears the capability cache for the tenant.
"""

import re

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.cache import invalidate_tenant
from app.models.capability import Capability, RoleCapability, TenantRole
from app.models.user import User, UserInvitation, UserRole, coerce_role

OWNER = UserRole.OWNER.value
_RESERVED = {r.value for r in UserRole}
_LOCKED_OWNER_CAPS = {"users.manage"}


def _key_of(role) -> str:
    return getattr(role, "value", role)


def _role_or_404(db: Session, tenant_id: str, key: str) -> TenantRole:
    role = db.query(TenantRole).filter_by(tenant_id=tenant_id, key=key).first()
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    return role


def _tenant_role_keys(db: Session, tenant_id: str) -> set[str]:
    """This workspace's role keys. A workspace with no tenant_roles rows yet (created before migration 224 and not
    re-seeded) falls back to the eight built-in keys, so nothing that worked before stops working."""
    keys = {k for (k,) in db.query(TenantRole.key).filter_by(tenant_id=tenant_id).all()}
    return keys or set(_RESERVED)


def list_roles(db: Session, tenant_id: str) -> list[dict]:
    roles = db.query(TenantRole).filter_by(tenant_id=tenant_id).order_by(TenantRole.created_at, TenantRole.key).all()
    members: dict[str, int] = {}
    for raw, n in (
        db.query(User.role, func.count(User.id))
        .filter(User.tenant_id == tenant_id, User.is_deleted.is_(False))
        .group_by(User.role)
        .all()
    ):
        members[_key_of(raw)] = members.get(_key_of(raw), 0) + n
    granted: dict[str, list[str]] = {}
    for role, key in (
        db.query(RoleCapability.role, RoleCapability.capability_key).filter_by(tenant_id=tenant_id, allowed=True).all()
    ):
        granted.setdefault(role, []).append(key)
    # The owner first, then built-in roles, then the workspace's own, each in creation order.
    roles.sort(key=lambda r: (r.key != OWNER, not r.is_system))
    return [
        {
            "key": r.key,
            "label": r.label,
            "description": r.description,
            "is_system": r.is_system,
            "member_count": members.get(r.key, 0),
            "capabilities": sorted(granted.get(r.key, [])),
        }
        for r in roles
    ]


def _new_key(db: Session, tenant_id: str, label: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:24] or "role"
    if not base[0].isalpha():
        base = f"r_{base}"[:24]
    taken = {k for (k,) in db.query(TenantRole.key).filter_by(tenant_id=tenant_id).all()} | _RESERVED
    key, n = base, 2
    while key in taken:
        key, n = f"{base}_{n}", n + 1
    return key


def create_role(db: Session, actor: User, label: str, description: str | None, copy_from: str | None) -> dict:
    tenant_id = actor.tenant_id
    label = label.strip()
    if not label:
        raise HTTPException(status_code=422, detail="Give the role a name")
    if (
        db.query(TenantRole.id)
        .filter(TenantRole.tenant_id == tenant_id, func.lower(TenantRole.label) == label.lower())
        .first()
    ):
        raise HTTPException(status_code=409, detail="A role with this name already exists")
    granted: set[str] = set()
    if copy_from:
        _role_or_404(db, tenant_id, copy_from)
        granted = {
            k
            for (k,) in db.query(RoleCapability.capability_key)
            .filter_by(tenant_id=tenant_id, role=copy_from, allowed=True)
            .all()
        }
    key = _new_key(db, tenant_id, label)
    db.add(
        TenantRole(
            tenant_id=tenant_id, key=key, label=label, description=description, is_system=False, created_by=actor.id
        )
    )
    for (cap,) in db.query(Capability.key).all():
        db.add(RoleCapability(tenant_id=tenant_id, role=key, capability_key=cap, allowed=cap in granted))
    append_audit(
        db,
        tenant_id=tenant_id,
        action="role.create",
        actor_user_id=actor.id,
        target_type="tenant_role",
        target_id=key,
        payload={"label": label, "copy_from": copy_from, "capabilities": sorted(granted)},
    )
    db.commit()
    invalidate_tenant(tenant_id)
    return next(r for r in list_roles(db, tenant_id) if r["key"] == key)


def update_role(db: Session, actor: User, key: str, label: str | None, description: str | None) -> dict:
    role = _role_or_404(db, actor.tenant_id, key)
    before = {"label": role.label, "description": role.description}
    if label is not None:
        label = label.strip()
        if not label:
            raise HTTPException(status_code=422, detail="Give the role a name")
        clash = (
            db.query(TenantRole.id)
            .filter(
                TenantRole.tenant_id == actor.tenant_id,
                TenantRole.key != key,
                func.lower(TenantRole.label) == label.lower(),
            )
            .first()
        )
        if clash:
            raise HTTPException(status_code=409, detail="A role with this name already exists")
        role.label = label
    if description is not None:
        role.description = description.strip() or None
    append_audit(
        db,
        tenant_id=actor.tenant_id,
        action="role.update",
        actor_user_id=actor.id,
        target_type="tenant_role",
        target_id=key,
        payload={"before": before, "after": {"label": role.label, "description": role.description}},
    )
    db.commit()
    return next(r for r in list_roles(db, actor.tenant_id) if r["key"] == key)


def delete_role(db: Session, actor: User, key: str, reassign_to: str | None) -> None:
    tenant_id = actor.tenant_id
    if key == OWNER:
        raise HTTPException(status_code=400, detail="The owner role cannot be deleted")
    _role_or_404(db, tenant_id, key)
    members = [
        u
        for u in db.query(User).filter(User.tenant_id == tenant_id, User.is_deleted.is_(False)).all()
        if _key_of(u.role) == key
    ]
    invites = [
        i
        for i in db.query(UserInvitation).filter_by(tenant_id=tenant_id, is_accepted=False, is_revoked=False).all()
        if _key_of(i.role) == key
    ]
    if (members or invites) and not reassign_to:
        raise HTTPException(
            status_code=409, detail=f"{len(members)} people have this role. Pick a role to move them to."
        )
    if reassign_to:
        if reassign_to == key:
            raise HTTPException(status_code=400, detail="Pick a different role to move people to")
        _role_or_404(db, tenant_id, reassign_to)
        if reassign_to == OWNER and _key_of(actor.role) != OWNER:
            raise HTTPException(status_code=403, detail="Only an owner can give the owner role")
        for row in members + invites:
            row.role = coerce_role(reassign_to)
    db.query(RoleCapability).filter_by(tenant_id=tenant_id, role=key).delete(synchronize_session=False)
    db.query(TenantRole).filter_by(tenant_id=tenant_id, key=key).delete(synchronize_session=False)
    append_audit(
        db,
        tenant_id=tenant_id,
        action="role.delete",
        actor_user_id=actor.id,
        target_type="tenant_role",
        target_id=key,
        payload={"reassign_to": reassign_to, "moved_users": [u.id for u in members], "moved_invitations": len(invites)},
    )
    db.commit()
    invalidate_tenant(tenant_id)


def apply_capability_edits(db: Session, actor: User, edits: list[dict]) -> list[dict]:
    """Set (role, capability_key) -> allowed cells. One audit row per call with each cell's before and after."""
    tenant_id = actor.tenant_id
    roles = _tenant_role_keys(db, tenant_id)
    valid_keys = {k for (k,) in db.query(Capability.key).all()}
    for e in edits:
        if e["role"] not in roles:
            raise HTTPException(status_code=400, detail=f"Unknown role: {e['role']}")
        if e["capability_key"] not in valid_keys:
            raise HTTPException(status_code=400, detail=f"Unknown capability: {e['capability_key']}")
        if e["role"] == OWNER and e["capability_key"] in _LOCKED_OWNER_CAPS and not e["allowed"]:
            raise HTTPException(status_code=400, detail="The owner role always manages the team and roles")
    applied = []
    for e in edits:
        row = (
            db.query(RoleCapability)
            .filter_by(tenant_id=tenant_id, role=e["role"], capability_key=e["capability_key"])
            .first()
        )
        before = row.allowed if row is not None else None
        if row is None:
            db.add(
                RoleCapability(
                    tenant_id=tenant_id, role=e["role"], capability_key=e["capability_key"], allowed=e["allowed"]
                )
            )
        else:
            row.allowed = e["allowed"]
        applied.append(
            {"role": e["role"], "capability_key": e["capability_key"], "before": before, "allowed": e["allowed"]}
        )
    append_audit(
        db,
        tenant_id=tenant_id,
        action="role_capabilities.change",
        actor_user_id=actor.id,
        target_type="role_capabilities",
        target_id=tenant_id,
        payload={"edits": applied},
    )
    db.commit()
    invalidate_tenant(tenant_id)
    return applied


def _active_owner_ids(db: Session, tenant_id: str) -> set[str]:
    return {
        u.id
        for u in db.query(User)
        .filter(User.tenant_id == tenant_id, User.is_deleted.is_(False), User.is_active.is_(True))
        .all()
        if _key_of(u.role) == OWNER
    }


def check_member_change(db: Session, actor: User, target: User, new_role: str | None, new_active: bool | None) -> None:
    """Guards for the Team page: the role must exist in this workspace, only an owner gives or takes the owner role,
    and the last active owner can neither lose the role nor be switched off."""
    tenant_id = actor.tenant_id
    old_role = _key_of(target.role)
    if new_role is not None and new_role != old_role:
        if new_role not in _tenant_role_keys(db, tenant_id):
            raise HTTPException(status_code=400, detail=f"Invalid role: {new_role}")
        if OWNER in (new_role, old_role) and _key_of(actor.role) != OWNER:
            raise HTTPException(status_code=403, detail="Only an owner can give or take the owner role")
    losing_owner = old_role == OWNER and ((new_role is not None and new_role != OWNER) or new_active is False)
    if losing_owner and _active_owner_ids(db, tenant_id) <= {target.id}:
        raise HTTPException(
            status_code=409, detail="Someone must always be the owner. Make another person owner first."
        )


def check_invite_role(db: Session, actor: User, role: str) -> None:
    if role not in _tenant_role_keys(db, actor.tenant_id):
        raise HTTPException(status_code=400, detail=f"Invalid role: {role}")
    if role == OWNER and _key_of(actor.role) != OWNER:
        raise HTTPException(status_code=403, detail="Only an owner can give the owner role")
