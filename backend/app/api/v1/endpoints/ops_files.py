"""Ops files API (migration 179): one file per booking, caravan pack first. Capabilities from 178.

Villa pack (stays): /people, /check-in, /check-out, /meals..., /deposit, /cleaning/{job}/done live in ops_stays.py; the
shared steps below (checklist, settle, close, money, report) answer by the file's pack (_flow).

Files       GET /ops/files?state= · GET /ops/files/today · GET /ops/files/metrics?days= (owner/manager) · GET /ops/files/{id}/report.pdf · POST /ops/files/sync · GET /ops/files/by-stay/{stay_id} · GET /ops/files/{id}
Steps       POST /ops/files/{id}/accept | /crew | /dispatch | /return | /settle | /close
Checklist   PUT /ops/files/{id}/checklist/{key}
Money       POST /ops/files/{id}/expenses · POST /ops/files/{id}/extras · POST /ops/files/{id}/extras/{extra_id}/approve|remove
Guest form  POST /ops/files/{id}/guest-form/link · POST /ops/files/{id}/guest-form/send (WhatsApp, 24 h window only)
Form C      GET /ops/files/{id}/guest-form/guests/{n}/form-c (masked) · POST .../form-c/reveal (guests.pii.reveal, audited
            guest.passport.reveal) · POST .../form-c/submitted (ops.manage; closes the Form C ops item)

ops.write: checklist, accept, crew, return odometer, expenses, asking for an extra. ops.manage: dispatch (always a person's
tap), approving or removing an extra, settle, close, sync, ticking Form C submitted. Guest contact details are never
returned here; passport / visa numbers only through the audited reveal.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.ops import OpsItem, StaffProfile
from app.models.ops_files import OpsExpense, OpsExtra, OpsFile, OpsFileEvent
from app.models.ops_fleet import OpsAutoMessage
from app.models.property import Property, Stay
from app.models.user import User
from app.schemas.guest_app import StayChangeOfferIn
from app.schemas.ops_fleet import FormCSubmittedIn
from app.schemas.ops_files import (
    AcceptIn,
    CrewIn,
    ExpenseIn,
    ExtraIn,
    ItemSetIn,
    OdometerIn,
    SettleIn,
)
from app.services import (
    booking_agenda_service,
    guest_addons,
    guest_compensation_service,
    ops_fleet_service,
    ops_form_c,
    ops_guest_form,
    ops_metrics,
    ops_return_check,
    ops_stay_report,
    ops_today_service,
    ops_trip_report,
)
from app.services import ops_money as money
from app.services import ops_switch
from app.services import ops_pack_catalog as packs
from app.services import ops_stay_service as stays
from app.services import ops_trip_service as trips
from app.services.authz_service import has_capability, require_capability

router = APIRouter(prefix="/ops/files", tags=["operations"])

_read = require_capability("ops.read", "ops.manage")
_write = require_capability("ops.write", "ops.manage")
_manage = require_capability("ops.manage")


def _stay_summary(db: Session, stay: Stay) -> dict:
    prop = db.query(Property.name).filter(Property.id == stay.property_id, Property.tenant_id == stay.tenant_id).first()
    return {
        "id": stay.id,
        "status": stay.status,
        "check_in": stay.check_in.isoformat(),
        "check_out": stay.check_out.isoformat(),
        "check_in_time": stay.check_in_time,
        "check_out_time": stay.check_out_time,
        "adults": stay.adults,
        "children": stay.children,
        "guest_name": (stay.guest.name if stay.guest is not None else None) or "Guest",
        "property_id": stay.property_id,
        "property_name": prop[0] if prop else None,
        "concierge_notes": stay.concierge_notes,
    }


def _flow(f: OpsFile):
    """The pack's state machine: stays (villa, rental, homestay, room packs) or caravan trips (same function names)."""
    return stays if packs.is_stay(f.pack) else trips


def _items_out(items) -> list[dict]:
    return [
        {
            "key": i.key,
            "label": i.label,
            "critical": i.critical,
            "source": i.source,
            "photo_required": i.photo_required,
            "status": i.status,
            "note": i.note,
            "has_photo": bool(i.photo_key),
            "ai_verdict": i.ai_verdict,
            "set_at": i.set_at.isoformat() if i.set_at else None,
        }
        for i in items
    ]


