"""Capability catalogue + per-tenant role matrix (HAIP_MCP_Connector_Plan.md
Phase 1, ticket 1.6). The matrix is the thing that actually gates access
(via authz_service.get_capabilities) -- this router is how an owner views
and edits it."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.api.v1.deps import get_current_user
from app.models.capability import Capability, RoleCapability
from app.models.user import User, UserRole
from app.schemas.capability import (
    CapabilityOut,
    RoleCapabilityOut,
    RoleCapabilityMatrix,
    RoleCapabilityMatrixUpdate,
)
from app.services import access_map, access_roles_service, authz_service

router = APIRouter(prefix="/capabilities", tags=["capabilities"])


@router.get("", response_model=list[CapabilityOut])
def list_catalogue(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The global capability catalogue -- descriptive metadata only
    (label/category/risk), not tenant-scoped, available to any authed role."""
    return db.query(Capability).order_by(Capability.category, Capability.key).all()


@router.get("/mine", response_model=list[CapabilityOut])
def list_my_capabilities(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """4.2: 'what can a token created by me actually do' -- the full
    /matrix endpoint is owner-only (it exposes every role's grants), but a
    manager can also mint an MCP token (Phase 0 ticket 0.6) and needs to
    see their OWN capability set to answer that question. Narrower
    disclosure than /matrix: only the caller's own granted keys, via the
    same authz_service every enforcement path reads."""
    granted = authz_service.get_capabilities(db, current_user)
    if not granted:
        return []
    return (
        db.query(Capability)
        .filter(Capability.key.in_(granted))
        .order_by(Capability.category, Capability.key)
        .all()
    )


def require_access_admin(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    """Who may edit roles and the matrix: anyone whose role has users.manage, and always the owner (so a workspace
    whose matrix is broken can still be repaired by its owner)."""
    if getattr(current_user.role, "value", current_user.role) == UserRole.OWNER.value:
        return current_user
    if "users.manage" not in authz_service.get_capabilities(db, current_user):
        raise HTTPException(status_code=403, detail="Insufficient permissions")
    return current_user


@router.get("/access-map")
def get_access_map(current_user: User = Depends(get_current_user)):
    """Module -> levels -> capability keys (services/access_map.py). Any signed-in person: the menu, Today blocks and
    Reports tabs gate by these keys through the same map the Roles editor writes."""
    return access_map.as_payload()


@router.get("/matrix", response_model=RoleCapabilityMatrix)
def get_matrix(
    current_user: User = Depends(require_access_admin),
    db: Session = Depends(get_db),
):
    """Full tenant role x capability matrix, every cell present (not just
    granted ones) so the settings UI can render every toggle."""
    rows = db.query(RoleCapability).filter_by(tenant_id=current_user.tenant_id).all()
    if not rows:
        raise HTTPException(status_code=409, detail="Tenant capability matrix is unprovisioned")
    return RoleCapabilityMatrix(entries=[RoleCapabilityOut.model_validate(r) for r in rows])


@router.put("/matrix", response_model=RoleCapabilityMatrix)
def update_matrix(
    body: RoleCapabilityMatrixUpdate,
    current_user: User = Depends(require_access_admin),
    db: Session = Depends(get_db),
):
    """Applies the given (role, capability_key) -> allowed edits for any role of this workspace (built-in or the
    owner's own). One audit row per call with each cell's before and after; clears the capability cache."""
    access_roles_service.apply_capability_edits(db, current_user, [e.model_dump() for e in body.edits])
    rows = db.query(RoleCapability).filter_by(tenant_id=current_user.tenant_id).all()
    return RoleCapabilityMatrix(entries=[RoleCapabilityOut.model_validate(r) for r in rows])
