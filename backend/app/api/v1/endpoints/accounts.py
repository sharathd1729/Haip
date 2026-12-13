"""Accounts: profit and loss per booking and per month (services/accounts_pnl.py is the one calculation).

Every amount here is money, so reading needs revenue.read (owner, manager, marketing and the Accounts template by default).
Overheads and the accounting choices are changed by owner and manager (money.manage); the Excel file also needs
reports.export.

GET    /accounts/pnl?month=YYYY-MM             P&L, revenue streams, each booking's profit, 6-month trend
GET    /accounts/bookings/{booking_id}         one booking's own P&L in full (lines, bills, fees, share of overheads)
GET    /accounts/expenses?month=YYYY-MM        overheads that count that month + bills on bookings in total
POST   /accounts/expenses                      add an overhead (audited accounts.expense_added)
PATCH  /accounts/expenses/{id}                 change or stop one (audited accounts.expense_changed)
DELETE /accounts/expenses/{id}                 remove one (audited accounts.expense_removed)
GET    /accounts/gst?month=YYYY-MM             GST on invoices issued, GST on bills, to pay with and without the credit
GET    /accounts/settings                      the accounting choices + channels seen in bookings
PUT    /accounts/settings                      save them (audited accounts.settings_changed)
GET    /accounts/export.xlsx?month=YYYY-MM     the accountant's Excel file
"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.tenant_tz import get_tenant_now
from app.models.property import Stay
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.accounts import AccountsSettings, ExpenseIn, ExpensePatch, channel_key
from app.services import accounts_export, accounts_pnl
from app.services.authz_service import require_capability

router = APIRouter(prefix="/accounts", tags=["accounts"])
_read = require_capability("revenue.read")
_manage = require_capability("money.manage")
_MONTH = Query(None, pattern=r"^\d{4}-\d{2}$")
COMMON_CHANNELS = ("direct", "website", "airbnb", "bookingcom", "makemytrip", "agoda", "goibibo", "vrbo")


def _tenant(db: Session, user: User) -> tuple[Tenant, date]:
    tenant = db.query(Tenant).filter(Tenant.id == user.tenant_id).one()
    return tenant, get_tenant_now(tenant).date()


@router.get("/pnl")
def pnl(month: str | None = _MONTH, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return accounts_pnl.period(db, tenant, month, today)


@router.get("/bookings/{booking_id}")
def booking(booking_id: str, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    out = accounts_pnl.booking_pnl(db, tenant, booking_id, today)
    if out is None:
        raise HTTPException(status_code=404, detail="Booking not found (or cancelled)")
    return out


@router.get("/expenses")
def list_expenses(month: str | None = _MONTH, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return accounts_pnl.expenses(db, tenant, month, today)


@router.post("/expenses", status_code=201)
def add_expense(body: ExpenseIn, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    e = accounts_pnl.add_expense(db, tenant, user.id, body)
    db.commit()
    return accounts_pnl.expense_out(e, accounts_pnl.unit_names(db, tenant.id))


def _expense(db: Session, user: User, expense_id: str):
    e = accounts_pnl.get_expense(db, user.tenant_id, expense_id)
    if e is None:
        raise HTTPException(status_code=404, detail="Expense not found")
    return e


@router.patch("/expenses/{expense_id}")
def change_expense(expense_id: str, body: ExpensePatch, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    e = _expense(db, user, expense_id)
    changed = accounts_pnl.change_expense(db, tenant, user.id, e, body)
    db.commit()
    out = accounts_pnl.expense_out(e, accounts_pnl.unit_names(db, tenant.id))
    return {**out, "changed": sorted(changed)}


@router.delete("/expenses/{expense_id}", status_code=204)
def remove_expense(expense_id: str, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, _ = _tenant(db, user)
    accounts_pnl.remove_expense(db, tenant, user.id, _expense(db, user, expense_id))
    db.commit()
    return Response(status_code=204)


@router.get("/gst")
def gst(month: str | None = _MONTH, user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return accounts_pnl.gst(db, tenant, month, today)


def _settings_out(db: Session, tenant: Tenant, today: date) -> dict:
    seen = {
        channel_key(c)
        for (c,) in db.query(Stay.channel_source)
        .filter(Stay.tenant_id == tenant.id, Stay.check_in >= today - timedelta(days=400))
        .distinct()
    }
    counts = dict(
        db.query(Stay.channel_source, func.count(Stay.id))
        .filter(Stay.tenant_id == tenant.id)
        .group_by(Stay.channel_source)
    )
    cfg = accounts_pnl.settings(tenant)
    channels = list(dict.fromkeys([*sorted(seen), *COMMON_CHANNELS, *cfg.channel_fees]))
    return {
        "settings": cfg.model_dump(mode="json"),
        "channels": channels,
        "channels_in_bookings": sorted(seen),
        "bookings_per_channel": {channel_key(k): v for k, v in counts.items()},
    }


@router.get("/settings")
def get_settings(user: User = Depends(_read), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    return _settings_out(db, tenant, today)


@router.put("/settings")
def put_settings(body: AccountsSettings, user: User = Depends(_manage), db: Session = Depends(get_db)):
    tenant, today = _tenant(db, user)
    changes = accounts_pnl.save_settings(db, tenant, user.id, body)
    db.commit()
    return {**_settings_out(db, tenant, today), "changed": sorted(changes)}


@router.get("/export.xlsx")
def export(
    month: str | None = _MONTH,
    user: User = Depends(require_capability("reports.export")),
    _r: User = Depends(_read),
    db: Session = Depends(get_db),
):
    tenant, today = _tenant(db, user)
    filename, data = accounts_export.build(db, tenant, month, today)
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
