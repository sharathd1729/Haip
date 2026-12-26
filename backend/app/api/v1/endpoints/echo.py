"""HAIP Echo control-room API (/api/v1/echo).

Gated by existing AI capabilities: ``ai.read`` for reads, ``ai.manage`` for writes.
No LLM and no Sarvam call inside any handler; offline builds and recording finalisation
run on Celery queue ``default``.
"""
from __future__ import annotations

import mimetypes
import os
import re
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user_flexible
from app.core.database import get_db
from app.models.call import Call
from app.models.tenant import Tenant
from app.models.user import User
from app.services import echo_service, media_storage
from app.services.authz_service import get_capabilities, require_capability

router = APIRouter(prefix="/echo", tags=["echo"])
MAX_UPLOAD_BYTES = 25 * 1024 * 1024


def _tenant(db: Session, user: User) -> Tenant:
    tenant = db.query(Tenant).filter_by(id=user.tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return tenant


def _require_ai_read_flex(user: User = Depends(get_current_user_flexible), db: Session = Depends(get_db)) -> User:
    caps = get_capabilities(db, user)
    if "ai.read" not in caps and user.role.value not in ("owner", "manager"):
        raise HTTPException(status_code=403, detail="Permission denied: requires ai.read")
    return user


def _range_file_response(path, request: Request, media_type: str = "audio/wav") -> Response:
    size = path.stat().st_size
    range_header = request.headers.get("range")
    start, end = 0, size - 1
    status_code = 200
    headers = {"Accept-Ranges": "bytes"}
    if range_header:
        m = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
        if m:
            if m.group(1):
                start = int(m.group(1))
            if m.group(2):
                end = min(size - 1, int(m.group(2)))
            if start >= size or start > end:
                return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
            status_code = 206
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    length = end - start + 1
    headers["Content-Length"] = str(length)

    def _iter():
        with path.open("rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(65536, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(_iter(), status_code=status_code, media_type=media_type, headers=headers)


class AgentToggleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


class SourceR2In(BaseModel):
    model_config = ConfigDict(extra="forbid")
    r2_key: str = Field(..., min_length=1, max_length=500)


class BuildTwinIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rep_name: Optional[str] = Field(default=None, max_length=60)
    language: str = Field(default="hi-IN", max_length=16)


class ToolItemIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str
    enabled: bool


class BehaviorIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    agent: str = "sales"
    persona_prompt: str = Field(default="", max_length=echo_service.MAX_PERSONA_CHARS)
    tools: list[ToolItemIn] = Field(default_factory=list)
    barge_in: int = Field(default=3, ge=1, le=5)
    escalation_number: str = Field(default="", max_length=32)


@router.get("/fleet")
def fleet(current_user: User = Depends(require_capability("ai.read")), db: Session = Depends(get_db)) -> dict:
    tenant = _tenant(db, current_user)
    return echo_service.get_fleet(db, tenant, caps=get_capabilities(db, current_user))


@router.patch("/agents/{key}")
def patch_agent(
    key: str,
    body: AgentToggleIn,
    current_user: User = Depends(require_capability("ai.manage")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        out = echo_service.toggle_agent(db, tenant, key, body.enabled, actor_user_id=current_user.id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    db.commit()
    return out


@router.get("/twin")
def get_twin(current_user: User = Depends(require_capability("ai.read")), db: Session = Depends(get_db)) -> dict:
    return echo_service.get_twin(_tenant(db, current_user))


@router.get("/twin/reference")
def stream_twin_reference(
    request: Request,
    current_user: User = Depends(_require_ai_read_flex),
    db: Session = Depends(get_db),
) -> Response:
    tenant = _tenant(db, current_user)
    ref = echo_service.resolve_reference_wav(tenant.slug)
    if ref is None:
        raise HTTPException(status_code=404, detail="Reference recording not found.")
    return _range_file_response(ref, request, media_type="audio/wav")


@router.post("/twin/source")
async def add_twin_source(
    request: Request,
    file: Optional[UploadFile] = File(default=None),
    current_user: User = Depends(require_capability("ai.manage")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        if file is not None:
            content = await file.read()
            if len(content) > MAX_UPLOAD_BYTES:
                raise HTTPException(status_code=413, detail="Recording exceeds 25 MB limit.")
            item = echo_service.add_source_upload(
                db,
                tenant,
                filename=file.filename or "recording.mp3",
                content=content,
                content_type=file.content_type or "audio/mpeg",
                actor_user_id=current_user.id,
            )
        else:
            raw = await request.json()
            parsed = SourceR2In.model_validate(raw)
            item = echo_service.add_source_from_r2(db, tenant, parsed.r2_key, actor_user_id=current_user.id)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)[:180]) from exc
    db.commit()
    return item


@router.delete("/twin/source/{source_id}")
def delete_twin_source(
    source_id: str,
    current_user: User = Depends(require_capability("ai.manage")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        out = echo_service.remove_source(db, tenant, source_id, actor_user_id=current_user.id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    db.commit()
    return out


@router.post("/twin/build")
def start_twin_build(
    body: Optional[BuildTwinIn] = None,
    current_user: User = Depends(require_capability("ai.manage")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        job = echo_service.queue_twin_build(
            db,
            tenant,
            rep_name=body.rep_name if body else None,
            language=body.language if body else "hi-IN",
            actor_user_id=current_user.id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    try:
        from app.workers.tasks.echo_tasks import build_twin
        build_twin.delay(tenant.id, job["job_id"])
    except Exception:  # noqa: BLE001
        pass
    return {"job_id": job["job_id"], "status": job["status"]}


@router.get("/twin/build/{job_id}")
def poll_twin_build(
    job_id: str,
    current_user: User = Depends(require_capability("ai.read")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        job = echo_service.get_build_job(tenant, job_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    err = job.get("error")
    return {
        **job,
        "error": echo_service.format_sarvam_error(err) if err else None,
    }


@router.get("/behavior")
def get_behavior(
    agent: str = Query(default="sales"),
    current_user: User = Depends(require_capability("ai.read")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        return echo_service.get_behavior(tenant, agent)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/behavior")
def put_behavior(
    body: BehaviorIn,
    current_user: User = Depends(require_capability("ai.manage")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        out = echo_service.save_behavior(
            db,
            tenant,
            agent=body.agent,
            persona_prompt=body.persona_prompt,
            tools=[t.model_dump() for t in body.tools],
            barge_in=body.barge_in,
            escalation_number=body.escalation_number,
            actor_user_id=current_user.id,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    return out


@router.get("/calls")
def list_calls(
    agent: Optional[str] = Query(default=None),
    outcome: Optional[str] = Query(default=None),
    date_from: Optional[str] = Query(default=None),
    date_to: Optional[str] = Query(default=None),
    has_tool: Optional[bool] = Query(default=None),
    q: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    current_user: User = Depends(require_capability("ai.read")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    return echo_service.list_echo_calls(
        db, tenant, agent=agent, outcome=outcome, date_from=date_from, date_to=date_to,
        has_tool=has_tool, q=q, page=page, page_size=page_size,
    )


@router.get("/calls/{call_id}")
def get_call_detail(
    call_id: str,
    current_user: User = Depends(require_capability("ai.read")),
    db: Session = Depends(get_db),
) -> dict:
    tenant = _tenant(db, current_user)
    try:
        return echo_service.get_echo_call_detail(db, tenant, call_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/calls/{call_id}/recording")
def stream_call_recording(
    call_id: str,
    request: Request,
    current_user: User = Depends(_require_ai_read_flex),
    db: Session = Depends(get_db),
) -> Response:
    call = (
        db.query(Call)
        .filter_by(id=call_id, tenant_id=current_user.tenant_id, ivr_provider="echo")
        .first()
    )
    if call is None or not call.recording_s3_key:
        raise HTTPException(status_code=404, detail="Recording not found.")
    key = call.recording_s3_key
    if os.path.isabs(key) and os.path.isfile(key):
        from pathlib import Path
        mime, _ = mimetypes.guess_type(key)
        return _range_file_response(Path(key), request, media_type=mime or "audio/wav")
    url = media_storage.get_presigned_media_url(key, expires_in=900)
    if not url:
        raise HTTPException(status_code=404, detail="Recording unavailable.")
    return Response(status_code=307, headers={"Location": url})
