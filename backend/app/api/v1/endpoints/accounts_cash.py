"""Accounts: petty cash and OTA payouts (plan Phase 4, services/petty_cash.py, services/ota_payouts.py).

GET    /accounts/petty                                floats with balance, waiting spends, top-up needed
POST   /accounts/petty                                new float (makes its cash account)
PATCH  /accounts/petty/{id}                           holder, fixed amount, close
GET    /accounts/petty/{id}/book?from=&to=            the cash book with running balance
POST   /accounts/petty/{id}/vouchers                  a top-up (in) or a spend (out, with its receipt)
POST   /accounts/petty/vouchers/{id}/approve|reject   review a spend (not your own unless owner)
GET    /accounts/petty/vouchers/{id}/receipt          the receipt (short-lived link)
POST   /accounts/petty/{id}/count                     month-end cash count
GET    /accounts/ota-payouts?month=                   payouts
GET    /accounts/ota-payouts/bookings?channel=&on=    bookings a payout line may name
POST   /accounts/ota-payouts                          typed payout
POST   /accounts/ota-payouts/read                     read an OTA payout file (multipart file + columns JSON + channel)
GET    /accounts/ota-payouts/{id}                     with its lines
POST   /accounts/ota-payouts/{id}/void
Read = revenue.read; write = money.manage; every write audited.
"""

from __future__ import annotations

import json
from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.tenant_tz import get_tenant_now
from app.models.accounts_more import OtaPayout, PettyFloat
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.accounts_more import (
    CountIn,
    DecideIn,
    FloatIn,
    FloatPatch,
    PayoutColumns,
    PayoutIn,
    VoucherIn,
)
from app.schemas.payables import VoidIn
from app.services import ota_payouts, petty_cash
from app.services.authz_service import require_capability

router = APIRouter(prefix="/accounts", tags=["accounts-cash"])
_read = require_capability("revenue.read")
_manage = require_capability("money.manage")


def _tenant(db: Session, user: User) -> tuple[Tenant, date]:
    tenant = db.query(Tenant).filter(Tenant.id == user.tenant_id).one()
    return tenant, get_tenant_now(tenant).date()


def _sync(tenant_id: str) -> None:
    try:
        from app.workers.tasks.ledger import sync_tenant

        sync_tenant.delay(tenant_id)
    except Exception:  # noqa: BLE001 - the 15-minute beat posts it anyway
        pass


