"""The four domain agents, held to their Automation gears (services/agent_orchestrator.py).
GET /agents/status ai.read | POST /agents/{agent}/tick ai.manage {"dry_run": false}"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import agent_orchestrator
from app.services.authz_service import get_capabilities, require_capability

router = APIRouter(prefix="/agents", tags=["agents"])


class TickIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dry_run: bool = False


def _tenant(db: Session, user: User) -> Tenant:
    tenant = db.query(Tenant).filter_by(id=user.tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return tenant


@router.get("/status")
def agents_status(current_user: User = Depends(require_capability("ai.read")), db: Session = Depends(get_db)) -> dict:
    return agent_orchestrator.status(db, _tenant(db, current_user), caps=get_capabilities(db, current_user))


@router.post("/{agent}/tick")
def agents_tick(agent: str, body: Optional[TickIn] = None, current_user: User = Depends(require_capability("ai.manage")),
                db: Session = Depends(get_db)) -> dict:
    try:
        out = agent_orchestrator.tick(db, _tenant(db, current_user), agent, actor_user_id=current_user.id,
                                      dry_run=bool(body and body.dry_run))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    db.commit()
    return out
