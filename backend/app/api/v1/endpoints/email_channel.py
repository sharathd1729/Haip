"""Settings > Email: connect a workspace's own mailbox to the Inbox (services/email_channel.py). Owner/manager only.

The password goes in once and is never returned. GoDaddy Professional Email servers are the defaults.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.deps import require_roles
from app.core.database import get_db
from app.models.user import User, UserRole
from app.services import email_channel

router = APIRouter(prefix="/integrations/email", tags=["integrations"])
_MANAGERS = require_roles(UserRole.OWNER, UserRole.MANAGER)


class EmailConnectIn(BaseModel):
    address: str = Field(..., max_length=255)
    password: str = Field(..., min_length=1, max_length=500)
    imap_host: str | None = Field(None, max_length=255)
    imap_port: int | None = None
    smtp_host: str | None = Field(None, max_length=255)
    smtp_port: int | None = None


def _out(row) -> dict:
    if row is None or row.status == "disconnected":
        return {"connected": False, "defaults": email_channel.GODADDY}
    cfg = row.config or {}
    return {
        "connected": True,
        "status": row.status,
        "address": cfg.get("address"),
        "imap_host": cfg.get("imap_host"),
        "imap_port": cfg.get("imap_port"),
        "smtp_host": cfg.get("smtp_host"),
        "smtp_port": cfg.get("smtp_port"),
        "last_checked_at": row.last_health_at,
        "last_error": cfg.get("last_error"),
        "defaults": email_channel.GODADDY,
    }


@router.get("")
def email_status(current_user: User = Depends(_MANAGERS), db: Session = Depends(get_db)):
    return _out(email_channel.get(db, current_user.tenant_id))


@router.post("/connect")
def email_connect(body: EmailConnectIn, current_user: User = Depends(_MANAGERS), db: Session = Depends(get_db)):
    try:
        row = email_channel.connect(
            db,
            current_user.tenant_id,
            current_user.id,
            address=body.address,
            password=body.password,
            imap_host=body.imap_host,
            imap_port=body.imap_port,
            smtp_host=body.smtp_host,
            smtp_port=body.smtp_port,
        )
    except email_channel.EmailChannelError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    return _out(row)


@router.post("/disconnect")
def email_disconnect(current_user: User = Depends(_MANAGERS), db: Session = Depends(get_db)):
    if not email_channel.disconnect(db, current_user.tenant_id, current_user.id):
        raise HTTPException(status_code=404, detail="Email isn't connected.")
    return {"connected": False, "defaults": email_channel.GODADDY}


@router.post("/check")
def email_check_now(current_user: User = Depends(_MANAGERS), db: Session = Depends(get_db)):
    """Look for new mail now instead of waiting for the next 2-minute check."""
    row = email_channel.get(db, current_user.tenant_id)
    if row is None or row.status == "disconnected":
        raise HTTPException(status_code=404, detail="Email isn't connected.")
    from app.workers.tasks.email_channel import poll_tenant

    poll_tenant.delay(current_user.tenant_id)
    return {"queued": True}
