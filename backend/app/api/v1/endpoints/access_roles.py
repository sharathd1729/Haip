"""Owner-defined access roles (spec section 5.1): Settings -> Team and access -> Roles. Reading needs users.read (the
Team page's role picker lists these); creating, renaming, deleting and editing access needs users.manage (always the
owner). What each role may do is edited through PUT /capabilities/matrix; the module -> level -> key map is
GET /capabilities/access-map. Rules and guards live in services/access_roles_service.py."""

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.api.v1.endpoints.capabilities import require_access_admin
from app.core.database import get_db
from app.models.user import User
from app.schemas.capability import TenantRoleCreate, TenantRoleOut, TenantRoleUpdate
from app.services import access_roles_service
from app.services.authz_service import require_capability

router = APIRouter(prefix="/roles", tags=["roles"])


@router.get("", response_model=list[TenantRoleOut])
def list_roles(
    current_user: User = Depends(require_capability("users.read", "users.manage")), db: Session = Depends(get_db)
):
    return access_roles_service.list_roles(db, current_user.tenant_id)


@router.post("", response_model=TenantRoleOut, status_code=201)
def create_role(
    body: TenantRoleCreate, current_user: User = Depends(require_access_admin), db: Session = Depends(get_db)
):
    return access_roles_service.create_role(db, current_user, body.label, body.description, body.copy_from)


@router.patch("/{key}", response_model=TenantRoleOut)
def update_role(
    key: str, body: TenantRoleUpdate, current_user: User = Depends(require_access_admin), db: Session = Depends(get_db)
):
    return access_roles_service.update_role(db, current_user, key, body.label, body.description)


@router.delete("/{key}", status_code=204)
def delete_role(
    key: str,
    reassign_to: str | None = None,
    current_user: User = Depends(require_access_admin),
    db: Session = Depends(get_db),
):
    access_roles_service.delete_role(db, current_user, key, reassign_to)
    return Response(status_code=204)
