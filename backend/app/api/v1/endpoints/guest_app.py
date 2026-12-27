"""The guest app and the staff phone page: no HAIP login, only a private link (services/guest_app.py, staff_app.py).

Rate limited per link by the middleware; a bad link says nothing more. Every guest call opens the link again, so a request, a
photo or an order can only ever be read by the booking it belongs to.

  /public/app/site/{slug}[/code|/verify]     sign in with a phone number and a WhatsApp code
  /public/app/{token}[/checkin|/extras|/route|/guide|/requests|/invoice ...]
  /public/team/site/{slug}[/code|/verify]    the same for staff with no HAIP login
  /public/team/{token}[/jobs/{id} ...]
"""

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db, set_tenant_context
from app.models.guest_addons import GuestAddonOrder
from app.models.ops import OpsItem
from app.models.tenant import Tenant
from app.schemas.guest_app import (
    AnswerIn,
    AppOrderIn,
    CodeIn,
    ExtendIn,
    FinishIn,
    LineIn,
    OnWayIn,
    PersonIn,
    ProgressIn,
    PushIn,
    RatingIn,
    RequestIn,
    SignIn,
    VerifyIn,
)
from app.services import ops_escalation_service as esc
from app.services import (
    guest_addons,
    guest_agreement_pdf,
    guest_app,
    guest_app_config,
    guest_checkin,
    guest_id_reader,
    guest_login,
    media_storage,
    ops_requests,
    ops_work,
    staff_app,
)
from app.services.ops_fleet_service import MAX_PAPER_FILE
from app.workers.tasks.guest_app import queue
from app.workers.tasks.ops_escalation import queue_delivery

router = APIRouter(prefix="/public/app", tags=["guest-app"])
team_router = APIRouter(prefix="/public/team", tags=["staff-app"])


def _site(db: Session, slug: str) -> Tenant:
    tenant = guest_login.tenant_by_slug(db, slug)
    set_tenant_context(db, tenant.id)
    return tenant


def _open(token: str, db: Session, key: str | None):
    return guest_app.open_link(db, token, key)


def _photo_sync(tenant_id: str, folder: str, file: UploadFile | None) -> str | None:
    if file is None or not file.filename:
        return None
    raw = file.file.read(MAX_PAPER_FILE + 1)
    return ops_requests.store_photo(tenant_id, folder, raw, file.content_type or "")


# ── Signing in ──────────────────────────────────────────────────────────────


@router.get("/site/{slug}")
def site(slug: str, db: Session = Depends(get_db)):
    tenant = _site(db, slug)
    cfg = guest_app_config.get(tenant)
    return {**guest_app.look(tenant, cfg), "enabled": cfg.enabled, "cover": guest_app.cover(cfg, None)}


@router.post("/site/{slug}/code")
def code(slug: str, body: CodeIn, db: Session = Depends(get_db)):
    return guest_login.start(_site(db, slug), "guest", body.phone)


@router.post("/site/{slug}/verify")
def verify(slug: str, body: VerifyIn, db: Session = Depends(get_db)):
    tenant = _site(db, slug)
    guest = guest_login.verify(db, tenant, "guest", body.phone, body.code)
    return {"first_name": ops_requests.first(guest.name), "trips": guest_login.trips(db, tenant, guest)}


# ── The app ─────────────────────────────────────────────────────────────────


