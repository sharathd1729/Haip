"""The petty-cash book (plan Phase 4): small cash a named person holds (a caretaker, a driver, the front desk).

- A FLOAT = a cash account of its own in the chart ("Petty cash: <name>"), a holder and a fixed amount it is topped
  back up to (imprest). Its balance = approved top-ups - approved spends + count differences.
- A VOUCHER = one numbered in / out (PC/2026-27/0001, per float per financial year). A top-up (in) needs where the money
  came from and counts at once. A spend (out) needs its receipt and a REVIEWER: it waits (pending, not counted) until
  someone other than whoever entered it approves (an owner may approve their own). HAIP warns when a spend would take
  the float below zero, and shows the top-up that brings it back to its fixed amount.
- Approving a spend makes the cost a normal record, so the P&L and the books need nothing new: a trip / stay or
  supplies category becomes an ``ops_expenses`` row (the bill), a running cost an ``account_expenses`` row, both paid
  from the float's account. A spend sent as a WhatsApp photo by an Ops staff member who holds a float arrives as a
  pending voucher (services/ops_photo_intake): with an active trip/stay it is linked to the bill the photo made.
- A COUNT (month end) compares the cash in hand with the book; the difference posts to "Cash short or over".
Posting (ledger_posting): ``petty_voucher`` = a top-up (Dr float · Cr where it came from); ``petty_count`` = the
difference. Spends post through the bill / cost they became.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.account_expense import AccountExpense
from app.models.accounts_more import PettyCount, PettyFloat, PettyVoucher
from app.models.ledger import LedgerAccount
from app.models.ops_files import OpsExpense
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.accounts_more import PETTY_CATEGORIES
from app.services import tds
from app.services.ledger_service import money

D0 = Decimal(0)


def _audit(db, tenant_id, actor, action, target_id, payload):
    append_audit(db, tenant_id=tenant_id, actor_user_id=actor, action=action, target_type="petty_float",
                 target_id=target_id, payload=payload)


def get_float(db: Session, tenant_id: str, float_id: str) -> PettyFloat:
    f = db.query(PettyFloat).filter(PettyFloat.id == float_id, PettyFloat.tenant_id == tenant_id).first()
    if f is None:
        raise HTTPException(status_code=404, detail="Cash float not found")
    return f


def add_float(db: Session, tenant: Tenant, actor: str | None, body) -> PettyFloat:
    from app.services import ledger_manual

    if body.ledger_account_id:
        led = db.query(LedgerAccount).filter(LedgerAccount.id == body.ledger_account_id, LedgerAccount.tenant_id == tenant.id).first()
        if led is None or led.group_key != "cash":
            raise HTTPException(status_code=422, detail="Pick a cash account from the chart.")
        if db.query(PettyFloat.id).filter(PettyFloat.tenant_id == tenant.id, PettyFloat.ledger_account_id == led.id).first():
            raise HTTPException(status_code=409, detail="That cash account already has a float.")
    else:
        led = ledger_manual.add_account(
            db, tenant, actor, SimpleNamespace(group="cash", code=None, name=f"Petty cash: {body.name}"[:120], note=None)
        )
    _check_holder(db, tenant.id, body.holder_user_id, body.holder_staff_id)
    f = PettyFloat(
        tenant_id=tenant.id, name=body.name, ledger_account_id=led.id, holder_name=body.holder_name,
        holder_user_id=body.holder_user_id, holder_staff_id=body.holder_staff_id, property_id=body.property_id,
        fixed_amount=money(body.fixed_amount), created_by=actor,
    )
    db.add(f)
    db.flush()
    _audit(db, tenant.id, actor, "accounts.petty_float_added", f.id, {"fixed": str(f.fixed_amount)})
    return f


def _check_holder(db: Session, tenant_id: str, user_id: str | None, staff_id: str | None) -> None:
    if user_id and not db.query(User.id).filter(User.id == user_id, User.tenant_id == tenant_id).first():
        raise HTTPException(status_code=422, detail="That person is not on this team.")
    if staff_id:
        from app.models.ops import StaffProfile

        if not db.query(StaffProfile.id).filter(StaffProfile.id == staff_id, StaffProfile.tenant_id == tenant_id).first():
            raise HTTPException(status_code=422, detail="That staff member is not part of this business.")


def change_float(db: Session, tenant: Tenant, actor: str | None, f: PettyFloat, body) -> list[str]:
    v = body.model_dump(exclude_unset=True)
    _check_holder(db, tenant.id, v.get("holder_user_id"), v.get("holder_staff_id"))
    if "fixed_amount" in v:
        v["fixed_amount"] = money(v["fixed_amount"])
    changed = [k for k, val in v.items() if getattr(f, k) != val]
    for k in changed:
        setattr(f, k, v[k])
    if changed:
        _audit(db, tenant.id, actor, "accounts.petty_float_changed", f.id, {"fields": changed})
    return changed


def balance(db: Session, f: PettyFloat, upto: date | None = None) -> Decimal:
    q = db.query(PettyVoucher).filter(PettyVoucher.float_id == f.id, PettyVoucher.status == "approved")
    if upto:
        q = q.filter(PettyVoucher.voucher_date <= upto)
    bal = sum((money(v.amount) if v.direction == "in" else -money(v.amount) for v in q), D0)
    cq = db.query(PettyCount).filter(PettyCount.float_id == f.id)
    if upto:
        cq = cq.filter(PettyCount.counted_on <= upto)
    return bal + sum((money(c.difference) for c in cq), D0)


def _waiting(db: Session, f: PettyFloat) -> Decimal:
    return sum(
        (money(v.amount) for v in db.query(PettyVoucher).filter(
            PettyVoucher.float_id == f.id, PettyVoucher.status == "pending", PettyVoucher.direction == "out")),
        D0,
    )


def float_out(db: Session, f: PettyFloat, names: dict | None = None) -> dict:
    bal = balance(db, f)
    waiting = _waiting(db, f)
    fixed = money(f.fixed_amount)
    last = db.query(PettyCount).filter(PettyCount.float_id == f.id).order_by(PettyCount.counted_on.desc()).first()
    return {
        "id": f.id, "name": f.name, "ledger_account_id": f.ledger_account_id, "holder_name": f.holder_name,
        "holder_user_id": f.holder_user_id, "holder_staff_id": f.holder_staff_id, "property_id": f.property_id,
        "fixed_amount": float(fixed), "is_active": f.is_active,
        "balance": float(bal),
        "waiting": float(waiting),  # spends entered, not reviewed yet
        "after_waiting": float(bal - waiting),
        "top_up": float(max(fixed - (bal - waiting), D0)) if fixed else 0.0,
        "last_count": ({"on": last.counted_on.isoformat(), "counted": float(last.counted), "difference": float(last.difference)}
                       if last else None),
    }


def _number(db: Session, f: PettyFloat, on: date) -> str:
    fy = tds.fy_start(on)
    label = f"{fy.year}-{str(fy.year + 1)[2:]}"
    prefix = f"PC/{label}/"
    last = [n for (n,) in db.query(PettyVoucher.number).filter(
        PettyVoucher.float_id == f.id, PettyVoucher.number.like(f"{prefix}%"))]
    nxt = max((int(n.rsplit("/", 1)[1]) for n in last if n.rsplit("/", 1)[1].isdigit()), default=0) + 1
    return f"{prefix}{nxt:04d}"


def add_voucher(db: Session, tenant: Tenant, actor: str | None, f: PettyFloat, body, today: date, *,
                source: str = "manual", staff_id: str | None = None, ops_expense_id: str | None = None) -> PettyVoucher:
    if not f.is_active:
        raise HTTPException(status_code=409, detail="This float is closed.")
    if body.voucher_date > today:
        raise HTTPException(status_code=422, detail="A voucher cannot be dated in the future.")
    if body.direction == "in":
        led = db.query(LedgerAccount).filter(LedgerAccount.id == body.from_account_id, LedgerAccount.tenant_id == tenant.id).first()
        if led is None or led.group_key not in ("bank", "cash") or led.id == f.ledger_account_id:
            raise HTTPException(status_code=422, detail="Pick the bank or cash the top-up came from.")
    elif not body.receipt_key and source == "manual":
        raise HTTPException(status_code=422, detail="Attach the receipt for this spend.")
    if body.receipt_key and not body.receipt_key.startswith(f"{tenant.id}/"):
        raise HTTPException(status_code=422, detail="That receipt is not from this workspace.")
    v = PettyVoucher(
        tenant_id=tenant.id, float_id=f.id, number=_number(db, f, body.voucher_date), voucher_date=body.voucher_date,
        direction=body.direction, amount=money(body.amount),
        gst_amount=money(body.gst_amount) if body.gst_amount is not None else None,
        category=body.category if body.direction == "out" else None, label=body.label,
        from_account_id=body.from_account_id if body.direction == "in" else None, receipt_key=body.receipt_key,
        status="approved" if body.direction == "in" else "pending", source=source, ops_expense_id=ops_expense_id,
        property_id=body.property_id or f.property_id, submitted_by=actor, submitted_staff_id=staff_id, note=body.note,
    )
    if body.direction == "in":
        v.reviewed_by, v.reviewed_at = actor, datetime.now(UTC)
    db.add(v)
    db.flush()
    _audit(db, tenant.id, actor, "accounts.petty_voucher_added", f.id,
           {"number": v.number, "direction": v.direction, "amount": str(v.amount), "source": source})
    return v


def get_voucher(db: Session, tenant_id: str, voucher_id: str) -> PettyVoucher:
    v = db.query(PettyVoucher).filter(PettyVoucher.id == voucher_id, PettyVoucher.tenant_id == tenant_id).first()
    if v is None:
        raise HTTPException(status_code=404, detail="Voucher not found")
    return v


def review(db: Session, tenant: Tenant, user: User, v: PettyVoucher, approve: bool, reason: str | None) -> PettyVoucher:
    """Approve or turn down a spend. Approving makes the bill / running cost, paid from the float."""
    if v.status != "pending":
        raise HTTPException(status_code=409, detail="This voucher has been reviewed already.")
    role = (getattr(user.role, "value", None) or str(user.role or "")).lower()
    if v.submitted_by == user.id and role != "owner":
        raise HTTPException(status_code=403, detail="Someone else must review a spend you entered.")
    f = db.get(PettyFloat, v.float_id)
    n = db.query(PettyVoucher).filter(PettyVoucher.id == v.id, PettyVoucher.status == "pending").update(
        {"status": "approved" if approve else "rejected", "reviewed_by": user.id, "reviewed_at": datetime.now(UTC),
         "reason": (reason or "")[:300] or None},
        synchronize_session=False,
    )
    if n != 1:
        raise HTTPException(status_code=409, detail="Someone reviewed this a moment ago.")
    db.refresh(v)
    if approve:
        _make_cost(db, tenant, f, v)
    elif v.ops_expense_id:
        e = db.get(OpsExpense, v.ops_expense_id)
        if e is not None and e.paid_from_account_id == f.ledger_account_id:
            e.settle, e.paid_from_account_id = None, None
    _audit(db, tenant.id, user.id, "accounts.petty_voucher_approved" if approve else "accounts.petty_voucher_rejected",
           f.id, {"number": v.number, "amount": str(v.amount)})
    db.flush()
    return v


def _make_cost(db: Session, tenant: Tenant, f: PettyFloat, v: PettyVoucher) -> None:
    if v.ops_expense_id:  # a WhatsApp bill already on a trip / stay: now paid from this float
        e = db.get(OpsExpense, v.ops_expense_id)
        if e is not None:
            e.settle, e.paid_from_account_id = "paid", f.ledger_account_id
        return
    if PETTY_CATEGORIES.get(v.category or "other") == "ops":
        e = OpsExpense(
            tenant_id=tenant.id, file_id=None, property_id=v.property_id, category=v.category, amount=money(v.amount),
            gst_amount=v.gst_amount, bill_date=v.voucher_date, note=f"{v.label or ''} (petty cash {v.number})".strip()[:1000],
            source="petty", photo_key=v.receipt_key, staff_id=v.submitted_staff_id, created_by=v.reviewed_by,
            settle="paid", paid_from_account_id=f.ledger_account_id,
        )
        db.add(e)
        db.flush()
        v.ops_expense_id = e.id
    else:
        e = AccountExpense(
            tenant_id=tenant.id, label=(v.label or "Petty cash spend")[:200], category=v.category or "other",
            amount=money(v.amount), gst_amount=v.gst_amount, spent_on=v.voucher_date, repeats="none",
            property_id=v.property_id, note=f"Petty cash {v.number}", created_by=v.reviewed_by, settle="paid",
            paid_from_account_id=f.ledger_account_id, receipt_key=v.receipt_key,
        )
        db.add(e)
        db.flush()
        v.account_expense_id = e.id


def voucher_out(v: PettyVoucher, names: dict, running: Decimal | None = None) -> dict:
    return {
        "id": v.id, "number": v.number, "date": v.voucher_date.isoformat(), "direction": v.direction,
        "amount": float(money(v.amount)), "gst_amount": float(money(v.gst_amount)) if v.gst_amount is not None else None,
        "category": v.category, "label": v.label, "status": v.status, "source": v.source,
        "has_receipt": bool(v.receipt_key), "from_account": names.get(v.from_account_id) if v.from_account_id else None,
        "submitted_by": names.get(v.submitted_by) if v.submitted_by else None,
        "submitted_by_id": v.submitted_by,
        "reviewed_by": names.get(v.reviewed_by) if v.reviewed_by else None, "reason": v.reason, "note": v.note,
        "linked_bill": bool(v.ops_expense_id or v.account_expense_id), "running": float(running) if running is not None else None,
    }


def book(db: Session, tenant: Tenant, f: PettyFloat, start: date, end: date) -> dict:
    """The cash book for a date range: opening, each voucher and count with the running balance, closing."""
    from app.services import approvals

    names = {**approvals.user_names(db, tenant.id),
             **dict(db.query(LedgerAccount.id, LedgerAccount.name).filter(LedgerAccount.tenant_id == tenant.id))}
    opening = balance(db, f, start.fromordinal(start.toordinal() - 1))
    vouchers = (
        db.query(PettyVoucher)
        .filter(PettyVoucher.float_id == f.id, PettyVoucher.voucher_date.between(start, end))
        .order_by(PettyVoucher.voucher_date, PettyVoucher.number)
        .all()
    )
    counts = db.query(PettyCount).filter(PettyCount.float_id == f.id, PettyCount.counted_on.between(start, end)).all()
    events = [(v.voucher_date, 0, v) for v in vouchers] + [(c.counted_on, 1, c) for c in counts]
    run, rows = opening, []
    for _d, _o, x in sorted(events, key=lambda e: (e[0], e[1])):
        if isinstance(x, PettyCount):
            run += money(x.difference)
            rows.append({"kind": "count", "id": x.id, "date": x.counted_on.isoformat(), "counted": float(x.counted),
                         "book": float(x.book), "difference": float(x.difference), "note": x.note, "running": float(run)})
        else:
            if x.status == "approved":
                run += money(x.amount) if x.direction == "in" else -money(x.amount)
            rows.append({"kind": "voucher", **voucher_out(x, names, run)})
    return {"float": float_out(db, f), "from": start.isoformat(), "to": end.isoformat(), "opening": float(opening),
            "rows": rows, "closing": float(run)}


def count(db: Session, tenant: Tenant, actor: str | None, f: PettyFloat, body, today: date) -> PettyCount:
    if body.counted_on > today:
        raise HTTPException(status_code=422, detail="A count cannot be dated in the future.")
    if db.query(PettyVoucher.id).filter(PettyVoucher.float_id == f.id, PettyVoucher.status == "pending",
                                        PettyVoucher.voucher_date <= body.counted_on).first():
        raise HTTPException(status_code=409, detail="Review the spends waiting on this float first, then count.")
    book_bal = balance(db, f, body.counted_on)
    c = PettyCount(
        tenant_id=tenant.id, float_id=f.id, counted_on=body.counted_on, counted=money(body.counted), book=book_bal,
        difference=money(body.counted) - book_bal, note=body.note, created_by=actor,
    )
    db.add(c)
    db.flush()
    _audit(db, tenant.id, actor, "accounts.petty_counted", f.id, {"difference": str(c.difference)})
    return c


def float_for_staff(db: Session, tenant_id: str, staff_id: str) -> PettyFloat | None:
    return db.query(PettyFloat).filter(
        PettyFloat.tenant_id == tenant_id, PettyFloat.holder_staff_id == staff_id, PettyFloat.is_active.is_(True)
    ).first()


def from_whatsapp(db: Session, tenant: Tenant, f: PettyFloat, staff_id: str, *, amount, gst, category: str, label: str,
                  on: date, receipt_key: str | None, ops_expense_id: str | None, property_id: str | None) -> PettyVoucher:
    """A bill photo from the float's holder: a pending spend for a person to review."""
    body = SimpleNamespace(
        direction="out", voucher_date=on, amount=Decimal(str(amount)), gst_amount=Decimal(str(gst)) if gst is not None else None,
        category=category if category in PETTY_CATEGORIES else "other", label=label[:200], from_account_id=None,
        property_id=property_id, receipt_key=receipt_key, note="Sent on WhatsApp",
    )
    return add_voucher(db, tenant, None, f, body, on, source="whatsapp", staff_id=staff_id, ops_expense_id=ops_expense_id)
