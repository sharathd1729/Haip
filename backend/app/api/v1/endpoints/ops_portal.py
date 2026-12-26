"""The Operations screens that came with the guest app (services/ops_portal.py, ops_requests.py).

  GET  /ops/board                              live guest requests, who is on duty, what is coming up today
  GET  /ops/requests/{id}                      one request: chat, what happened, the booking, same problem before
  POST /ops/requests/{id}/accept|on-way|give|messages|fixed
  GET  /ops/arrivals                           who is here, who is coming, what is missing
  POST /ops/arrivals/{stay}/remind|link        WhatsApp to the guest; 409 with the reason when it could not go
  GET  /ops/extras?start&end                   paid extras to deliver + requests that need a yes
  POST /ops/extras/{order}/give|progress|move  who does it; packed / on the way / delivered; another evening or a refund
  GET  /ops/alert-rules, PUT|DELETE /ops/alert-rules/{type}, POST /ops/alert-rules/{type}/test
  GET  /ops/results?days=7|30
  GET|PUT /ops/guest-app                       settings; POST .../photo?what=logo|cover; .../extras (list, details, photo)
  POST /ops/staff/{id}/phone-page              the staff member's private link; reset=true signs the old phone out

Reads need ops.read, work ops.write, settings ops.manage. Amounts need bookings.read.
"""

from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.database import get_db
from app.models.guest_addons import GuestAddonOrder
from app.models.ops import OpsItem
from app.models.property import Property, PropertyAddOn, Stay
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.guest_app import (
    EMERGENCY,
    FONTS,
    ICONS,
    THEMES,
    AddonDetails,
    AlertRuleIn,
    AssignIn,
    ExtendIn,
    GuestAppConfig,
    JoinIn,
    ManualAnswerIn,
    MoveOrderIn,
    OnWayIn,
    ProgressIn,
    StayChangeOfferIn,
)
from app.schemas.ops import SEVERITIES
from app.schemas.ops_files import CompensationDecisionIn, CompensationIn, ExpenseIn
from app.services import (
    guest_addons,
    guest_compensation_service,
    guest_app,
    guest_app_config,
    guest_app_messages,
    guest_login,
    media_storage,
    ops_portal,
    ops_money,
    ops_requests,
    staff_app,
    staff_service,
)
from app.services import ops_escalation_service as esc
from app.services.authz_service import has_capability, require_capability
from app.services.booking_agenda_service import tenant_today
from app.services.ops_fleet_service import MAX_PAPER_FILE
from app.workers.tasks.guest_app import queue
from app.workers.tasks.ops_escalation import queue_delivery

router = APIRouter(prefix="/ops", tags=["operations"])
_read = require_capability("ops.read", "ops.manage")
_write = require_capability("ops.write", "ops.manage")
_add = require_capability("ops.write", "ops.manage", "bookings.write")
_manage = require_capability("ops.manage")


def _tenant(db: Session, user: User) -> Tenant:
    return db.get(Tenant, user.tenant_id)


def _money(db: Session, user: User) -> bool:
    return has_capability(db, user, "bookings.read")


def _audit(db: Session, user: User, action: str, kind: str, target: str, payload: dict | None = None) -> None:
    append_audit(
        db,
        tenant_id=user.tenant_id,
        actor_user_id=user.id,
        action=action,
        target_type=kind,
        target_id=target,
        payload=payload or {},
    )


# ── Live ────────────────────────────────────────────────────────────────────


@router.get("/board")
def board(user: User = Depends(_read), db: Session = Depends(get_db)):
    today = tenant_today(db, user.tenant_id)
    due = ops_portal.extras_rows(db, user.tenant_id, today, today)
    return {
        **ops_requests.board(db, user.tenant_id, today),
        "extras": [x for x in due if x["progress"] != "delivered" and not x["refund_status"]],
        "team": ops_portal.team_now(db, user.tenant_id),
        "coming_up": ops_portal.coming_up(db, user.tenant_id, today),
        "guest_app": guest_app_config.for_tenant(db, user.tenant_id).enabled,
    }