def _villa_extra(db: Session, f: OpsFile) -> dict:
    jobs = stays._cleaning(db, f)
    return {
        "people": stays.names(db, f),
        "inspection": _items_out(trips.readiness_items(db, f, "inspection")),
        "cleaning": [
            {"id": j.id, "due_at": j.due_at.isoformat() if j.due_at else None, "status": j.status} for j in jobs
        ],
        "service_requests": [
            {"id": r.id, "title": r.title, "status": r.status, "due_date": r.due_date.isoformat() if r.due_date else None}
            for r in stays.service_requests(db, f)
        ],
    }


def _card(db: Session, f: OpsFile) -> dict:
    st = _flow(f).stage(db, f)
    return {
        "id": f.id,
        "pack": f.pack,
        "flow": packs.flow_of(f.pack),
        "machine": packs.machine(f.pack),
        "unit_word": packs.get(f.pack)["unit_word"],
        "state": f.state,
        "step": st["step"],
        "step_name": st["step_name"],
        "next": st["next"],
        "stay": _stay_summary(db, money.stay_of(db, f)),
    }


def _full(db: Session, f: OpsFile) -> dict:
    d = money.details(f)
    crew_ids = list(money.crew_ids(f))
    crew = {
        s.id: s.name
        for s in db.query(StaffProfile).filter(StaffProfile.tenant_id == f.tenant_id, StaffProfile.id.in_(crew_ids))
    }
    villa = packs.is_stay(f.pack)  # every stay pack carries the villa pack's extras (people, inspection, cleaning)
    items = trips.readiness_items(db, f)

    def q(m):
        return db.query(m).filter(m.tenant_id == f.tenant_id, m.file_id == f.id)

    return {
        **_card(db, f),
        "stage": _flow(f).stage(db, f),
        "details": d.model_dump(mode="json"),
        "crew": (
            {}
            if villa
            else {
                "driver": crew.get(d.driver_staff_id),
                "helper": crew.get(d.helper_staff_id),
            }
        ),
        "gate": trips.gate(items),
        "checklist": _items_out(items),
        **(_villa_extra(db, f) if villa else {}),
        "last_clean": ops_switch.latest_clean_status(db, f.tenant_id, money.stay_of(db, f).property_id),
        "open_critical_defects": [
            {"id": x.id, "title": x.title, "fix_expected_on": x.fix_expected_on.isoformat() if x.fix_expected_on else None}
            for x in ops_fleet_service.open_critical_defects(db, f.tenant_id, money.stay_of(db, f).property_id)
        ],
        "account": money.account(db, f),
        "expenses": [
            {
                "id": e.id,
                "category": e.category,
                "amount": e.amount,
                "vendor": e.vendor,
                "source": e.source,
                "bill_date": e.bill_date.isoformat() if e.bill_date else None,
                "has_photo": bool(e.photo_key),
                "ops_item_id": e.ops_item_id,
            }
            for e in q(OpsExpense).order_by(OpsExpense.created_at)
        ],
        "compensations": guest_compensation_service.list_for_stay(db, f.tenant_id, f.stay_id),
        "open_tickets": [
            {"id": i.id, "title": i.title}
            for i in db.query(OpsItem)
            .filter(OpsItem.tenant_id == f.tenant_id, OpsItem.stay_id == f.stay_id, OpsItem.status != "cancelled")
            .order_by(OpsItem.created_at.desc())
            .limit(50)
        ],
        "extras": [
            {
                "id": x.id,
                "kind": x.kind,
                "label": x.label,
                "amount": x.amount,
                "status": x.status,
            }
            for x in q(OpsExtra).order_by(OpsExtra.created_at)
        ],
        "timeline": [
            {"at": e.at.isoformat(), "text": e.text, "auto": e.auto}
            for e in q(OpsFileEvent).order_by(OpsFileEvent.at, OpsFileEvent.id).limit(200)
        ],
        "close_blockers": _flow(f).close_blockers(db, f) if f.state in ("returned", "settling") else [],
        "fleet_problems": ops_fleet_service.dispatch_problems(db, f) if f.state in trips.BEFORE_ROAD else [],
        "guest_form": ops_guest_form.staff_view(db, f, with_link=False),
        "return_check": ops_return_check.summary(db, f),
        "messages": [
            {"kind": m.kind, "recipient": m.recipient, "status": m.status, "via": m.via, "reason": m.reason,
             "sent_at": m.sent_at.isoformat() if m.sent_at else None}
            for m in q(OpsAutoMessage).order_by(OpsAutoMessage.created_at)
        ],
    }