@router.get("/{token}")
def home(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    link, stay, tenant, cfg = _open(token, db, x_guest_key)
    out = guest_app.home(db, link, stay, tenant, cfg)
    db.commit()
    return out


@router.get("/{token}/look")
def look(token: str, db: Session = Depends(get_db)):
    """Name and colours only, for the tab title, the home-screen icon and link previews. Never marks the link as opened."""
    _, _, tenant, cfg = guest_app.open_link(db, token, None)
    return {k: v for k, v in guest_app.look(tenant, cfg).items() if k in ("name", "theme", "is_trip", "booking")}


@router.get("/{token}/checkin")
def checkin(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    link, stay, _, cfg = _open(token, db, x_guest_key)
    out = guest_app.checkin(db, link, stay, cfg)
    db.commit()
    return out


@router.put("/{token}/people/{n}")
def person(
    token: str, n: int, body: PersonIn, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)
):
    link, stay, _, cfg = _open(token, db, x_guest_key)
    guest_checkin.save_person(db, stay, n, body.entry)
    db.commit()
    return guest_app.checkin(db, link, stay, cfg)


@router.post("/{token}/scan", status_code=202)
def scan(
    token: str,
    file: UploadFile = File(...),
    x_guest_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    _, stay, _, cfg = _open(token, db, x_guest_key)
    if not cfg.scan_ids:
        raise HTTPException(status_code=409, detail="Please type the details.")
    raw = file.file.read(MAX_PAPER_FILE + 1)
    return {"job": guest_id_reader.start(stay, raw, file.content_type or "")}


@router.get("/{token}/scan/{job}")
def scan_result(token: str, job: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, _ = _open(token, db, x_guest_key)
    return guest_id_reader.result(stay, job)


@router.post("/{token}/details")
def details(token: str, body: FinishIn, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    link, stay, _, cfg = _open(token, db, x_guest_key)
    _, unused = guest_checkin.finish(db, stay, body)
    db.commit()
    if unused:
        media_storage.delete_tenant_objects(stay.tenant_id, unused)
    return guest_app.checkin(db, link, stay, cfg)


@router.post("/{token}/sign")
def sign(token: str, body: SignIn, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    link, stay, _, cfg = _open(token, db, x_guest_key)
    guest_checkin.sign(db, link, stay, cfg, body)
    db.commit()
    return guest_app.checkin(db, link, stay, cfg)


@router.get("/{token}/agreement.pdf")
def agreement(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    link, stay, _, _ = _open(token, db, x_guest_key)
    pdf = guest_agreement_pdf.render(db.get(Tenant, stay.tenant_id), link)
    return Response(pdf, media_type="application/pdf", headers={"Cache-Control": "private, no-store"})


@router.post("/{token}/pay")
def pay(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, _ = _open(token, db, x_guest_key)
    return {"url": guest_app.pay_balance(db, stay)}


@router.get("/{token}/extras")
def extras(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, _ = _open(token, db, x_guest_key)
    return guest_app.extras(db, stay)


@router.post("/{token}/orders", status_code=201)
def order(token: str, body: AppOrderIn, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, _ = _open(token, db, x_guest_key)
    return guest_addons.place_order(db, stay, [p.model_dump() for p in body.items])


@router.get("/{token}/orders/{order_id}")
def one_order(token: str, order_id: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, _ = _open(token, db, x_guest_key)
    o = db.query(GuestAddonOrder).filter_by(id=order_id, tenant_id=stay.tenant_id, stay_id=stay.id).first()
    if o is None:
        raise HTTPException(status_code=404, detail="We could not find this order.")
    return guest_app.order_view(db, o)


@router.get("/{token}/route")
def route(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, tenant, cfg = _open(token, db, x_guest_key)
    return guest_app.route(db, stay, tenant, cfg)


@router.get("/{token}/guide")
def guide(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, cfg = _open(token, db, x_guest_key)
    return guest_app.guide(db, stay, cfg)


@router.get("/{token}/invoice")
def invoice(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, _ = _open(token, db, x_guest_key)
    return {"url": guest_app.invoice_url(db, stay)}


@router.get("/{token}/requests")
def requests(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, stay, _, cfg = _open(token, db, x_guest_key)
    return guest_app.all_requests(db, stay, cfg)


@router.post("/{token}/requests", status_code=201)
def ask(
    token: str,
    type: str = Form(...),  # noqa: A002 -- the field's name on the form
    client_id: str = Form(...),
    text: str = Form(default=""),
    lat: float | None = Form(default=None),
    lng: float | None = Form(default=None),
    file: UploadFile | None = File(default=None),
    x_guest_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    _, stay, _, cfg = _open(token, db, x_guest_key)
    try:
        body = RequestIn(type=type, client_id=client_id, text=text, lat=lat, lng=lng)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc
    key = _photo_sync(stay.tenant_id, stay.id, file)
    item, sends = ops_requests.open_request(db, stay, body, key)
    db.commit()
    queue_delivery(stay.tenant_id, sends)
    return guest_app.request_detail(db, stay, item, cfg)


@router.get("/{token}/requests/{item_id}")
def one_request(
    token: str, item_id: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)
):
    _, stay, _, cfg = _open(token, db, x_guest_key)
    return guest_app.request_detail(db, stay, guest_app.request_of(db, stay, item_id), cfg)


@router.post("/{token}/requests/{item_id}/messages", status_code=201)
def write(
    token: str,
    item_id: str,
    text: str = Form(default="", max_length=1000),
    file: UploadFile | None = File(default=None),
    x_guest_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    _, stay, _, cfg = _open(token, db, x_guest_key)
    item = guest_app.request_of(db, stay, item_id)
    key = _photo_sync(stay.tenant_id, stay.id, file)
    if not text.strip() and not key:
        raise HTTPException(status_code=422, detail="Write a message or add a photo.")
    target, sends = ops_requests.guest_wrote(db, item, text, key)
    db.commit()
    if sends:  # a safety word: the alerts go out now
        queue_delivery(stay.tenant_id, sends)
    else:
        queue("tell", stay.tenant_id, item.id, "guest_wrote")
    return guest_app.request_detail(db, stay, target, cfg)


@router.post("/{token}/requests/{item_id}/answer")
def answer(
    token: str,
    item_id: str,
    body: AnswerIn,
    x_guest_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    """ "Is it fixed?" Yes closes it; No opens it again and alerts the next person too."""
    _, stay, _, cfg = _open(token, db, x_guest_key)
    item = guest_app.request_of(db, stay, item_id)
    sends = ops_requests.guest_answer(db, item, body.fixed, body.text)
    db.commit()
    queue_delivery(stay.tenant_id, sends)
    return guest_app.request_detail(db, stay, item, cfg)


@router.post("/{token}/rating")
def rating(token: str, body: RatingIn, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    link, stay, tenant, cfg = _open(token, db, x_guest_key)
    sends = guest_app.rate(db, link, stay, body)
    db.commit()
    queue_delivery(stay.tenant_id, sends)
    return guest_app.home(db, link, stay, tenant, cfg)


class AskIn(BaseModel):
    question: str = Field(..., min_length=2, max_length=400)


class ConsentedReviewIn(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    comment: str = Field(default="", max_length=1000)
    consent_to_publish: bool = False


@router.post("/{token}/ask")
def ask_property_kb(token: str, body: AskIn, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    """Instant KB-grounded Q&A strictly from approved, active, non-stale KnowledgeEntry rows."""
    from app.services import guest_loyalty_service as loyalty

    _, stay, _, _ = _open(token, db, x_guest_key)
    return loyalty.answer_from_kb(db, stay, body.question)


@router.get("/{token}/loyalty")
def get_loyalty(token: str, x_guest_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    """Return the guest's unique personal referral code, share link, discount %, and earned credits."""
    from app.services import guest_loyalty_service as loyalty

    _, stay, tenant, _ = _open(token, db, x_guest_key)
    out = loyalty.loyalty_summary(db, stay, tenant)
    db.commit()
    return out


@router.post("/{token}/review")
def submit_review(
    token: str,
    body: ConsentedReviewIn,
    x_guest_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    """Save a verified post-stay review into MarketingGuestReview (consent-gated for public display)."""
    from app.services import guest_loyalty_service as loyalty

    _, stay, _, _ = _open(token, db, x_guest_key)
    out = loyalty.submit_consented_review(
        db,
        stay,
        rating=body.rating,
        comment=body.comment,
        consent_to_publish=body.consent_to_publish,
    )
    db.commit()
    return out


# ── Staff phones ────────────────────────────────────────────────────────────


@team_router.get("/site/{slug}")
def team_site(slug: str, db: Session = Depends(get_db)):
    tenant = _site(db, slug)
    return {
        "name": tenant.brand_name or tenant.name,
        "slug": tenant.slug,
        "logo": guest_app.logo(tenant, guest_app_config.get(tenant)),
    }


@team_router.post("/site/{slug}/code")
def team_code(slug: str, body: CodeIn, db: Session = Depends(get_db)):
    return guest_login.start(_site(db, slug), "staff", body.phone)


@team_router.post("/site/{slug}/verify")
def team_verify(slug: str, body: VerifyIn, db: Session = Depends(get_db)):
    tenant = _site(db, slug)
    staff = guest_login.verify(db, tenant, "staff", body.phone, body.code)
    url = staff_app.url_for(db, staff)
    db.commit()
    return {"token": url.rsplit("/", 1)[-1], "first_name": ops_requests.first(staff.name)}


@team_router.get("/{token}")
def team_jobs(token: str, db: Session = Depends(get_db)):
    staff, tenant = staff_app.by_token(db, token)
    return {**staff_app.jobs(db, staff, tenant), "push_key": settings.VAPID_PUBLIC_KEY or None}


@team_router.get("/{token}/jobs/{item_id}")
def team_job(token: str, item_id: str, db: Session = Depends(get_db)):
    staff, _ = staff_app.by_token(db, token)
    return staff_app.job_view(db, staff, staff_app.item_for(db, staff, item_id), detail=True)


def _done(db: Session, staff, item: OpsItem, event: str | None = None) -> dict:
    db.commit()
    if event:
        queue("tell", staff.tenant_id, item.id, event)
    return staff_app.job_view(db, staff, item, detail=True)


@team_router.post("/{token}/jobs/{item_id}/accept")
def team_accept(token: str, item_id: str, db: Session = Depends(get_db)):
    staff, _ = staff_app.by_token(db, token)
    item = staff_app.item_for(db, staff, item_id)
    ops_requests.accept(db, item, staff_id=staff.id)
    return _done(db, staff, item, "accepted")


@team_router.post("/{token}/jobs/{item_id}/cant")
def team_cant(token: str, item_id: str, db: Session = Depends(get_db)):
    staff, tenant = staff_app.by_token(db, token)
    sends = staff_app.cant(db, staff, staff_app.item_for(db, staff, item_id))
    db.commit()
    queue_delivery(tenant.id, sends)
    return staff_app.jobs(db, staff, tenant)


@team_router.post("/{token}/jobs/{item_id}/on-way")
def team_on_way(token: str, item_id: str, body: OnWayIn, db: Session = Depends(get_db)):
    staff, _ = staff_app.by_token(db, token)
    item = staff_app.item_for(db, staff, item_id)
    ops_requests.on_way(db, item, body.minutes, staff_id=staff.id)
    return _done(db, staff, item, "on_way")


@team_router.post("/{token}/jobs/{item_id}/extend")
def team_extend(token: str, item_id: str, body: ExtendIn, db: Session = Depends(get_db)):
    """A new time for their own job: +15, +30 or +60 minutes."""
    staff, _ = staff_app.by_token(db, token)
    item = staff_app.item_for(db, staff, item_id)
    if item.acknowledged_by_staff_id != staff.id:
        raise HTTPException(status_code=409, detail="Accept this job first.")
    try:
        esc.extend_promise(db, item, body.minutes, staff_id=staff.id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return _done(db, staff, item, "new_time")


@team_router.post("/{token}/jobs/{item_id}/messages", status_code=201)
def team_write(
    token: str,
    item_id: str,
    text: str = Form(default="", max_length=1000),
    file: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
):
    staff, _ = staff_app.by_token(db, token)
    item = staff_app.item_for(db, staff, item_id)
    key = _photo_sync(staff.tenant_id, item.stay_id or item.id, file)
    ops_requests.team_wrote(db, item, staff.name, text, key)
    return _done(db, staff, item, "team_wrote")


@team_router.post("/{token}/jobs/{item_id}/fixed")
def team_fixed(
    token: str,
    item_id: str,
    cause: str = Form(default="", max_length=80),
    note: str = Form(default="", max_length=500),
    file: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
):
    staff, _ = staff_app.by_token(db, token)
    item = staff_app.item_for(db, staff, item_id)
    key = _photo_sync(staff.tenant_id, item.stay_id or item.id, file)
    ops_requests.fixed(db, item, cause=cause, note=note, photo_key=key, author=staff.name, staff_id=staff.id, private=True)
    return _done(db, staff, item, "fixed")


@team_router.post("/{token}/jobs/{item_id}/progress")
def team_progress(token: str, item_id: str, body: ProgressIn, db: Session = Depends(get_db)):
    """A paid extra: preparing, on the way, delivered."""
    staff, item, o = _their_order(db, token, item_id)
    staff_app.set_progress(db, o, body.progress, staff_id=staff.id)
    return _done(db, staff, item)


@team_router.put("/{token}/jobs/{item_id}/ticks/{tick_id}")
def team_tick(token: str, item_id: str, tick_id: str, done: bool, db: Session = Depends(get_db)):
    staff, item, o = _their_order(db, token, item_id)
    staff_app.tick(db, o, tick_id, done)
    return _done(db, staff, item)


def _their_order(db: Session, token: str, item_id: str):
    staff, _ = staff_app.by_token(db, token)
    item = staff_app.item_for(db, staff, item_id)
    o = staff_app.order_of(db, item)
    if o is None:
        raise HTTPException(status_code=409, detail="This job is not an extra.")
    return staff, item, o


def _their_list(db: Session, token: str, job_id: str):
    staff, tenant = staff_app.by_token(db, token)
    job = ops_work.get(db, staff.tenant_id, job_id)
    if job.staff_id != staff.id:
        raise HTTPException(status_code=404, detail="This list is not yours any more.")
    return staff, tenant, job


@team_router.put("/{token}/lists/{job_id}/items/{key}")
def team_list_tick(token: str, job_id: str, key: str, body: LineIn, db: Session = Depends(get_db)):
    """One line of a list given to this person: done, a problem, or not yet."""
    staff, tenant, job = _their_list(db, token, job_id)
    ops_work.tick(db, job, key, body.status, body.note, staff_id=staff.id)
    sends = ops_work.tell_office(db, job, key, body.note, staff) if body.status == "red" else []
    db.commit()
    if sends:
        queue_delivery(tenant.id, sends)
    return staff_app.jobs(db, staff, tenant)


@team_router.post("/{token}/lists/{job_id}/done")
def team_list_done(token: str, job_id: str, db: Session = Depends(get_db)):
    staff, tenant, job = _their_list(db, token, job_id)
    ops_work.finish(db, job, staff_id=staff.id)
    db.commit()
    return staff_app.jobs(db, staff, tenant)


@team_router.post("/{token}/push", status_code=204)
def team_push(token: str, body: PushIn, db: Session = Depends(get_db)):
    staff, _ = staff_app.by_token(db, token)
    staff_app.subscribe(db, staff, body.endpoint, body.p256dh, body.auth)
    db.commit()
