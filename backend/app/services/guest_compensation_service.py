"""Guest compensation (goodwill): a refund, discount, complimentary add-on or voucher a person asks for on a booking or a
request, that a manager with both ops.manage and money.manage approves or declines (Phase 1 Step 3).

pending -> posted (approved: the books get Dr Guest compensation / Cr Guest refunds payable through
ledger_posting.compensation_spec, the same function ``expected`` uses, so the ledger sync keeps the entry) or
declined. Writers flush; the caller commits. Every read and write is scoped to ``tenant_id``.
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.ops import OpsItem
from app.models.ops_files import GuestCompensation, OpsFile
from app.models.property import Stay
from app.models.tenant import Tenant
from app.schemas.ops_files import CompensationIn
from app.services import ledger_chart, ledger_posting, ledger_service


def serialize(c: GuestCompensation) -> dict:
    return {
        "id": c.id,
        "stay_id": c.stay_id,
        "ops_item_id": c.ops_item_id,
        "kind": c.kind,
        "amount_paise": c.amount_paise,
        "amount_rupees": c.amount_paise / 100,
        "reason": c.reason,
        "status": c.status,
        "approved_by": c.approved_by,
        "approved_at": c.approved_at.isoformat() if c.approved_at else None,
        "ledger_entry_id": c.ledger_entry_id,
        "created_by": c.created_by,
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


def _rows(db: Session, tenant_id: str):
    return db.query(GuestCompensation).filter(GuestCompensation.tenant_id == tenant_id)


def list_for_stay(db: Session, tenant_id: str, stay_id: str) -> list[dict]:
    return [serialize(c) for c in _rows(db, tenant_id).filter_by(stay_id=stay_id).order_by(GuestCompensation.created_at)]


def list_for_item(db: Session, tenant_id: str, item_id: str) -> list[dict]:
    return [serialize(c) for c in _rows(db, tenant_id).filter_by(ops_item_id=item_id).order_by(GuestCompensation.created_at)]


def list_all(
    db: Session, tenant_id: str, *, stay_id: str | None = None, ops_item_id: str | None = None, status: str | None = None
) -> list[dict]:
    q = _rows(db, tenant_id)
    if stay_id:
        q = q.filter_by(stay_id=stay_id)
    if ops_item_id:
        q = q.filter_by(ops_item_id=ops_item_id)
    if status:
        q = q.filter_by(status=status)
    return [serialize(c) for c in q.order_by(GuestCompensation.created_at.desc()).limit(200)]


def create(db: Session, tenant_id: str, body: CompensationIn, *, actor_user_id: str) -> GuestCompensation:
    stay = db.query(Stay).filter_by(id=body.stay_id, tenant_id=tenant_id).first()
    if stay is None:
        raise HTTPException(status_code=404, detail="We could not find this booking.")
    if body.ops_item_id:
        item = db.query(OpsItem).filter_by(id=body.ops_item_id, tenant_id=tenant_id).first()
        if item is None:
            raise HTTPException(status_code=404, detail="We could not find this request.")
        if item.stay_id and item.stay_id != stay.id:
            raise HTTPException(status_code=422, detail="This request belongs to another booking.")
    c = GuestCompensation(
        tenant_id=tenant_id,
        stay_id=stay.id,
        ops_item_id=body.ops_item_id,
        kind=body.kind,
        amount_paise=body.amount_paise,
        reason=body.reason.strip(),
        status="pending",
        created_by=actor_user_id,
    )
    db.add(c)
    db.flush()
    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        action="ops.compensation.requested",
        target_type="guest_compensation",
        target_id=c.id,
        payload={"kind": c.kind, "amount_paise": c.amount_paise, "stay_id": c.stay_id, "ops_item_id": c.ops_item_id},
    )
    return c


def _pending(db: Session, tenant_id: str, comp_id: str) -> GuestCompensation:
    c = _rows(db, tenant_id).filter_by(id=comp_id).with_for_update().first()
    if c is None:
        raise HTTPException(status_code=404, detail="We could not find this compensation.")
    if c.status != "pending":
        raise HTTPException(status_code=409, detail=f"This compensation is already {c.status}.")
    return c


def approve(
    db: Session, tenant_id: str, comp_id: str, *, actor_user_id: str, note: str | None = None, now: datetime | None = None
) -> GuestCompensation:
    c = _pending(db, tenant_id, comp_id)
    now = now or datetime.now(UTC)
    tenant = db.get(Tenant, tenant_id)
    stay = db.query(Stay).filter_by(id=c.stay_id, tenant_id=tenant_id).first()
    if tenant is None or stay is None:
        raise HTTPException(status_code=404, detail="We could not find this booking.")
    ledger_chart.seed(db, tenant)
    on = ledger_posting.local_date(db, tenant_id, now)
    entry = ledger_service.post(
        db, tenant, ledger_posting.compensation_spec(c, stay, on), ledger_chart.accounts_by_key(db, tenant_id),
        actor_id=actor_user_id,
    )
    c.status, c.approved_by, c.approved_at, c.ledger_entry_id = "posted", actor_user_id, now, entry.id
    f = db.query(OpsFile).filter_by(tenant_id=tenant_id, stay_id=stay.id).first()
    if f is not None:
        from app.services import ops_money

        ops_money.event(
            db, f, f"Guest compensation approved: {c.kind} Rs {c.amount_paise / 100:,.2f}", actor_id=actor_user_id
        )
    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        action="ops.compensation.approved",
        target_type="guest_compensation",
        target_id=c.id,
        payload={"ledger_entry_id": entry.id, "amount_paise": c.amount_paise, "kind": c.kind, "note": note},
    )
    db.flush()
    return c


def decline(
    db: Session, tenant_id: str, comp_id: str, *, actor_user_id: str, note: str | None = None, now: datetime | None = None
) -> GuestCompensation:
    c = _pending(db, tenant_id, comp_id)
    c.status, c.approved_by, c.approved_at = "declined", actor_user_id, now or datetime.now(UTC)
    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        action="ops.compensation.declined",
        target_type="guest_compensation",
        target_id=c.id,
        payload={"amount_paise": c.amount_paise, "kind": c.kind, "note": note},
    )
    db.flush()
    return c