def _file(db: Session, user: User, file_id: str) -> OpsFile:
    return trips.get_file(db, user.tenant_id, file_id)


@router.post("/{file_id}/stay-change-offer")
def stay_change_offer(file_id: str, body: StayChangeOfferIn, user: User = Depends(_write), db: Session = Depends(get_db)):
    """Offer the guest an early check-in, late check-out or extra night on one payment link."""
    f = _file(db, user, file_id)
    return guest_addons.offer_stay_change(db, money.stay_of(db, f), actor_user_id=user.id, **body.model_dump())


def _trip(db: Session, user: User, file_id: str) -> OpsFile:
    """A caravan-only step (route, crew, odometer)."""
    f = _file(db, user, file_id)
    if f.pack != trips.PACK:
        raise HTTPException(status_code=409, detail="This step is for caravan trips only.")
    return f


def _done(db: Session, f: OpsFile) -> dict:
    db.commit()
    db.refresh(f)
    return _full(db, f)


@router.get("")
def list_files(
    state: str | None = Query(None, max_length=200),
    user: User = Depends(_read),
    db: Session = Depends(get_db),
):
    q = db.query(OpsFile).join(Stay, Stay.id == OpsFile.stay_id).filter(OpsFile.tenant_id == user.tenant_id)
    if state:
        q = q.filter(OpsFile.state.in_([s.strip() for s in state.split(",") if s.strip()]))
    else:
        q = q.filter(OpsFile.state.notin_(("closed", "cancelled")))
    return [_card(db, f) for f in q.order_by(Stay.check_in, OpsFile.id).limit(200)]


@router.get("/today")
def today(user: User = Depends(_read), db: Session = Depends(get_db)):
    """The Ops Today screen in one read (ops_today_service): unit cards, what needs a person, today and tomorrow."""
    out = ops_today_service.build(db, user.tenant_id)
    db.commit()  # files opened for new bookings by the built-in sync
    return out


@router.get("/metrics", dependencies=[Depends(_read)])
def metrics(
    days: int = Query(30, ge=7, le=90),
    user: User = Depends(require_capability("ops.manage")),
    db: Session = Depends(get_db),
):
    """How operations are doing (ops_metrics, D-38 .. D-45): the last ``days`` IST days, overall and per unit."""
    return ops_metrics.last_days(db, user.tenant_id, days)


@router.post("/sync")
def sync(user: User = Depends(_manage), db: Session = Depends(get_db)):
    out = trips.sync_files(db, user.tenant_id, booking_agenda_service.tenant_today(db, user.tenant_id))
    db.commit()
    return out


