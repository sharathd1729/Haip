"""Marketing Studio API (docs/marketing-website/PHASE0_AUDIT.md §7.3). Module `marketing_studio`; capabilities
marketing.read / marketing.edit / marketing.approve. Nothing here publishes externally (Phase 4).

GET  /marketing/studio/profile                  PUT same          business profile (brand_config.business_profile)
GET  /marketing/studio/measured                                    latest measured Instagram numbers (provider data)
GET  /marketing/studio/profile-score                               Instagram profile score /100 (instagram_profile checklist)
POST /marketing/studio/audits   GET  .../audits[/{id}]             social audit = measured snapshot + AI assessment
POST /marketing/studio/plans    GET  .../plans[/{id}]              strategy + content calendar
POST /marketing/studio/plans/{id}/content                          draft items for the plan's calendar entries
GET  /marketing/studio/content  POST same                          content items
GET  /marketing/studio/content/{id}                                item + current/approved version + history
POST /marketing/studio/content/{id}/versions                       save an edit (new version; voids an approval)
POST /marketing/studio/content/{id}/generate                       AI writes a new version (async)
POST /marketing/studio/content/{id}/submit | approve | reject | archive   (submit refuses a draft without photos)
POST /marketing/studio/content/{id}/undo-humanize                  restore the AI's wording the humanizer replaced (new version)
POST /marketing/studio/content/{id}/hooks/{n}/choose               reels: use opening line n (new version + formula saved)
GET|POST /marketing/studio/media (multipart); POST media/{id}/render, GET templates: library + template creatives
GET  /marketing/studio/usage                                       metered usage for this module
GET  /marketing/studio/settings   PUT same (owner)                 opt-in switches (AI images), humanizer keep_words; GET image-models
POST /marketing/studio/images     GET same                         AI image jobs (async; result needs approval)
POST /marketing/studio/media/{id}/approve | reject                 review an AI image (marketing.approve)
"""
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

import structlog
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user, require_module
from app.core.database import get_db
from app.models.marketing import MarketingAudit, MarketingContent, MarketingImageJob, MarketingPlan
from app.models.media_asset import MediaAsset
from app.models.property import Property
from app.models.tenant import Tenant
from app.models.usage_event import UsageEvent
from app.models.user import User
from app.services import marketing_ai_service as ai
from app.services import marketing_content_service as svc
from app.services import marketing_humanize as human
from app.services import marketing_image_service as images
from app.services import media_library_service as media
from app.services.authz_service import require_capability
from app.services.media_storage import get_presigned_media_url

log = structlog.get_logger()
router = APIRouter(prefix="/marketing/studio", tags=["marketing-studio"])

_module = Depends(require_module("marketing_studio"))
_read = Depends(require_capability("marketing.read"))
_edit = Depends(require_capability("marketing.edit"))
_approve = Depends(require_capability("marketing.approve"))
_owner_settings = Depends(require_capability("settings.manage"))
MAX_PLAN_DAYS = 62


