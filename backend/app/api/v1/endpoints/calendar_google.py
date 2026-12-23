"""Connect HAIP's calendar to the workspace's Google Calendar (owner or manager).

GET /calendar/google                  {available, connected, calendar_name, events, synced_at, error}
GET /calendar/google/oauth-start?token=   the Google sign-in (a browser redirect)
GET /calendar/google/oauth-callback       Google redirects here (single-use state)
POST /calendar/google/sync            sync now (queued)
DELETE /calendar/google               stop syncing (the calendar in Google stays)
"""

from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user_flexible
from app.core.config import settings
from app.core.database import get_db
from app.models.user import User
from app.services import booking_google_calendar as gcal
from app.services.authz_service import has_capability, require_capability
from app.services.marketing_content_service import MarketingError

router = APIRouter(prefix="/calendar/google", tags=["calendar"])
CAP = "settings.workspace"  # owner and manager, as for the calendar links
managers = require_capability(CAP)


def _queue(tenant_id: str) -> None:
    from app.workers.tasks.google_booking_calendar import sync_tenant

    try:
        sync_tenant.delay(tenant_id)
    except Exception:  # noqa: BLE001 -- the 5-minute beat does it anyway
        pass


@router.get("")
def google_status(user: User = Depends(managers), db: Session = Depends(get_db)):
    return gcal.status(db, user.tenant_id)


@router.get("/oauth-start")
def google_oauth_start(user: User = Depends(get_current_user_flexible), db: Session = Depends(get_db)):
    if not has_capability(db, user, CAP):
        raise HTTPException(status_code=403, detail="Only an owner or manager can connect Google Calendar.")
    try:
        return RedirectResponse(gcal.start(user.tenant_id, user.id), status_code=302)
    except MarketingError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc
    except Exception:  # noqa: BLE001 -- no single-use state, no login
        raise HTTPException(status_code=503, detail="Login is unavailable right now.") from None


def _back(status: str, reason: str = "") -> RedirectResponse:
    q = urlencode({"google": status, **({"reason": reason[:120]} if reason else {})})
    return RedirectResponse(
        f"{settings.FRONTEND_URL.rstrip('/')}/dashboard/settings/calendar-sync?{q}", status_code=302
    )


@router.get("/oauth-callback")
def google_oauth_callback(
    code: str = Query(None), state: str = Query(None), error: str = Query(None), db: Session = Depends(get_db)
):
    if error or not code or not state:
        return _back("error", "Login was cancelled.")
    try:
        tenant_id = gcal.finish(db, code, state)
    except MarketingError as exc:
        db.rollback()
        return _back("error", exc.message)
    db.commit()
    _queue(tenant_id)
    return _back("connected")


@router.post("/sync", status_code=202)
def google_sync_now(user: User = Depends(managers), db: Session = Depends(get_db)):
    if gcal.connection(db, user.tenant_id) is None:
        raise HTTPException(status_code=409, detail="Google Calendar is not connected.")
    _queue(user.tenant_id)
    return {"queued": True}


@router.delete("")
def google_disconnect(user: User = Depends(managers), db: Session = Depends(get_db)):
    out = gcal.disconnect(db, user.tenant_id, user.id)
    db.commit()
    return out