@router.get("/requests/{item_id}")
def one(item_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_requests.team_view(db, ops_requests.get(db, user.tenant_id, item_id), detail=True)


def _after(
    db: Session, user: User, item: OpsItem, action: str, tell: str | None, sends: list[str] | None = None
) -> dict:
    _audit(db, user, f"ops.item.{action}", "ops_item", item.id)
    db.commit()
    if sends:
        queue_delivery(user.tenant_id, sends)
    if tell:
        queue("tell", user.tenant_id, item.id, tell)
    return ops_requests.team_view(db, item, detail=True)


@router.post("/requests/{item_id}/accept")
def accept(item_id: str, user: User = Depends(_write), db: Session = Depends(get_db)):
    item = ops_requests.get(db, user.tenant_id, item_id)
    ops_requests.accept(db, item, user_id=user.id)
    return _after(db, user, item, "acknowledged", "accepted")


@router.post("/requests/{item_id}/on-way")
def on_way(item_id: str, body: OnWayIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    item = ops_requests.get(db, user.tenant_id, item_id)
    ops_requests.on_way(db, item, body.minutes, user_id=user.id)
    return _after(db, user, item, "on_way", "on_way")


@router.post("/requests/{item_id}/give")
def give(item_id: str, body: AssignIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    item = ops_requests.get(db, user.tenant_id, item_id)
    staff = staff_service.get_staff(db, user.tenant_id, body.staff_id)
    sends = ops_requests.give_to(db, item, staff, user.id)
    return _after(db, user, item, "assigned", "accepted", sends)


def _file_sync(user: User, folder: str, file: UploadFile | None) -> str | None:
    if file is None or not file.filename:
        return None
    raw = file.file.read(MAX_PAPER_FILE + 1)
    return ops_requests.store_photo(user.tenant_id, folder, raw, file.content_type or "")


@router.post("/requests/{item_id}/messages", status_code=201)
def write(
    item_id: str,
    text: str = Form(default="", max_length=1000),
    note: bool = Form(default=False),
    file: UploadFile | None = File(default=None),
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    item = ops_requests.get(db, user.tenant_id, item_id)
    key = _file_sync(user, item.stay_id or item.id, file)
    ops_requests.team_wrote(db, item, user.name, text, key, note)
    return _after(db, user, item, "note_added" if note else "message_sent", None if note else "team_wrote")


@router.post("/requests", status_code=201)
def add_request(
    stay_id: str | None = Form(default=None, max_length=64),
    property_id: str | None = Form(default=None, max_length=64),
    type: str = Form(..., max_length=30),  # noqa: A002 -- the field's name on the form
    severity: str | None = Form(default=None, max_length=10),
    text: str = Form(default="", max_length=1000),
    file: UploadFile | None = File(default=None),
    user: User = Depends(_add),
    db: Session = Depends(get_db),
):
    """Staff add a request for a caller: for a booking, or for a unit with no booking."""
    if severity is not None and severity not in SEVERITIES:
        raise HTTPException(status_code=422, detail="Choose a valid severity.")
    key = _file_sync(user, stay_id or property_id or "manual", file)
    item, sends = ops_requests.add_manual_request(
        db,
        user.tenant_id,
        actor_user_id=user.id,
        actor_name=user.name,
        stay_id=stay_id or None,
        property_id=property_id or None,
        request_type=type,
        severity=severity or None,
        text=text,
        photo_key=key,
    )
    return _after(db, user, item, "manual_request", None, sends)


@router.post("/requests/{item_id}/extend")
def extend(item_id: str, body: ExtendIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    item = ops_requests.get(db, user.tenant_id, item_id)
    try:
        esc.extend_promise(db, item, body.minutes, user_id=user.id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return _after(db, user, item, "time_extended", "new_time")


@router.post("/requests/{item_id}/join")
def join(item_id: str, body: JoinIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    """Join this request to an older one about the same thing: the chat moves there, this one is hidden."""
    newer = ops_requests.get(db, user.tenant_id, item_id)
    older = ops_requests.get(db, user.tenant_id, body.target_item_id)
    ops_requests.join_requests(db, older, newer, actor_user_id=user.id)
    db.commit()
    return ops_requests.team_view(db, older, detail=True)


@router.post("/requests/{item_id}/answer")
def manual_answer(item_id: str, body: ManualAnswerIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    """The guest answered "Is it fixed?" by phone: staff record it."""
    item = ops_requests.get(db, user.tenant_id, item_id)
    sends = ops_requests.guest_answer(db, item, body.fixed, body.note)
    return _after(db, user, item, "manual_answer", None, sends)


@router.post("/requests/{item_id}/expenses", status_code=201)
def add_request_expense(item_id: str, body: ExpenseIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    """A bill for this request (a part, a taxi): it goes on the booking's file and is tied to the request."""
    from app.models.ops_files import OpsFile

    item = ops_requests.get(db, user.tenant_id, item_id)
    f = (
        db.query(OpsFile).filter_by(tenant_id=user.tenant_id, stay_id=item.stay_id).first() if item.stay_id else None
    )
    if f is None:
        raise HTTPException(status_code=409, detail="This request has no booking file to put the bill on.")
    ops_money.add_expense(db, f, body.model_copy(update={"ops_item_id": item.id}), actor_id=user.id)
    db.commit()
    return ops_requests.team_view(db, item, detail=True)


@router.post("/requests/{item_id}/stay-change-offer")
def request_stay_change_offer(item_id: str, body: StayChangeOfferIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    """From a guest's request: offer an early check-in, late check-out or extra night on one payment link."""
    item = ops_requests.get(db, user.tenant_id, item_id)
    stay = db.query(Stay).filter_by(id=item.stay_id, tenant_id=user.tenant_id).first() if item.stay_id else None
    if stay is None:
        raise HTTPException(status_code=409, detail="This request is not on a booking, so there is nothing to change.")
    return guest_addons.offer_stay_change(db, stay, actor_user_id=user.id, **body.model_dump())


def _compensation_manager(user: User, db: Session) -> None:
    """Approving or declining goodwill money needs both rights (it posts to the books)."""
    if not (has_capability(db, user, "ops.manage") and has_capability(db, user, "money.manage")):
        raise HTTPException(status_code=403, detail="Only someone who manages both Operations and money can decide this.")


@router.get("/compensations")
def compensations(
    stay_id: str | None = Query(default=None),
    ops_item_id: str | None = Query(default=None),
    status: str | None = Query(default=None, pattern="^(pending|approved|declined|posted)$"),
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    return guest_compensation_service.list_all(db, user.tenant_id, stay_id=stay_id, ops_item_id=ops_item_id, status=status)


@router.post("/compensations", status_code=201)
def request_compensation(body: CompensationIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    c = guest_compensation_service.create(db, user.tenant_id, body, actor_user_id=user.id)
    db.commit()
    return guest_compensation_service.serialize(c)


@router.post("/compensations/{comp_id}/approve")
def approve_compensation(
    comp_id: str, body: CompensationDecisionIn | None = None, user: User = Depends(_manage), db: Session = Depends(get_db)
):
    _compensation_manager(user, db)
    c = guest_compensation_service.approve(
        db, user.tenant_id, comp_id, actor_user_id=user.id, note=body.note if body else None
    )
    db.commit()
    return guest_compensation_service.serialize(c)


@router.post("/compensations/{comp_id}/decline")
def decline_compensation(
    comp_id: str, body: CompensationDecisionIn | None = None, user: User = Depends(_manage), db: Session = Depends(get_db)
):
    _compensation_manager(user, db)
    c = guest_compensation_service.decline(
        db, user.tenant_id, comp_id, actor_user_id=user.id, note=body.note if body else None
    )
    db.commit()
    return guest_compensation_service.serialize(c)


@router.post("/requests/{item_id}/fixed")
def fixed(
    item_id: str,
    cause: str = Form(default="", max_length=80),
    note: str = Form(default="", max_length=500),
    file: UploadFile | None = File(default=None),
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    item = ops_requests.get(db, user.tenant_id, item_id)
    key = _file_sync(user, item.stay_id or item.id, file)
    ops_requests.fixed(db, item, cause=cause, note=note, photo_key=key, author=user.name, user_id=user.id)
    return _after(db, user, item, "resolved", "fixed")


# ── Arrivals ────────────────────────────────────────────────────────────────


@router.get("/arrivals")
def arrivals(user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_portal.arrivals(db, _tenant(db, user), _money(db, user))


def _stay(db: Session, user: User, stay_id: str) -> Stay:
    stay = db.query(Stay).filter_by(id=stay_id, tenant_id=user.tenant_id).first()
    if stay is None:
        raise HTTPException(status_code=404, detail="Booking not found")
    if not guest_app_config.for_tenant(db, user.tenant_id).enabled:
        raise HTTPException(status_code=409, detail="Switch the guest app on first (Operations, Guest app).")
    return stay


def _sent(db: Session, stay: Stay, out: dict) -> dict:
    link = guest_login.link_for(db, stay)
    db.commit()
    if out["status"] not in ("queued", "duplicate"):
        raise HTTPException(status_code=409, detail={"message": f"Not sent: {out['reason']}.", "link": link})
    return {"status": out["status"], "link": link}


@router.post("/arrivals/{stay_id}/remind")
def remind(stay_id: str, user: User = Depends(_write), db: Session = Depends(get_db)):
    stay = _stay(db, user, stay_id)
    day = tenant_today(db, user.tenant_id)
    return _sent(db, stay, guest_app_messages.remind(db, stay, f"remind:{day:%Y%m%d}", user.id))


@router.post("/arrivals/{stay_id}/link")
def send_link(stay_id: str, send: bool = True, user: User = Depends(_write), db: Session = Depends(get_db)):
    """``send=false``: only the link, to copy."""
    stay = _stay(db, user, stay_id)
    if not send:
        link = guest_login.link_for(db, stay)
        db.commit()
        return {"status": "copied", "link": link}
    day = tenant_today(db, user.tenant_id)
    return _sent(db, stay, guest_app_messages.send_link(db, stay, user.id, f"link:{day:%Y%m%d}"))


# ── Extras ──────────────────────────────────────────────────────────────────


@router.get("/extras")
def extras(
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    start = start or tenant_today(db, user.tenant_id)
    end = end or start
    if not 0 <= (end - start).days <= 31:
        raise HTTPException(status_code=422, detail="Choose up to a month.")
    return ops_portal.extras(db, user.tenant_id, start, end, _money(db, user))


def _order(db: Session, user: User, order_id: str) -> GuestAddonOrder:
    o = db.query(GuestAddonOrder).filter_by(tenant_id=user.tenant_id, id=order_id).first()
    if o is None:
        raise HTTPException(status_code=404, detail="We could not find this extra.")
    return o


@router.post("/extras/{order_id}/give")
def give_extra(order_id: str, body: AssignIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    o = _order(db, user, order_id)
    item = db.query(OpsItem).filter_by(tenant_id=user.tenant_id, source_ref=f"gao-paid:{o.id}").first()
    if item is None or o.status != "paid" or o.refund_status:
        raise HTTPException(status_code=409, detail="This extra is not going out any more.")
    staff = staff_service.get_staff(db, user.tenant_id, body.staff_id)
    sends = ops_requests.give_to(db, item, staff, user.id)
    _audit(db, user, "ops.item.assigned", "ops_item", item.id, {"staff_id": staff.id})
    db.commit()
    queue_delivery(user.tenant_id, sends)
    return {"ok": True}


@router.post("/extras/{order_id}/progress")
def progress(order_id: str, body: ProgressIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    o = _order(db, user, order_id)
    staff_app.set_progress(db, o, body.progress, user_id=user.id)
    _audit(db, user, "guest_addons.progress", "booking", o.stay_id, {"order_id": o.id, "progress": body.progress})
    db.commit()
    return staff_app.order_card(db, o)


@router.post("/extras/{order_id}/move")
def move(order_id: str, body: MoveOrderIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    """The team cannot deliver it: another evening of the stay, or a refund a person makes in Razorpay."""
    if body.action != "another_day" and not has_capability(db, user, "ops.manage"):
        raise HTTPException(status_code=403, detail="Only an owner or manager can give money back.")
    return guest_addons.move_order(db, _order(db, user, order_id), body.action, user.id, body.wanted_on, body.note)


# ── Who gets alerted ────────────────────────────────────────────────────────


@router.get("/alert-rules")
def rules(user: User = Depends(_read), db: Session = Depends(get_db)):
    return {
        "rules": ops_portal.alert_rules(db, _tenant(db, user)),
        "icons": list(ICONS),
        "reach": ops_portal.reach(db, user.tenant_id),
    }


@router.put("/alert-rules/{key}")
def save_rule(key: str, body: AlertRuleIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    for s in body.steps:
        if s.staff_id:
            staff_service.get_staff(db, user.tenant_id, s.staff_id)
    tenant = _tenant(db, user)
    ops_portal.save_rule(db, tenant, key, body, user.id)
    _audit(db, user, "ops.alert_rule.saved", "tenant", tenant.id, {"request_type": key, "steps": len(body.steps)})
    db.commit()
    return rules(user, db)


@router.delete("/alert-rules/{key}")
def reset_rule(key: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    """Back to the usual order for this duty (the type itself stays)."""
    ops_portal.drop_chain(db, user.tenant_id, key)
    _audit(db, user, "ops.alert_rule.reset", "tenant", user.tenant_id, {"request_type": key})
    db.commit()
    return rules(user, db)


@router.post("/alert-rules/{key}/test", status_code=201)
def test_rule(key: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    """A real alert with the word Test in it: it goes to the first person and moves on like any other until someone takes it."""
    kind = guest_app_config.request_type(guest_app_config.get(_tenant(db, user)), key)
    if kind is None:
        raise HTTPException(status_code=404, detail="We could not find this type of request.")
    item, sends = esc.create_item(
        db,
        user.tenant_id,
        title=f"Test: {kind.label}",
        summary="This is only a test. Please accept it.",
        kind="manual",
        severity="normal" if key == EMERGENCY else kind.severity,
        duty=kind.duty,
        source="test",
        request_type=kind.key,
        ring_now=True,
    )
    _audit(db, user, "ops.alert_rule.tested", "ops_item", item.id, {"request_type": key})
    db.commit()
    queue_delivery(user.tenant_id, sends)
    return {"id": item.id, "ringing": ops_requests.ringing(db, item)}


# ── Results ─────────────────────────────────────────────────────────────────


@router.get("/results")
def results(days: int = Query(default=7, ge=1, le=90), user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_portal.results(db, _tenant(db, user), days)


@router.get("/reviews")
def reviews(user: User = Depends(_read), db: Session = Depends(get_db)):
    return ops_portal.reviews(db, user.tenant_id)


# ── The guest app's settings ────────────────────────────────────────────────


def _settings(db: Session, tenant: Tenant) -> dict:
    cfg = guest_app_config.get(tenant)
    return {
        "settings": cfg.model_dump(),
        "look": guest_app.look(tenant, cfg),
        "cover": guest_app.cover(cfg, None),
        "sign_in_url": guest_login.sign_in_url(tenant),
        "choices": {"themes": list(THEMES), "fonts": list(FONTS), "icons": list(ICONS)},
        "properties": [
            {"id": p.id, "name": p.name}
            for p in db.query(Property)
            .filter(Property.tenant_id == tenant.id, Property.is_active.is_(True))
            .order_by(Property.name)
        ],
    }


@router.get("/guest-app")
def settings_view(user: User = Depends(_read), db: Session = Depends(get_db)):
    return _settings(db, _tenant(db, user))


@router.put("/guest-app")
def settings_save(body: GuestAppConfig, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant = _tenant(db, user)
    now = guest_app_config.get(tenant)
    # Pictures come from the upload below, never from the browser: a typed key could point at another file.
    body = body.model_copy(update={"logo_key": now.logo_key, "cover_key": now.cover_key})
    known = {i for (i,) in db.query(Property.id).filter_by(tenant_id=tenant.id)} | {"default"}
    if set(body.guides) - known:
        raise HTTPException(status_code=422, detail="A guide points at a property that is not in this workspace.")
    guest_app_config.update(db, tenant, user.id, body)
    db.commit()
    return _settings(db, tenant)


def _image_sync(user: User, folder: str, file: UploadFile) -> str:
    key = _file_sync(user, folder, file)
    if key is None or key.endswith(".pdf"):
        raise HTTPException(status_code=422, detail="Choose a JPG, PNG or WebP picture.")
    return key


@router.post("/guest-app/photo")
def settings_photo(
    what: str = Query(pattern="^(logo|cover)$"),
    file: UploadFile = File(...),
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    tenant = _tenant(db, user)
    key = _image_sync(user, "guest-app", file)
    cfg = guest_app_config.get(tenant)
    old = getattr(cfg, f"{what}_key")
    guest_app_config.update(db, tenant, user.id, cfg.model_copy(update={f"{what}_key": key}))
    db.commit()
    if old:
        media_storage.delete_tenant_objects(tenant.id, [old])
    return _settings(db, tenant)


class ExtraIn(BaseModel):
    """One extra as guests see it. Prices stay the business's own published ones."""

    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=120)
    price: float = Field(ge=0, le=10_000_000)
    category: str = Field(default="experience", pattern="^(experience|meal|transfer|stay|other)$")
    price_type: str = Field(default="per_stay", pattern="^(per_stay|per_night|per_person|per_unit)$")
    description: str = Field(default="", max_length=1000)
    is_active: bool = True
    needs_approval: bool = False
    stay_change: str = Field(default="", pattern="^(|early_check_in|late_check_out|extra_night)$")
    details: AddonDetails = Field(default_factory=AddonDetails)
    property_ids: list[str] = Field(
        default_factory=list, max_length=60
    )  # new extra: where it is sold; empty = everywhere


def _extra_out(a: PropertyAddOn, names: dict[str, str]) -> dict:
    more = guest_addons.details_of(a)
    return {
        "id": a.id,
        "property_id": a.property_id,
        "property": names.get(a.property_id),
        "name": a.name,
        "description": a.description or "",
        "category": a.category,
        "price": float(a.price or 0),
        "price_type": a.price_type,
        "is_active": bool(a.is_active),
        "needs_approval": bool(a.needs_approval),
        "stay_change": a.stay_change or "",
        "details": more.model_dump(),
        "photo": media_storage.get_presigned_media_url(more.photo_key) if more.photo_key else None,
    }


@router.get("/guest-app/extras")
def extras_list(user: User = Depends(_read), db: Session = Depends(get_db)):
    names = dict(db.query(Property.id, Property.name).filter_by(tenant_id=user.tenant_id).all())
    rows = (
        db.query(PropertyAddOn)
        .filter_by(tenant_id=user.tenant_id)
        .order_by(PropertyAddOn.sort_order, PropertyAddOn.name)
    )
    return [_extra_out(a, names) for a in rows]


def _apply(a: PropertyAddOn, body: ExtraIn) -> None:
    for k in ("name", "price", "category", "price_type", "description", "is_active", "needs_approval"):
        setattr(a, k, getattr(body, k))
    a.stay_change = body.stay_change or None
    keep = guest_addons.details_of(a).photo_key  # the photo only changes through its upload
    a.details = {**body.details.model_dump(), "photo_key": keep}


@router.post("/guest-app/extras", status_code=201)
def extra_add(body: ExtraIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    q = db.query(Property.id).filter(Property.tenant_id == user.tenant_id, Property.is_active.is_(True))
    if body.property_ids:
        q = q.filter(Property.id.in_(body.property_ids))
    ids = [i for (i,) in q]
    if not ids or (body.property_ids and len(ids) != len(set(body.property_ids))):
        raise HTTPException(status_code=422, detail="Choose where this extra is sold.")
    made = []
    for pid in ids:
        a = PropertyAddOn(tenant_id=user.tenant_id, property_id=pid, currency="INR")
        _apply(a, body)
        db.add(a)
        made.append(a)
    db.flush()
    _audit(
        db,
        user,
        "guest_app.extra_added",
        "tenant",
        user.tenant_id,
        {"name": body.name, "price": body.price, "units": len(made)},
    )
    db.commit()
    return extras_list(user, db)


def _extra(db: Session, user: User, addon_id: str) -> PropertyAddOn:
    a = db.query(PropertyAddOn).filter_by(id=addon_id, tenant_id=user.tenant_id).first()
    if a is None:
        raise HTTPException(status_code=404, detail="We could not find this extra.")
    return a


@router.put("/guest-app/extras/{addon_id}")
def extra_save(addon_id: str, body: ExtraIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    a = _extra(db, user, addon_id)
    before = float(a.price or 0)
    _apply(a, body)
    _audit(db, user, "guest_app.extra_changed", "property_addon", a.id, {"name": a.name, "price": [before, body.price]})
    db.commit()
    return extras_list(user, db)


@router.post("/guest-app/extras/{addon_id}/photo")
def extra_photo(
    addon_id: str, file: UploadFile = File(...), user: User = Depends(_manage), db: Session = Depends(get_db)
):
    a = _extra(db, user, addon_id)
    key = _image_sync(user, "guest-app", file)
    # The old file stays: orders already placed show the photo the guest saw.
    a.details = {**guest_addons.details_of(a).model_dump(), "photo_key": key}
    _audit(db, user, "guest_app.extra_photo", "property_addon", a.id)
    db.commit()
    return extras_list(user, db)


# ── Staff phones ────────────────────────────────────────────────────────────


@router.post("/staff/{staff_id}/phone-page")
def phone_page(staff_id: str, reset: bool = False, user: User = Depends(_manage), db: Session = Depends(get_db)):
    staff = staff_service.get_staff(db, user.tenant_id, staff_id)
    url = staff_app.url_for(db, staff, reset=reset)
    _audit(
        db, user, "ops.staff.phone_page_reset" if reset else "ops.staff.phone_page_opened", "staff_profile", staff.id
    )
    db.commit()
    return {"url": url}
