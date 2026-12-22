"""GET /dashboard/home?preset=today|yesterday|last_7d|this_month|last_month: the Home screen in one read (services/home_service.py).
Anyone who can read leads; without reports.scope.all they see only their own. Money needs revenue.read (else null)."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import home_service
from app.services.authz_service import get_capabilities, require_capability
from app.services.date_presets import resolve_preset, today_ist

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/home")
def home(
    preset: str = Query("today", pattern="^(today|yesterday|last_7d|this_month|last_month)$"),
    current_user: User = Depends(require_capability("leads.read")),
    db: Session = Depends(get_db),
) -> dict:
    caps = get_capabilities(db, current_user)
    d_from, d_to = resolve_preset(preset)
    tenant = db.query(Tenant).filter_by(id=current_user.tenant_id).first()
    return home_service.build(
        db,
        tenant,
        current_user,
        d_from,
        d_to,
        today_ist(),
        wide="reports.scope.all" in caps,
        money="revenue.read" in caps,
    )