# ── Petty cash ───────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/petty")
def floats(user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    rows = db.query(PettyFloat).filter(PettyFloat.tenant_id == tenant.id).order_by(PettyFloat.name).all()
    return {"floats": [petty_cash.float_out(db, f) for f in rows]}


@router.post("/petty", status_code=201)
def add_float(body: FloatIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    f = petty_cash.add_float(db, tenant, user.id, body)
    db.commit()
    return petty_cash.float_out(db, f)


@router.patch("/petty/{float_id}")
def change_float(float_id: str, body: FloatPatch, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    f = petty_cash.get_float(db, tenant.id, float_id)
    petty_cash.change_float(db, tenant, user.id, f, body)
    db.commit()
    return petty_cash.float_out(db, f)


@router.get("/petty/{float_id}/book")
def float_book(
    float_id: str, start: date | None = Query(None, alias="from"), end: date | None = Query(None, alias="to"),
    user: User = Depends(_read), db: Session = Depends(get_db),
):
    tenant, today = _tenant(db, user)
    f = petty_cash.get_float(db, tenant.id, float_id)
    return petty_cash.book(db, tenant, f, start or today.replace(day=1), end or today)


@router.post("/petty/{float_id}/vouchers", status_code=201)
def add_voucher(float_id: str, body: VoucherIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    f = petty_cash.get_float(db, tenant.id, float_id)
    before = petty_cash.float_out(db, f)
    v = petty_cash.add_voucher(db, tenant, user.id, f, body, today)
    db.commit()
    if v.status == "approved":
        _sync(tenant.id)
    after = petty_cash.float_out(db, f)
    warning = None
    if body.direction == "out" and after["after_waiting"] < 0:
        warning = f"This takes the float ₹{-after['after_waiting']:,.2f} below zero (it had ₹{before['after_waiting']:,.2f})."
    return {"voucher": petty_cash.voucher_out(v, {}), "float": after, "warning": warning}


@router.post("/petty/vouchers/{voucher_id}/approve")
def approve_voucher(voucher_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    v = petty_cash.review(db, tenant, user, petty_cash.get_voucher(db, tenant.id, voucher_id), True, None)
    db.commit()
    _sync(tenant.id)
    return petty_cash.voucher_out(v, {})


@router.post("/petty/vouchers/{voucher_id}/reject")
def reject_voucher(voucher_id: str, body: DecideIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    if not (body.reason or "").strip():
        raise HTTPException(status_code=422, detail="Say why it is turned down.")
    tenant, _ = _tenant(db, user)
    v = petty_cash.review(db, tenant, user, petty_cash.get_voucher(db, tenant.id, voucher_id), False, body.reason)
    db.commit()
    return petty_cash.voucher_out(v, {})


@router.get("/petty/vouchers/{voucher_id}/receipt")
def voucher_receipt(voucher_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    from app.services import media_storage

    v = petty_cash.get_voucher(db, user.tenant_id, voucher_id)
    if not v.receipt_key:
        raise HTTPException(status_code=404, detail="No receipt on this voucher.")
    return {"url": media_storage.get_presigned_media_url(v.receipt_key, expires_in=300)}


@router.post("/petty/{float_id}/count", status_code=201)
def count(float_id: str, body: CountIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    f = petty_cash.get_float(db, tenant.id, float_id)
    c = petty_cash.count(db, tenant, user.id, f, body, today)
    db.commit()
    _sync(tenant.id)
    return {"difference": float(c.difference), "book": float(c.book), "float": petty_cash.float_out(db, f)}


# ── OTA payouts ──────────────────────────────────────────────────────────────────────────────────────────────────────


@router.get("/ota-payouts")
def payouts(month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$"), user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    q = db.query(OtaPayout).filter(OtaPayout.tenant_id == tenant.id)
    if month:
        import calendar

        y, m = map(int, month.split("-"))
        q = q.filter(OtaPayout.payout_date.between(date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])))
    rows = q.order_by(OtaPayout.payout_date.desc()).limit(200).all()
    return {"payouts": [ota_payouts.out(db, o) for o in rows]}


@router.get("/ota-payouts/bookings")
def payout_bookings(channel: str = Query(..., min_length=1, max_length=40), on: date | None = None,
                    user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return {"bookings": ota_payouts.open_bookings(db, tenant, channel, on or today)}


@router.post("/ota-payouts", status_code=201)
def add_payout(body: PayoutIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    o = ota_payouts.add(db, tenant, user.id, body, today)
    db.commit()
    _sync(tenant.id)
    return ota_payouts.out(db, o, with_lines=True)


@router.post("/ota-payouts/read")
async def read_payout_file(
    file: UploadFile = File(...), columns: str = Form("{}"), channel: str = Form(..., max_length=40),
    on: date | None = Form(None), user: User = Depends(_manage), db: Session = Depends(get_db),
):
    raw = await file.read()
    if len(raw) > 5 * 1024 * 1024:
        raise HTTPException(status_code=422, detail="The file is larger than 5 MB.")
    try:
        cols = PayoutColumns(**json.loads(columns))
    except (ValueError, ValidationError):
        raise HTTPException(status_code=422, detail="Say which column holds what.") from None
    tenant, today = _tenant(db, user)
    return ota_payouts.read_file(db, tenant, raw, file.filename or "", cols, channel, on or today)


@router.get("/ota-payouts/{payout_id}")
def payout(payout_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    return ota_payouts.out(db, ota_payouts.get(db, user.tenant_id, payout_id), with_lines=True)


@router.post("/ota-payouts/{payout_id}/void")
def void_payout(payout_id: str, body: VoidIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    o = ota_payouts.get(db, tenant.id, payout_id)
    ota_payouts.void(db, tenant, user.id, o, body.reason)
    db.commit()
    _sync(tenant.id)
    return ota_payouts.out(db, o)