def _run(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except svc.MarketingError as exc:
        raise HTTPException(status_code=exc.status, detail={"code": exc.code, "message": exc.message, "problems": exc.problems})
    except media.MediaError as exc:
        raise HTTPException(status_code=exc.status, detail={"code": exc.code, "message": exc.message, "problems": []})


def _tenant(db: Session, user: User) -> Tenant:
    return db.query(Tenant).filter_by(id=user.tenant_id).one()


def _check_property(db: Session, tenant_id: str, property_id: Optional[str]) -> None:
    if property_id and db.query(Property.id).filter_by(id=property_id, tenant_id=tenant_id).first() is None:
        raise HTTPException(status_code=404, detail={"code": "property_not_found", "message": "No such property.", "problems": []})


def _queue(db: Session, task, model, row_id: str, tenant_id: str, *args) -> None:
    """Queue after commit. If the broker is down, record the failure instead of leaving the row pending forever."""
    try:
        task.delay(tenant_id, row_id, *args)
    except Exception as exc:  # noqa: BLE001
        log.error("marketing_queue_failed", row_id=row_id, error=str(exc))
        ai.mark_failed(db, model, row_id, tenant_id, "Could not start the AI job (queue unavailable). Try again.")
        db.commit()
        raise HTTPException(status_code=503, detail={"code": "queue_unavailable", "message": "Background jobs are unavailable.", "problems": []})


# ── Profile + measured data ─────────────────────────────────────────────────────────────────────────────────────────

@router.get("/profile")
def get_profile(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    tenant = _tenant(db, user)
    return {"brand_name": tenant.brand_name or tenant.name, "profile": ai.get_profile(tenant)}


@router.put("/profile")
def put_profile(body: dict[str, Any], user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_edit):
    tenant = _tenant(db, user)
    try:
        clean = ai.put_profile(db, tenant, body, user.id)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail={"code": "invalid_profile", "message": "Some fields are not valid.",
                                                     "problems": [f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()]})
    db.commit()
    return {"brand_name": tenant.brand_name or tenant.name, "profile": clean}


@router.get("/measured")
def measured(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    return ai.measured_snapshot(db, user.tenant_id)


# ── Audits ──────────────────────────────────────────────────────────────────────────────────────────────────────────

def _audit_out(a: MarketingAudit) -> dict:
    return {"id": a.id, "status": a.status, "error": a.error, "measured": a.measured, "assessment": a.assessment,
            "prompt_version": a.prompt_version, "model": a.model, "created_at": a.created_at, "created_by": a.created_by}


@router.post("/audits", status_code=202)
def create_audit(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_edit):
    from app.workers.tasks.marketing_studio import generate_audit

    audit = MarketingAudit(tenant_id=user.tenant_id, measured=ai.measured_snapshot(db, user.tenant_id), status="pending",
                           created_by=user.id)
    db.add(audit)
    db.commit()
    _queue(db, generate_audit, MarketingAudit, audit.id, user.tenant_id)
    return _audit_out(audit)


@router.get("/audits")
def list_audits(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    rows = (db.query(MarketingAudit).filter_by(tenant_id=user.tenant_id)
            .order_by(MarketingAudit.created_at.desc()).limit(20).all())
    return [_audit_out(a) for a in rows]


@router.get("/audits/{audit_id}")
def get_audit(audit_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    a = db.query(MarketingAudit).filter_by(id=audit_id, tenant_id=user.tenant_id).first()
    if a is None:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "No such audit.", "problems": []})
    return _audit_out(a)


@router.get("/profile-score")
def profile_score(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    """Instagram profile score out of 100 (12 items, a fix per point lost), read from the instagram_profile checklist;
    its automatic checks read Instagram from Celery, so this never calls Instagram."""
    from app.services import marketing_profile_score as profile
    return profile.score(db, _tenant(db, user))


# ── Plans ───────────────────────────────────────────────────────────────────────────────────────────────────────────

class PlanCreate(BaseModel):
    period_start: date
    period_end: date
    brief: Optional[str] = Field(default=None, max_length=2000)
    audit_id: Optional[str] = None


def _plan_out(p: MarketingPlan) -> dict:
    return {"id": p.id, "status": p.status, "error": p.error, "period_start": p.period_start, "period_end": p.period_end,
            "brief": p.brief, "body": p.body, "audit_id": p.audit_id, "prompt_version": p.prompt_version, "model": p.model,
            "created_at": p.created_at}


@router.post("/plans", status_code=202)
def create_plan(body: PlanCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_edit):
    from app.workers.tasks.marketing_studio import generate_plan

    days = (body.period_end - body.period_start).days
    if days < 0 or days >= MAX_PLAN_DAYS:
        raise HTTPException(status_code=422, detail={"code": "bad_period", "problems": [],
                                                     "message": f"The period must run forwards and be at most {MAX_PLAN_DAYS} days."})
    if body.audit_id and db.query(MarketingAudit.id).filter_by(id=body.audit_id, tenant_id=user.tenant_id).first() is None:
        raise HTTPException(status_code=404, detail={"code": "audit_not_found", "message": "No such audit.", "problems": []})
    plan = MarketingPlan(tenant_id=user.tenant_id, period_start=body.period_start.isoformat(),
                         period_end=body.period_end.isoformat(), brief=body.brief, audit_id=body.audit_id,
                         status="pending", created_by=user.id)
    db.add(plan)
    db.commit()
    _queue(db, generate_plan, MarketingPlan, plan.id, user.tenant_id)
    return _plan_out(plan)


@router.get("/plans")
def list_plans(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    rows = db.query(MarketingPlan).filter_by(tenant_id=user.tenant_id).order_by(MarketingPlan.created_at.desc()).limit(20).all()
    return [_plan_out(p) for p in rows]


def _plan_or_404(db: Session, tenant_id: str, plan_id: str) -> MarketingPlan:
    p = db.query(MarketingPlan).filter_by(id=plan_id, tenant_id=tenant_id).first()
    if p is None:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "No such plan.", "problems": []})
    return p


@router.get("/plans/{plan_id}")
def get_plan(plan_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    return _plan_out(_plan_or_404(db, user.tenant_id, plan_id))


@router.post("/plans/{plan_id}/content", status_code=201)
def content_from_plan(plan_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_edit):
    """One empty draft item per calendar entry. Re-running skips entries that already have an item."""
    plan = _plan_or_404(db, user.tenant_id, plan_id)
    if plan.status != "ready":
        raise HTTPException(status_code=409, detail={"code": "plan_not_ready", "message": "The plan is not ready.", "problems": []})
    have = {(c.planned_for, c.kind, c.title) for c in db.query(MarketingContent).filter_by(tenant_id=user.tenant_id, plan_id=plan.id)}
    created = []
    for e in (plan.body or {}).get("calendar", []):
        title = f"{e['pillar']}: {e['idea']}"[:160]
        if (e["date"], e["kind"], title) in have:
            continue
        created.append(svc.create_item(db, user.tenant_id, kind=e["kind"], title=title, actor_id=user.id,
                                       plan_id=plan.id, planned_for=e["date"]))
    db.commit()
    return {"created": len(created), "ids": [c.id for c in created]}


# ── Content ─────────────────────────────────────────────────────────────────────────────────────────────────────────

class ContentCreate(BaseModel):
    kind: str
    title: str = Field(min_length=1, max_length=160)
    payload: Optional[dict[str, Any]] = None
    property_id: Optional[str] = None
    planned_for: Optional[date] = None


class VersionCreate(BaseModel):
    payload: dict[str, Any]
    note: Optional[str] = Field(default=None, max_length=500)


class GenerateRequest(BaseModel):
    brief: Optional[str] = Field(default=None, max_length=1000)


class Decision(BaseModel):
    version_id: str
    note: Optional[str] = Field(default=None, max_length=500)


def _version_out(v) -> Optional[dict]:
    if v is None:
        return None
    return {"id": v.id, "version": v.version, "payload": v.payload, "sha256": v.sha256, "origin": v.origin, "note": v.note,
            "prompt_version": v.prompt_version, "model": v.model, "created_by": v.created_by, "created_at": v.created_at}


def _item_out(db: Session, item: MarketingContent, *, full: bool = False) -> dict:
    out = {"id": item.id, "kind": item.kind, "channel": item.channel, "title": item.title, "status": item.status,
           "property_id": item.property_id, "plan_id": item.plan_id, "planned_for": item.planned_for,
           "current_version_id": item.current_version_id, "approved_version_id": item.approved_version_id,
           "generation_status": item.generation_status, "generation_error": item.generation_error,
           "created_by": item.created_by, "created_at": item.created_at, "updated_at": item.updated_at,
           "hook_formula": item.hook_formula}
    if item.status in ("draft", "rejected"):            # "Needs photos": submit refuses it
        v = svc.get_version(db, item.tenant_id, item.current_version_id)
        out["needs_photos"] = svc.missing_photos(item.kind, v.payload) if v is not None else []
    if full:
        h = svc.history(db, item.tenant_id, item.id)
        current = svc.get_version(db, item.tenant_id, item.current_version_id)
        out["current"] = _version_out(current)
        out["text_checks"] = svc.text_checks(db, item.tenant_id, item, current)   # caption checks, human score, fixes
        out["hook_plan"] = item.hook_plan          # reels: scored opening lines, script, timed shot list
        out["versions"] = [_version_out(v) for v in h["versions"]]
        out["decisions"] = [{"id": d.id, "version_id": d.version_id, "decision": d.decision, "note": d.note,
                             "actor_user_id": d.actor_user_id, "created_at": d.created_at} for d in h["decisions"]]
    return out


@router.get("/content")
def list_content(status: Optional[str] = Query(None), user: User = Depends(get_current_user), db: Session = Depends(get_db),
                 _m=_module, _c=_read):
    q = db.query(MarketingContent).filter(MarketingContent.tenant_id == user.tenant_id)
    q = q.filter(MarketingContent.status == status) if status else q.filter(MarketingContent.status != "archived")
    return [_item_out(db, i) for i in q.order_by(MarketingContent.updated_at.desc()).limit(200).all()]


@router.post("/content", status_code=201)
def create_content(body: ContentCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_edit):
    _check_property(db, user.tenant_id, body.property_id)
    item = _run(svc.create_item, db, user.tenant_id, kind=body.kind, title=body.title, actor_id=user.id, payload=body.payload,
                property_id=body.property_id, planned_for=body.planned_for.isoformat() if body.planned_for else None)
    db.commit()
    return _item_out(db, item, full=True)


@router.get("/content/{item_id}")  # + needs_photos (drafts)
def get_content(item_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    return _item_out(db, _run(svc.get_item, db, user.tenant_id, item_id), full=True)


@router.post("/content/{item_id}/versions", status_code=201)
def add_version(item_id: str, body: VersionCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db),
                _m=_module, _c=_edit):
    _run(svc.add_version, db, user.tenant_id, item_id, body.payload, origin="human", actor_id=user.id, note=body.note)
    db.commit()
    return _item_out(db, _run(svc.get_item, db, user.tenant_id, item_id), full=True)


@router.post("/content/{item_id}/generate", status_code=202)
def generate(item_id: str, body: GenerateRequest = GenerateRequest(), user: User = Depends(get_current_user),
             db: Session = Depends(get_db), _m=_module, _c=_edit):
    from app.workers.tasks.marketing_studio import generate_content

    item = _run(svc.get_item, db, user.tenant_id, item_id)
    if item.status == "archived":
        raise HTTPException(status_code=409, detail={"code": "archived", "message": "Archived content cannot change.", "problems": []})
    if item.kind == "article":   # guides have their own writer (website_blog); the copywriter here writes Instagram posts
        raise HTTPException(status_code=409, detail={"code": "website_only", "message": "Write guides from the Website screen.", "problems": []})
    n = (db.query(MarketingContent)
         .filter(MarketingContent.id == item.id, MarketingContent.tenant_id == user.tenant_id,
                 MarketingContent.generation_status != "pending")
         .update({"generation_status": "pending", "generation_error": None}, synchronize_session=False))
    if n != 1:
        raise HTTPException(status_code=409, detail={"code": "generation_in_progress", "message": "Already generating.", "problems": []})
    db.commit()
    _queue(db, generate_content, MarketingContent, item.id, user.tenant_id, user.id, body.brief or "")
    db.refresh(item)
    return _item_out(db, item)


@router.post("/content/{item_id}/undo-humanize", status_code=201)
def undo_humanize(item_id: str, body: Decision, user: User = Depends(get_current_user), db: Session = Depends(get_db),
                  _m=_module, _c=_edit):
    """Put back the AI's original wording the humanizer replaced; saved as a new version (needs approval again)."""
    _run(svc.undo_humanize, db, user.tenant_id, item_id, body.version_id, user)
    db.commit()
    return _item_out(db, _run(svc.get_item, db, user.tenant_id, item_id), full=True)


@router.post("/content/{item_id}/hooks/{n}/choose", status_code=201)
def choose_hook(item_id: str, n: int, body: Decision, user: User = Depends(get_current_user), db: Session = Depends(get_db),
                _m=_module, _c=_edit):
    """Use reel opening line n: its on-screen text goes on the first clip (new version) and its formula is saved."""
    from app.services import marketing_hooks as hooks
    _run(hooks.choose, db, user.tenant_id, item_id, n, body.version_id, user)
    db.commit()
    return _item_out(db, _run(svc.get_item, db, user.tenant_id, item_id), full=True)


@router.post("/content/{item_id}/submit")
def submit(item_id: str, body: Decision, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_edit):
    item = _run(svc.submit, db, user.tenant_id, item_id, body.version_id, user)
    db.commit()
    from app.services.marketing_agency_service import notify_needs_approval
    notify_needs_approval(db, user.tenant_id, "Marketing: approval needed", f"“{item.title}” is waiting for approval.")
    from app.services.marketing_review_service import request_ai
    request_ai(db, db.query(Tenant).filter_by(id=user.tenant_id).one(), item)     # advice for the approver (M1)
    return _item_out(db, item, full=True)


@router.post("/content/{item_id}/approve")
def approve(item_id: str, body: Decision, user: User = Depends(get_current_user), db: Session = Depends(get_db),
            _m=_module, _c=_approve):
    item = _run(svc.approve, db, user.tenant_id, item_id, body.version_id, user, body.note)
    db.commit()                      # the yes is saved before anybody is told about it
    from app.services.marketing_publish_service import on_approved
    on_approved(db, _tenant(db, user), item.id)
    db.commit()
    db.refresh(item)
    return _item_out(db, item, full=True)


@router.post("/content/{item_id}/reject")
def reject(item_id: str, body: Decision, user: User = Depends(get_current_user), db: Session = Depends(get_db),
           _m=_module, _c=_approve):
    item = _run(svc.reject, db, user.tenant_id, item_id, body.version_id, user, body.note)
    db.commit()
    return _item_out(db, item, full=True)


@router.post("/content/{item_id}/archive")
def archive(item_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_edit):
    item = _run(svc.archive, db, user.tenant_id, item_id, user.id)
    db.commit()
    return _item_out(db, item)


# ── Media ───────────────────────────────────────────────────────────────────────────────────────────────────────────

def _asset_out(a: MediaAsset) -> dict:
    return {"id": a.id, "url": get_presigned_media_url(a.storage_key, expires_in=900), "mime_type": a.mime_type, "status": a.status,
            "created_by": a.created_by,
            "width": a.width, "height": a.height, "bytes": a.bytes, "alt_text": a.alt_text, "source": a.source,
            "provenance": a.provenance, "property_id": a.property_id, "created_at": a.created_at,
            "tags": a.tags, "people_ok": bool(a.people_ok), "duration_ms": a.duration_ms}


@router.get("/media")
def list_media(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    rows = (db.query(MediaAsset).filter(MediaAsset.tenant_id == user.tenant_id, MediaAsset.status.in_(("active", "pending_review")))
            .order_by(MediaAsset.created_at.desc()).limit(200).all())
    return [_asset_out(a) for a in rows]


@router.post("/media", status_code=201)
async def upload_media(file: UploadFile = File(...), alt_text: Optional[str] = Form(default=None, max_length=300),
                       property_id: Optional[str] = Form(default=None), user: User = Depends(get_current_user),
                       db: Session = Depends(get_db), _m=_module, _c=_edit):
    _check_property(db, user.tenant_id, property_id)
    raw = await file.read(media.MAX_UPLOAD_BYTES + 1)
    asset = _run(media.add_upload, db, user.tenant_id, raw, actor_id=user.id, alt_text=alt_text, property_id=property_id)
    db.commit()
    from app.services.marketing_vision import queue as queue_tagging
    queue_tagging(user.tenant_id, [asset.id] if asset.tagged_at is None else [])        # vision tags (M2), best effort
    return _asset_out(asset)


@router.get("/templates")
def templates(_m=_module, _c=_read):
    return [{"key": k, "label": v["label"], "width": v["size"][0], "height": v["size"][1]} for k, v in media.TEMPLATES.items()]


class RenderRequest(BaseModel):
    template: str
    headline: str = Field(min_length=1, max_length=80)
    subline: Optional[str] = Field(default=None, max_length=120)


@router.post("/media/{asset_id}/render", status_code=201)
def render(asset_id: str, body: RenderRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db),
           _m=_module, _c=_edit):
    tenant = _tenant(db, user)
    problems = svc.check_text(db, user.tenant_id, {"headline": body.headline, "subline": body.subline or ""})
    if problems:
        raise HTTPException(status_code=422, detail={"code": "content_not_allowed", "message": "The text breaks a workspace rule.",
                                                     "problems": problems})
    asset = _run(media.render_creative, db, tenant, asset_id, template=body.template, headline=body.headline,
                 subline=body.subline, actor_id=user.id)
    db.commit()
    return _asset_out(asset)


# ── Usage ───────────────────────────────────────────────────────────────────────────────────────────────────────────

@router.get("/usage")
def usage(days: int = Query(30, ge=1, le=366), user: User = Depends(get_current_user), db: Session = Depends(get_db),
          _m=_module, _c=_read):
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = (db.query(UsageEvent.kind, func.count(UsageEvent.id), func.coalesce(func.sum(UsageEvent.units), 0))
            .filter(UsageEvent.tenant_id == user.tenant_id, UsageEvent.module == "marketing_studio", UsageEvent.created_at >= since)
            .group_by(UsageEvent.kind).all())
    return {"days": days, "since": since.isoformat(), "by_kind": [{"kind": k, "events": n, "units": int(u)} for k, n, u in rows]}


# ── AI images (opt-in) ──────────────────────────────────────────────────────────────────────────────────────────────

class StudioSettings(BaseModel):
    ai_images_enabled: Optional[bool] = None
    ai_images_monthly_cap: Optional[int] = Field(default=None, ge=0, le=images.MAX_MONTHLY_CAP)
    keep_words: Optional[list[str]] = Field(default=None, max_length=human.MAX_KEEP_WORDS)   # humanizer exceptions


def _settings_out(db: Session, tenant: Tenant) -> dict:
    return {"ai_images_enabled": images.ai_images_enabled(tenant), "ai_images_monthly_cap": images.monthly_cap(tenant),
            "ai_images_used_this_month": images.used_this_month(db, tenant), "default_model": images.image_adapter.DEFAULT_MODEL,
            "keep_words": human.keep_words(tenant)}


@router.get("/settings")
def get_settings(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    return _settings_out(db, _tenant(db, user))


@router.put("/settings")
def put_settings(body: StudioSettings, user: User = Depends(get_current_user), db: Session = Depends(get_db),
                 _m=_module, _c=_owner_settings):
    tenant = _tenant(db, user)
    if body.ai_images_enabled is not None:
        images.set_ai_images(db, tenant, body.ai_images_enabled, user.id)
    if body.ai_images_monthly_cap is not None:
        _run(images.set_monthly_cap, db, tenant, body.ai_images_monthly_cap, user.id)
    if body.keep_words is not None:
        human.set_keep_words(db, tenant, body.keep_words, user.id)
    db.commit()
    return _settings_out(db, tenant)


@router.get("/image-models")
def image_models(_m=_module, _c=_read):
    return images.models_catalogue()


class ImageRequest(BaseModel):
    prompt: str = Field(min_length=3, max_length=images.PROMPT_MAX)
    model: str = "gemini-3.1-flash-lite-image"
    shape: str = "portrait"
    seed: Optional[int] = Field(default=None, ge=0, le=2**31 - 1)


def _job_out(j: MarketingImageJob) -> dict:
    return {"id": j.id, "prompt": j.prompt, "model": j.model, "shape": j.shape, "status": j.status, "error": j.error,
            "asset_id": j.asset_id, "created_by": j.created_by, "created_at": j.created_at}


@router.post("/images", status_code=202)
def request_image(body: ImageRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db),
                  _m=_module, _c=_edit):
    from app.workers.tasks.marketing_studio import generate_image

    job = _run(images.request_image, db, _tenant(db, user), prompt=body.prompt, model=body.model, shape=body.shape,
               actor_id=user.id, seed=body.seed)
    db.commit()
    _queue(db, generate_image, MarketingImageJob, job.id, user.tenant_id)
    return _job_out(job)


@router.get("/images")
def list_images(user: User = Depends(get_current_user), db: Session = Depends(get_db), _m=_module, _c=_read):
    rows = (db.query(MarketingImageJob).filter_by(tenant_id=user.tenant_id)
            .order_by(MarketingImageJob.created_at.desc()).limit(50).all())
    return [_job_out(j) for j in rows]


class ReviewNote(BaseModel):
    note: Optional[str] = Field(default=None, max_length=500)


@router.post("/media/{asset_id}/approve")
def approve_image(asset_id: str, body: ReviewNote = ReviewNote(), user: User = Depends(get_current_user),
                  db: Session = Depends(get_db), _m=_module, _c=_approve):
    asset = _run(images.review_image, db, user.tenant_id, asset_id, user, approve=True, note=body.note)
    db.commit()
    return _asset_out(asset)


@router.post("/media/{asset_id}/reject")
def reject_image(asset_id: str, body: ReviewNote = ReviewNote(), user: User = Depends(get_current_user),
                 db: Session = Depends(get_db), _m=_module, _c=_approve):
    asset = _run(images.review_image, db, user.tenant_id, asset_id, user, approve=False, note=body.note)
    db.commit()
    return _asset_out(asset)


# ── Unified cross-channel calendar ──────────────────────────────────────────────────────────────────────────────────

def _iso_day(val) -> Optional[str]:
    if not val:
        return None
    if hasattr(val, "date") and callable(val.date):
        return val.date().isoformat()
    if hasattr(val, "isoformat"):
        return str(val.isoformat())[:10]
    s = str(val).strip()
    return s[:10] if len(s) >= 10 else None


@router.get("/calendar/all")      # GET /calendar is the season calendar (marketing_strategy)
def unified_calendar(
    from_date: Optional[str] = Query(None),
    to_date: Optional[str] = Query(None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _m=_module,
    _c=_read,
):
    """Aggregate scheduled & published items across Instagram, Facebook, Google Business Profile,
    WhatsApp campaigns, and Creator barter stays into one tenant-scoped timeline."""
    from datetime import timedelta, timezone

    from app.api.v1.endpoints.messaging import WACampaign
    from app.models.marketing import MarketingPublishAttempt
    from app.models.marketing_partners import MarketingCreator, MarketingCreatorDeal

    now = datetime.now(timezone.utc)
    lo = _iso_day(from_date) or (now - timedelta(days=30)).date().isoformat()
    hi = _iso_day(to_date) or (now + timedelta(days=60)).date().isoformat()

    events: list[dict] = []

    # 1. Scheduled / published attempts (Instagram, Facebook, Google Business Profile)
    attempts = (
        db.query(MarketingPublishAttempt, MarketingContent)
        .join(MarketingContent, MarketingPublishAttempt.content_id == MarketingContent.id)
        .filter(
            MarketingPublishAttempt.tenant_id == user.tenant_id,
            MarketingPublishAttempt.status != "cancelled",
        )
        .order_by(MarketingPublishAttempt.scheduled_for.asc())
        .limit(300)
        .all()
    )
    attempted_items: set[str] = set()
    for a, c in attempts:
        when_val = a.published_at if a.status == "published" and a.published_at else a.scheduled_for
        day_str = _iso_day(when_val)
        if not day_str or day_str < lo or day_str > hi:
            continue
        attempted_items.add(c.id)
        ch = (a.channel or c.channel or "instagram").lower()
        events.append({
            "id": f"pub:{a.id}",
            "source_id": a.id,
            "channel": ch,
            "kind": c.kind,
            "title": c.title,
            "date": day_str,
            "at": when_val.isoformat() if hasattr(when_val, "isoformat") else None,
            "status": a.status,
            "subtitle": f"{c.kind.title()} · {a.status}",
            "item_id": c.id,
            "version_id": a.version_id,
            "created_by": c.created_by,
            "permalink": a.permalink,
            "link": None,
        })

    # 2. Content waiting for approval, approved-unscheduled, or planned drafts
    pending_content = (
        db.query(MarketingContent)
        .filter(
            MarketingContent.tenant_id == user.tenant_id,
            MarketingContent.status.in_(("in_review", "approved", "draft")),
        )
        .order_by(MarketingContent.updated_at.desc())
        .limit(150)
        .all()
    )
    for c in pending_content:
        if c.id in attempted_items and c.status not in ("in_review", "approved"):
            continue
        day_str = _iso_day(c.planned_for) if c.planned_for else (
            _iso_day(c.updated_at) if c.status in ("in_review", "approved") else None
        )
        if not day_str or day_str < lo or day_str > hi:
            continue
        ch = (c.channel or "instagram").lower()
        events.append({
            "id": f"content:{c.id}",
            "source_id": c.id,
            "channel": ch,
            "kind": c.kind,
            "title": c.title,
            "date": day_str,
            "at": c.updated_at.isoformat() if hasattr(c.updated_at, "isoformat") and c.updated_at else None,
            "status": c.status,
            "subtitle": "Waiting for approval" if c.status == "in_review" else (
                "Approved · ready to schedule" if c.status == "approved" else "Planned draft"
            ),
            "item_id": c.id,
            "version_id": c.current_version_id,
            "created_by": c.created_by,
            "permalink": None,
            "link": None,
        })

    # 3. WhatsApp campaigns
    campaigns = (
        db.query(WACampaign)
        .filter(WACampaign.tenant_id == user.tenant_id)
        .order_by(WACampaign.created_at.desc())
        .limit(100)
        .all()
    )
    for w in campaigns:
        day_str = _iso_day(w.scheduled_at) or _iso_day(w.created_at)
        if not day_str or day_str < lo or day_str > hi:
            continue
        st = getattr(w.status, "value", w.status) or "draft"
        events.append({
            "id": f"wa:{w.id}",
            "source_id": w.id,
            "channel": "whatsapp",
            "kind": "campaign",
            "title": w.name,
            "date": day_str,
            "at": w.scheduled_at or (w.created_at.isoformat() if hasattr(w.created_at, "isoformat") and w.created_at else None),
            "status": str(st).lower(),
            "subtitle": f"Sent {w.sent_count or '0'} · Delivered {w.delivered_count or '0'}",
            "item_id": None,
            "version_id": None,
            "created_by": None,
            "permalink": None,
            "link": "/dashboard/messaging/campaigns",
        })

    # 4. Creator barter stay dates
    deals = (
        db.query(MarketingCreatorDeal, MarketingCreator)
        .join(MarketingCreator, MarketingCreatorDeal.creator_id == MarketingCreator.id)
        .filter(
            MarketingCreatorDeal.tenant_id == user.tenant_id,
            MarketingCreatorDeal.status != "cancelled",
            MarketingCreatorDeal.check_in.isnot(None),
        )
        .order_by(MarketingCreatorDeal.check_in.asc())
        .limit(100)
        .all()
    )
    for d, cr in deals:
        day_str = _iso_day(d.check_in)
        if not day_str or day_str < lo or day_str > hi:
            continue
        end_str = _iso_day(d.check_out)
        range_label = f"{day_str} → {end_str}" if end_str else day_str
        events.append({
            "id": f"creator:{d.id}",
            "source_id": d.id,
            "channel": "creator",
            "kind": "barter_stay",
            "title": f"@{cr.handle} creator stay",
            "date": day_str,
            "end_date": end_str,
            "at": None,
            "status": d.status,
            "subtitle": f"Barter stay ({range_label})",
            "item_id": None,
            "version_id": None,
            "created_by": d.created_by,
            "permalink": None,
            "link": "/dashboard/marketing/studio?tab=partners",
        })

    events.sort(key=lambda e: (e["date"], e.get("at") or "", e["title"]))
    return {"from_date": lo, "to_date": hi, "events": events}


# ── Unified Search, Local & Analytics overview (GBP + GSC + GA4 + PageSpeed + Meta ROAS + AEO) ──────────────────────

@router.get("/analytics/overview")
def analytics_overview(
    days: int = Query(28, ge=7, le=90),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _m=_module,
    _c=_read,
):
    """Unified analytics payload for Marketing Studio → Analytics. Gracefully returns null for unconnected sources."""
    from datetime import timedelta

    from app.models.ad_metrics import AdMetric
    from app.models.tenant import Tenant
    from app.services import google_metrics
    from app.services import marketing_channel_connections as conns
    from app.services import search_console_connection as gsc_conn
    from app.services import website_aeo
    from app.services.business_data_service import tenant_today

    tenant = db.query(Tenant).filter_by(id=user.tenant_id).first()
    today = tenant_today(db, user.tenant_id)
    start = today - timedelta(days=days)

    google_summary = google_metrics.summary(
        db,
        user.tenant_id,
        today,
        days,
        money=gsc_conn.money_queries(db, user.tenant_id),
    )

    ga4_integ = conns.connection(db, user.tenant_id, "google_analytics")
    gbp_st = conns.status(db, user.tenant_id).get("google", {})
    gsc_st = gsc_conn.status(db, user.tenant_id)

    # Meta Ads spend & ROAS (safe fallback when no AdMetric rows exist)
    meta_rows = (
        db.query(AdMetric)
        .filter(AdMetric.tenant_id == user.tenant_id, AdMetric.date >= start)
        .all()
    )
    meta_summary = None
    if meta_rows:
        spend = sum(float(getattr(r, "spend", 0) or 0) for r in meta_rows)
        clicks = sum(int(getattr(r, "clicks", 0) or 0) for r in meta_rows)
        impressions = sum(int(getattr(r, "impressions", 0) or 0) for r in meta_rows)
        purchase_val = sum(float(getattr(r, "purchase_value", 0) or getattr(r, "revenue", 0) or 0) for r in meta_rows)
        roas = round(purchase_val / spend, 2) if spend > 0 and purchase_val > 0 else None
        meta_summary = {
            "spend": round(spend, 2),
            "clicks": clicks,
            "impressions": impressions,
            "revenue": round(purchase_val, 2),
            "roas": roas,
        }

    aeo = website_aeo.readiness(db, tenant, today) if tenant else {"score": 0, "passed": 0, "total": 0, "checks": []}
    gbp_drafts = website_aeo.weekly_gbp_drafts(db, tenant) if tenant else []

    return {
        "days": days,
        "connections": {
            "gbp": bool(gbp_st.get("connected")),
            "gsc": bool(gsc_st.get("connected") and gsc_st.get("property")),
            "ga4": bool(ga4_integ and ga4_integ.credentials_kms_blob and (ga4_integ.config or {}).get("property_id")),
            "pagespeed": bool(google_summary.get("speed", {}).get("pages")),
            "meta_ads": meta_summary is not None,
        },
        "google": google_summary,
        "ga4": google_summary.get("ga4"),
        "meta_ads": meta_summary,
        "aeo": aeo,
        "gbp_drafts": gbp_drafts,
    }
