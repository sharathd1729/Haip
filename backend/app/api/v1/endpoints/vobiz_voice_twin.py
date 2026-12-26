"""In-house Sales Voice Twin on Vobiz: answer XML (signed WS token or polite forward Dial when paused),
the audio WebSocket, and the hangup hook (idempotent Call row + queued recording finalization)."""
import logging
import uuid
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.database import SessionLocal, get_db
from app.models.tenant import Tenant
from app.services import echo_service
from app.services import sales_twin_profile as twin
from app.services import vobiz_voice_session as vs

log = logging.getLogger(__name__)
webhook_router = APIRouter(prefix="/webhooks/vobiz", tags=["vobiz-voice-twin"])
ws_router = APIRouter(tags=["vobiz-voice-twin"])


def _get_tenant(db: Session, slug: str) -> Tenant | None:
    return db.query(Tenant).filter_by(slug=slug, is_active=True).first()


async def _require_tenant(db: Session, slug: str, url_secret: str) -> Tenant:
    """Same per-tenant secret in the path as the IVR webhooks (constant-time compare); 404 unknown tenant, 401 bad secret."""
    from app.api.v1.endpoints.webhooks_vobiz import _resolve_tenant_and_creds
    tenant, _creds = await run_in_threadpool(_resolve_tenant_and_creds, db, slug, url_secret)
    return tenant


async def _request_data(request: Request) -> dict:
    data: dict = dict(request.query_params)
    try:
        ctype = request.headers.get("content-type", "")
        body = await request.json() if "json" in ctype else await request.form()
        for k, v in dict(body).items():
            data.setdefault(k, v)
    except Exception:  # noqa: BLE001 -- no body is fine
        pass
    return data


async def _call_id(request: Request) -> str:
    data = await _request_data(request)
    found = data.get("CallUUID") or data.get("call_id")
    return str(found) if found else ""


def _ws_url(request: Request, slug: str, token: str) -> str:
    origin = (settings.MCP_PUBLIC_URL or settings.API_BASE_URL or "").rstrip("/")
    if not origin:
        proto = request.headers.get("x-forwarded-proto") or request.url.scheme
        origin = f"{proto}://{request.headers.get('x-forwarded-host') or request.headers.get('host') or request.url.netloc}"
    ws_origin = "wss://" + origin[len("https://"):] if origin.startswith("https://") else (
        "ws://" + origin[len("http://"):] if origin.startswith("http://") else origin)
    return f"{ws_origin}/ws/vobiz/{slug}?token={token}"


def _persist_hangup_call(db: Session, tenant: Tenant, call_id: str, summary: dict | None, data: dict) -> tuple[str | None, bool]:
    from_number = str((summary or {}).get("from_number") or data.get("From") or data.get("from_number") or "")
    to_number = str((summary or {}).get("to_number") or data.get("To") or data.get("to_number") or "")
    duration_s = int((summary or {}).get("duration_seconds") or data.get("Duration") or data.get("duration") or 0)
    call, created = echo_service.write_echo_call_record(
        db,
        tenant,
        ivr_call_id=call_id,
        from_number=from_number,
        to_number=to_number,
        duration_seconds=duration_s,
        started_at=(summary or {}).get("started_at"),
        ended_at=(summary or {}).get("ended_at"),
        turns=(summary or {}).get("turns") or [],
        tool_calls=(summary or {}).get("tool_calls") or [],
        escalated=bool((summary or {}).get("escalated")),
        transfer_reason=(summary or {}).get("transfer_reason"),
    )
    db.commit()
    spool_path = (summary or {}).get("spool_path")
    if created and spool_path:
        try:
            from app.workers.tasks.echo_tasks import finalize_call_recording
            finalize_call_recording.delay(call.id, tenant.id, spool_path)
        except Exception:  # noqa: BLE001 -- never break hangup webhook on broker hiccup
            log.warning("echo_recording_enqueue_failed call=%s", call.id)
    return call.id, created


def _load_profile_with_behavior(tenant_slug: str) -> twin.TwinProfile:
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=tenant_slug, is_active=True).first()
        behavior = echo_service.read_echo_config(tenant, echo_service.LIVE_AGENT) if tenant else None
        return twin.load_profile(tenant_slug=tenant_slug, behavior=behavior)
    finally:
        db.close()


@webhook_router.post("/{tenant_slug}/echo/{url_secret}/answer")
async def answer(tenant_slug: str, url_secret: str, request: Request, db: Session = Depends(get_db)):
    tenant = await _require_tenant(db, tenant_slug, url_secret)
    if not echo_service.is_agent_enabled(tenant, echo_service.LIVE_AGENT):
        fwd = echo_service.escalation_number_for(tenant, echo_service.LIVE_AGENT)
        if fwd:
            xml = (
                '<?xml version="1.0" encoding="UTF-8"?><Response>'
                '<Speak>Please hold while we connect you to our team.</Speak>'
                f'<Dial><Number>{xml_escape(fwd)}</Number></Dial></Response>'
            )
        else:
            xml = (
                '<?xml version="1.0" encoding="UTF-8"?><Response>'
                '<Speak>Our team is unavailable right now. Please message us on WhatsApp and we will reply shortly.</Speak>'
                '</Response>'
            )
        return Response(content=xml, media_type="application/xml")
    call_id = await _call_id(request) or str(uuid.uuid4())
    url = _ws_url(request, tenant_slug, twin.sign_ws_token(tenant_slug, call_id))
    xml = ('<?xml version="1.0" encoding="UTF-8"?><Response>'
           f'<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-l16;rate=16000">{xml_escape(url)}</Stream></Response>')
    return Response(content=xml, media_type="application/xml")


@webhook_router.post("/{tenant_slug}/echo/{url_secret}/hangup")
async def hangup(tenant_slug: str, url_secret: str, request: Request, db: Session = Depends(get_db)):
    tenant = await _require_tenant(db, tenant_slug, url_secret)
    data = await _request_data(request)
    call_id = str(data.get("CallUUID") or data.get("call_id") or "")
    if not call_id:
        return {"status": "ok", "cleaned": False}
    cleaned, summary = await vs.finalize_call(call_id)
    if cleaned or summary is not None or data.get("Duration") or data.get("From"):
        await run_in_threadpool(_persist_hangup_call, db, tenant, call_id, summary, data)
    return {"status": "ok", "cleaned": cleaned}


@ws_router.websocket("/ws/vobiz/{tenant_slug}")
async def vobiz_stream(websocket: WebSocket, tenant_slug: str):
    call_id = twin.verify_ws_token(websocket.query_params.get("token"), tenant_slug)
    if call_id is None:
        await websocket.close(code=4401)
        return
    await websocket.accept()
    profile = await run_in_threadpool(_load_profile_with_behavior, tenant_slug)
    session = vs.VobizVoiceSession(tenant_slug, call_id, websocket, profile)
    previous = vs.ACTIVE_SESSIONS.get(call_id)
    vs.ACTIVE_SESSIONS[call_id] = session
    if previous is not None:
        await previous.close()
    try:
        while not session.closed:
            await session.handle_vobiz_message(await websocket.receive_json())
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001 -- bad frame or peer gone: end this call only
        log.exception("vobiz_ws_failed call=%s", call_id)
    finally:
        await session.close()
