"""HAIP Calls app (Android), step 1 (docs/MOBILE_CALL_TRACKING_SPEC.md).

  POST   /devices/register   logged-in user: register this phone, returns the device token ONCE (moving a phone to another
                             person or reviving a revoked one: owner/manager only, else 409 / 403)
  PUT    /devices/settings   device token: unknown-number rule, working hours (personal numbers stay on the phone)
  GET    /devices/updates    device token, Yaad app: phone notifications since ?since= (summary ready, due today, day)
  GET    /devices            owner/manager: every staff device in the workspace, with its last 30 days (calls, recordings)
  DELETE /devices/{id}       revoke: your own device, or any device for owner/manager (audited)
  POST   /device-calls       device token: up to 200 call-log entries, idempotent on (device, device_call_id)
  POST   /device-calls/names device token, Yaad: up to 500 {number, name} saved contact names (personal workspaces only)
  POST   /device-calls/forget device token, dual-SIM: up to 500 device_call_ids sent from a SIM since unticked; deletes
                             those calls (a person known only from them is erased whole). Audited, idempotent.
  POST   /device-calls/{device_call_id}/recording
                             device token, step 2: multipart field "file", the phone's recording of one of ITS calls
                             (m4a/mp3/amr/aac/wav/ogg by magic bytes, <= 500 MB). 201 attached, 202 waiting for the call
                             row, 200 duplicate (ignored), 404 not a call this phone uploaded (yet: retry after the call
                             batch said queued), 411/413/415/422 refused.

Device-token requests send "Authorization: Bearer haip_dev_..."; unknown or revoked token = 401.
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response, status
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from app.api.v1.deps import get_current_user
from app.services.authz_service import require_capability
from app.core.database import get_db, set_tenant_context
from app.models.mobile_device import MobileDevice
from app.models.user import User, UserRole
from app.schemas.mobile_device import ContactNameBatch, DeviceCallBatch, DeviceRegister, DeviceSettings, ForgetCallsIn
from app.services import mobile_call_forget, mobile_device_service

router = APIRouter(prefix="/devices", tags=["calls-app"])
calls_router = APIRouter(prefix="/device-calls", tags=["calls-app"])

_MANAGERS = (UserRole.OWNER, UserRole.MANAGER)


def current_device(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> MobileDevice:
    raw = authorization[7:].strip() if authorization.lower().startswith("bearer ") else ""
    device = mobile_device_service.authenticate(db, raw)
    if device is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or revoked device token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return device


def _iso(dt: datetime | None) -> str | None:
    # Always with a zone: a naive value (SQLite) would be read as the viewer's local time.
    return (dt if dt.tzinfo else dt.replace(tzinfo=UTC)).isoformat() if dt else None


def _out(d: MobileDevice, user_name: str | None = None) -> dict:
    return {
        "id": d.id,
        "device_id": d.device_id,
        "user_id": d.user_id,
        "user_name": user_name,
        "model": d.model,
        "android_version": d.android_version,
        "app_version": d.app_version,
        "last_seen_at": _iso(d.last_seen_at),
        "created_at": _iso(d.created_at),
        "revoked": d.revoked_at is not None,
        "settings": mobile_device_service.settings_out(d),
    }


@router.post("/register", status_code=201)
def register_device(
    body: DeviceRegister, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    try:
        device, raw = mobile_device_service.register(db, current_user, body)
    except mobile_device_service.RegisterRefused as e:
        raise HTTPException(status_code=e.status_code, detail=e.detail) from e
    db.commit()
    set_tenant_context(db, current_user.tenant_id)
    db.refresh(device)
    # The raw token is returned this once and never stored.
    return {**_out(device, current_user.name), "token": raw}


@router.put("/settings")
def update_settings(
    body: DeviceSettings, device: MobileDevice = Depends(current_device), db: Session = Depends(get_db)
):
    mobile_device_service.apply_settings(db, device, body)
    db.commit()
    set_tenant_context(db, device.tenant_id)
    return mobile_device_service.settings_out(device)


@router.get("/updates")
def device_updates(
    since: datetime | None = Query(default=None),
    device: MobileDevice = Depends(current_device),
    db: Session = Depends(get_db),
):
    """Yaad app: what to show as phone notifications since it last asked (services/personal_notify.py). The app stores
    `now` and sends it back as `since` next time, and keeps the ids it showed."""
    from app.models.tenant import Tenant
    from app.services import personal_notify

    set_tenant_context(db, device.tenant_id)
    now = datetime.now(UTC)
    tenant = db.query(Tenant).filter_by(id=device.tenant_id).first()
    user = db.query(User).filter_by(id=device.user_id, tenant_id=device.tenant_id).first()
    items = personal_notify.updates(db, tenant, user, since, now) if user else []
    return {"now": now.isoformat(), "notifications": items}


@router.get("")
def list_devices(current_user: User = Depends(require_capability("settings.workspace")), db: Session = Depends(get_db)):
    rows = (
        db.query(MobileDevice, User.name)
        .outerjoin(User, User.id == MobileDevice.user_id)
        .filter(MobileDevice.tenant_id == current_user.tenant_id)
        .order_by(MobileDevice.created_at.desc())
        .all()
    )
    stats = mobile_device_service.activity(db, current_user.tenant_id)
    empty = {"calls": 0, "recordings": 0, "last_call_at": None, "last_recording_at": None}
    devices = []
    for d, name in rows:
        a = stats.get(d.id, empty)
        devices.append(
            {
                **_out(d, name),
                "calls_30d": a["calls"],
                "recordings_30d": a["recordings"],
                "last_call_at": _iso(a["last_call_at"]),
                "last_recording_at": _iso(a["last_recording_at"]),
            }
        )
    return {"devices": devices}


@router.delete("/{device_pk}", status_code=204)
def revoke_device(device_pk: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    device = db.query(MobileDevice).filter_by(id=device_pk, tenant_id=current_user.tenant_id).first()
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    if device.user_id != current_user.id and current_user.role not in _MANAGERS:
        raise HTTPException(status_code=403, detail="Insufficient permissions")
    mobile_device_service.revoke(db, device, current_user)
    db.commit()


@calls_router.post("")
def upload_device_calls(
    body: DeviceCallBatch, device: MobileDevice = Depends(current_device), db: Session = Depends(get_db)
):
    results = mobile_device_service.upload_calls(db, device, body)
    counts: dict[str, int] = {}
    for r in results:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    return {"results": results, "counts": counts}


@calls_router.post("/names")
def upload_contact_names(
    body: ContactNameBatch, device: MobileDevice = Depends(current_device), db: Session = Depends(get_db)
):
    return {"renamed": mobile_device_service.name_contacts(db, device, body)}


@calls_router.post("/forget")
def forget_device_calls(
    body: ForgetCallsIn, device: MobileDevice = Depends(current_device), db: Session = Depends(get_db)
):
    from app.services.media_storage import delete_tenant_objects

    out = mobile_call_forget.forget_calls(db, device, body.device_call_ids)
    db.commit()
    delete_tenant_objects(device.tenant_id, out["files"])   # after commit: a rolled-back delete never loses files
    return {"deleted_calls": out["calls"], "erased_people": out["people"]}


# Multipart overhead on top of the file itself (boundary, part headers); generous, still far below the cap.
_FORM_OVERHEAD = 64 * 1024


@calls_router.post("/{device_call_id}/recording")
async def upload_call_recording(
    request: Request,
    response: Response,
    device_call_id: str = Path(min_length=1, max_length=100),
    device: MobileDevice = Depends(current_device),
    db: Session = Depends(get_db),
):
    # Multipart, not a presigned upload: the codebase has no presigned-PUT pattern, and the magic-byte check needs the bytes.
    # The size cap is enforced on Content-Length BEFORE the body is read (the server never reads past it), then again on
    # the file itself, so an oversize upload is refused without being received.
    try:
        length = int(request.headers.get("content-length", ""))
    except ValueError:
        raise HTTPException(status_code=411, detail="Content-Length is required") from None
    if length > mobile_device_service.MAX_RECORDING_BYTES + _FORM_OVERHEAD:
        raise HTTPException(status_code=413, detail="A recording may be up to 500 MB.")
    form = await request.form(max_files=1, max_fields=1)
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise HTTPException(status_code=422, detail='Send the recording as multipart field "file".')
        data = await upload.read(mobile_device_service.MAX_RECORDING_BYTES + 1)
    finally:
        await form.close()
    try:
        out = await run_in_threadpool(mobile_device_service.attach_recording, db, device, device_call_id, data)
    except mobile_device_service.RecordingRefused as e:
        raise HTTPException(status_code=e.status_code, detail=e.detail) from e
    response.status_code = {"attached": 201, "waiting": 202}.get(out["status"], 200)
    return out