@router.get("/by-stay/{stay_id}")
def by_stay(stay_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    stay = db.query(Stay).filter(Stay.id == stay_id, Stay.tenant_id == user.tenant_id).first()
    if stay is None:
        raise HTTPException(status_code=404, detail="Booking not found")
    f = trips.ensure_file(db, user.tenant_id, stay)
    if f is None:
        raise HTTPException(
            status_code=404,
            detail="This booking has no ops file (not live, or this business has no ops pack yet).",
        )
    return _done(db, f)


@router.get("/{file_id}")
def get_file(file_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    return _full(db, _file(db, user, file_id))


@router.get("/{file_id}/report.pdf")
def trip_report(file_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    """The Trip Account Report (Saleem shape). Money for the business, so owner/manager only; "DRAFT" until approved."""
    f = _file(db, user, file_id)
    villa = packs.is_stay(f.pack)
    pdf = ops_trip_report.render((ops_stay_report if villa else ops_trip_report).build(db, f))
    stay = money.stay_of(db, f)
    name = f"{'stay' if villa else 'trip'}-account-{stay.check_in.isoformat()}-{f.id[:8]}.pdf"
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.post("/{file_id}/accept")
def accept(
    file_id: str,
    body: AcceptIn,
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    f = trips.accept(db, _trip(db, user, file_id), body, user.id)
    return _done(db, f)


@router.post("/{file_id}/crew")
def crew(
    file_id: str,
    body: CrewIn,
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    return _done(db, trips.set_crew(db, _trip(db, user, file_id), body, user.id))


@router.put("/{file_id}/checklist/{key}")
def set_item(
    file_id: str,
    key: str,
    body: ItemSetIn,
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    f = _file(db, user, file_id)
    _flow(f).set_item(db, f, key, body.status, body.note, user_id=user.id)
    return _done(db, f)


@router.post("/{file_id}/dispatch")
def dispatch(
    file_id: str,
    body: OdometerIn,
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    return _done(db, trips.dispatch(db, _trip(db, user, file_id), body.reading_km, user.id))


@router.post("/{file_id}/return")
def returned(
    file_id: str,
    body: OdometerIn,
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    return _done(
        db,
        trips.end_trip(db, _trip(db, user, file_id), body.reading_km, actor_id=user.id),
    )


@router.post("/{file_id}/settle")
def settle(
    file_id: str,
    body: SettleIn,
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    f = _file(db, user, file_id)
    return _done(db, _flow(f).settle(db, f, body.step, user.id))


@router.post("/{file_id}/close")
def close(file_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    f = _file(db, user, file_id)
    return _done(db, _flow(f).close(db, f, user.id))


@router.post("/{file_id}/guest-form/link")
def guest_form_link(file_id: str, user: User = Depends(_write), db: Session = Depends(get_db)):
    """The private link for the guest ID form (the same link every time, made on first use)."""
    f = _file(db, user, file_id)
    form = ops_guest_form.ensure_form(db, f)
    db.commit()
    return {"url": ops_guest_form.link_for(f, form)}


@router.post("/{file_id}/guest-form/send")
def guest_form_send(file_id: str, user: User = Depends(_write), db: Session = Depends(get_db)):
    """Send the link on WhatsApp. Only inside the guest's 24-hour window: otherwise 409 with the reason (copy the link)."""
    out = ops_guest_form.send_link(db, _file(db, user, file_id), user.id)
    if out["status"] not in ("queued", "duplicate"):
        raise HTTPException(status_code=409, detail=f"Not sent: {out['reason']}. Copy the link and send it yourself.")
    return out


@router.get("/{file_id}/guest-form/guests/{n}/form-c")
def form_c_sheet(file_id: str, n: int, user: User = Depends(_read), db: Session = Depends(get_db)):
    """The Form C data of one guest from abroad, in the portal's order. Passport / visa numbers masked."""
    f = _file(db, user, file_id)
    return ops_form_c.sheet(db, f, n, can_reveal=has_capability(db, user, "guests.pii.reveal"))


@router.post("/{file_id}/guest-form/guests/{n}/form-c/reveal")
def form_c_reveal(file_id: str, n: int, user: User = Depends(_read), db: Session = Depends(get_db)):
    """The full passport / visa numbers and the photos (10-minute links). Needs guests.pii.reveal; every call audited."""
    if not has_capability(db, user, "guests.pii.reveal"):
        raise HTTPException(status_code=403, detail="Your role cannot see passport and visa numbers.")
    out = ops_form_c.reveal(db, _file(db, user, file_id), n, user.id)
    db.commit()
    return out


@router.post("/{file_id}/guest-form/guests/{n}/form-c/submitted")
def form_c_submitted(
    file_id: str,
    n: int,
    body: FormCSubmittedIn,
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    """A manager filed this guest's Form C on the government portal (HAIP never does): closes the Form C ops item."""
    out = ops_form_c.mark_submitted(db, _file(db, user, file_id), n, user.id, body.note)
    db.commit()
    return out


@router.post("/{file_id}/expenses", status_code=201)
def add_expense(
    file_id: str,
    body: ExpenseIn,
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    f = _file(db, user, file_id)
    money.add_expense(db, f, body, actor_id=user.id)
    return _done(db, f)


@router.post("/{file_id}/extras", status_code=201)
def propose_extra(
    file_id: str,
    body: ExtraIn,
    user: User = Depends(_write),
    db: Session = Depends(get_db),
):
    f = _file(db, user, file_id)
    money.propose_extra(db, f, body, user.id)
    return _done(db, f)


@router.post("/{file_id}/extras/{extra_id}/{action}")
def decide_extra(
    file_id: str,
    extra_id: str,
    action: str,
    user: User = Depends(_manage),
    db: Session = Depends(get_db),
):
    f = _file(db, user, file_id)
    if action == "approve":
        money.approve_extra(db, f, extra_id, user.id)
    elif action == "remove":
        money.remove_extra(db, f, extra_id, user.id)
    else:
        raise HTTPException(status_code=404, detail="Unknown action")
    _flow(f).refresh(db, f)
    return _done(db, f)
