"""Approvals for money documents (plan Phase 3, as Zoho sets them: per document type, each off until the owner turns it
on). Types: bill, bill_payment, journal, refund, deposit_deduction (schemas/accounts_more.DOC_TYPES).

Settings live in ``brand_config.accounts_approvals`` (PATCH /tenants/me refuses the key; PUT /accounts/approvals/settings,
owner only). For each type: one approver (any one of a list), a fixed chain (each in order) or rules by amount ("under
₹5,000 approves itself; over ₹50,000 needs the owner"; up to 10, the first that holds the amount wins; none = the owner).
Approving your own document is off unless ``allow_self``.

How each type waits:
- bill: the cost row carries ``bill_state = "pending"`` (not counted in the P&L or the books, not payable) until approved;
  rejected = ``"rejected"``; recalled = back to ``"draft"`` so it can be changed and sent again.
- bill_payment: the payment row's ``status = "pending"`` (not posted, but its amount is held against the bills).
- journal / refund / deposit_deduction: the action has not happened yet; the request's ``payload`` says what to do and
  approving does it (a draft journal is posted, the refund is recorded, the deposit decision is made). Rejecting does
  nothing to the money.
A request only ever changes state by a guarded update (pending -> approved | rejected | recalled), so two people
deciding at once cannot both win.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

import structlog
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.accounts_more import ApprovalRequest
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.accounts_more import DOC_LABELS, ApprovalSettings, ApprovalType

log = structlog.get_logger()
KEY = "accounts_approvals"


def settings(tenant: Tenant) -> ApprovalSettings:
    raw = (tenant.brand_config or {}).get(KEY) or {}
    try:
        return ApprovalSettings(**raw)
    except ValueError:
        return ApprovalSettings()


def save_settings(db: Session, tenant: Tenant, actor: str | None, new: ApprovalSettings) -> list[str]:
    before = settings(tenant).model_dump(mode="json")
    after = new.model_dump(mode="json")
    changed = [k for k in after if before.get(k) != after[k]]
    if changed:
        cfg = dict(tenant.brand_config or {})
        cfg[KEY] = after
        tenant.brand_config = cfg
        append_audit(
            db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.approvals_changed", target_type="tenant",
            target_id=tenant.id, payload={"types": changed, "on": [k for k in after if after[k]["on"]]},
        )
    return changed


def _role(user: User) -> str:
    r = user.role
    return (getattr(r, "value", None) or str(r or "")).lower()


def plan(cfg: ApprovalType, amount: Decimal) -> list[list[str]] | None:
    """The steps a document of this amount needs ([[who, ...], ...]: any one of a step approves it), or None when it
    needs no approval (type off, or a rule that approves itself)."""
    if not cfg.on:
        return None
    if cfg.mode == "one":
        return [list(cfg.approvers)]
    if cfg.mode == "chain":
        return [[w] for w in cfg.approvers]
    for r in cfg.rules:
        if (r.min_amount is None or amount >= r.min_amount) and (r.max_amount is None or amount < r.max_amount):
            if r.then == "auto":
                return None
            return [list(r.approvers)] if r.then == "one" else [[w] for w in r.approvers]
    return [["role:owner"]]


def needed(tenant: Tenant, doc_type: str, amount: Decimal) -> list[list[str]] | None:
    return plan(getattr(settings(tenant), doc_type), Decimal(str(amount)))


def request(
    db: Session, tenant: Tenant, actor: str | None, doc_type: str, doc_ref: str, amount, summary: str,
    steps: list[list[str]], payload: dict | None = None,
) -> ApprovalRequest:
    open_ = (
        db.query(ApprovalRequest)
        .filter(ApprovalRequest.tenant_id == tenant.id, ApprovalRequest.doc_type == doc_type,
                ApprovalRequest.doc_ref == doc_ref, ApprovalRequest.status == "pending")
        .first()
    )
    if open_ is not None:
        raise HTTPException(status_code=409, detail="This is already waiting for approval.")
    req = ApprovalRequest(
        tenant_id=tenant.id, doc_type=doc_type, doc_ref=doc_ref, amount=Decimal(str(amount)), summary=summary[:300],
        payload=payload, steps=[{"any": s, "by": None, "at": None} for s in steps], step=0, status="pending",
        submitted_by=actor,
    )
    db.add(req)
    db.flush()
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.approval_requested",
        target_type="approval_request", target_id=req.id,
        payload={"doc_type": doc_type, "doc_ref": doc_ref, "amount": str(req.amount), "steps": len(steps)},
    )
    return req


def _matches(user: User, who: str) -> bool:
    if who.startswith("user:"):
        return user.id == who[5:]
    return _role(user) == who[5:]


def can_decide(tenant: Tenant, user: User, req: ApprovalRequest) -> tuple[bool, str | None]:
    if req.status != "pending":
        return False, "This has been decided already."
    step = (req.steps or [])[req.step] if req.steps and req.step < len(req.steps) else None
    if step is None:
        return False, "Nothing left to approve."
    if not any(_matches(user, w) for w in step["any"]):
        return False, "You are not an approver for this step."
    if req.submitted_by == user.id and not getattr(settings(tenant), req.doc_type).allow_self:
        return False, "Someone else must approve what you sent (or allow approving your own in the approval settings)."
    return True, None


def get(db: Session, tenant_id: str, req_id: str) -> ApprovalRequest:
    r = db.query(ApprovalRequest).filter(ApprovalRequest.id == req_id, ApprovalRequest.tenant_id == tenant_id).first()
    if r is None:
        raise HTTPException(status_code=404, detail="Approval not found")
    return r


def _close(db: Session, req: ApprovalRequest, status: str, user_id: str | None, reason: str | None) -> None:
    """Guarded: only a still-pending request moves (the loser of a race gets 409)."""
    n = (
        db.query(ApprovalRequest)
        .filter(ApprovalRequest.id == req.id, ApprovalRequest.status == "pending", ApprovalRequest.step == req.step)
        .update(
            {"status": status, "decided_by": user_id, "decided_at": datetime.now(UTC), "reason": (reason or "")[:300] or None},
            synchronize_session=False,
        )
    )
    if n != 1:
        raise HTTPException(status_code=409, detail="Someone decided this a moment ago.")
    db.refresh(req)


def approve(db: Session, tenant: Tenant, user: User, req: ApprovalRequest) -> ApprovalRequest:
    ok, why = can_decide(tenant, user, req)
    if not ok:
        raise HTTPException(status_code=403, detail=why)
    steps = [dict(s) for s in req.steps]
    steps[req.step].update(by=user.id, at=datetime.now(UTC).isoformat(), decision="approved")
    if req.step + 1 < len(steps):
        n = (
            db.query(ApprovalRequest)
            .filter(ApprovalRequest.id == req.id, ApprovalRequest.status == "pending", ApprovalRequest.step == req.step)
            .update({"step": req.step + 1, "steps": steps}, synchronize_session=False)
        )
        if n != 1:
            raise HTTPException(status_code=409, detail="Someone decided this a moment ago.")
        db.refresh(req)
        append_audit(
            db, tenant_id=tenant.id, actor_user_id=user.id, action="accounts.approval_step_approved",
            target_type="approval_request", target_id=req.id, payload={"doc_type": req.doc_type, "step": req.step},
        )
        return req
    req.steps = steps
    _close(db, req, "approved", user.id, None)
    _apply(db, tenant, user, req)
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=user.id, action="accounts.approval_approved",
        target_type="approval_request", target_id=req.id, payload={"doc_type": req.doc_type, "doc_ref": req.doc_ref},
    )
    return req


def reject(db: Session, tenant: Tenant, user: User, req: ApprovalRequest, reason: str) -> ApprovalRequest:
    if not (reason or "").strip():
        raise HTTPException(status_code=422, detail="Say why it is not approved.")
    ok, why = can_decide(tenant, user, req)
    if not ok:
        raise HTTPException(status_code=403, detail=why)
    _close(db, req, "rejected", user.id, reason)
    _undo(db, tenant, req, "rejected")
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=user.id, action="accounts.approval_rejected",
        target_type="approval_request", target_id=req.id, payload={"doc_type": req.doc_type, "reason": reason[:200]},
    )
    return req


def recall(db: Session, tenant: Tenant, user: User, req: ApprovalRequest) -> ApprovalRequest:
    if req.submitted_by != user.id and _role(user) != "owner":
        raise HTTPException(status_code=403, detail="Only the person who sent it (or the owner) can take it back.")
    _close(db, req, "recalled", user.id, None)
    _undo(db, tenant, req, "recalled")
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=user.id, action="accounts.approval_recalled",
        target_type="approval_request", target_id=req.id, payload={"doc_type": req.doc_type},
    )
    return req


# ── What approving / rejecting does to each document ────────────────────────────────────────────────────────────────


def _bill_row(db: Session, tenant_id: str, ref: str):
    from app.models.account_expense import AccountExpense

    eid = ref.split("|")[-1].split(":")[0]  # "overhead|<expense id>:<YYYY-MM>"
    return db.query(AccountExpense).filter(AccountExpense.id == eid, AccountExpense.tenant_id == tenant_id).first()


def _apply(db: Session, tenant: Tenant, user: User, req: ApprovalRequest) -> None:
    from app.models.payables import BillPayment

    if req.doc_type == "bill":
        e = _bill_row(db, tenant.id, req.doc_ref)
        if e is not None and e.bill_state == "pending":
            e.bill_state = None
    elif req.doc_type == "bill_payment":
        p = db.query(BillPayment).filter(BillPayment.id == req.doc_ref, BillPayment.tenant_id == tenant.id).first()
        if p is not None and p.status == "pending":
            p.status = "posted"
    elif req.doc_type == "journal":
        from app.services import ledger_manual

        ledger_manual.post_draft(db, tenant, user.id, req.doc_ref)
    elif req.doc_type == "refund":
        _do_refund(db, tenant, user, req)
    elif req.doc_type == "deposit_deduction":
        _do_deduction(db, tenant, user, req)
    db.flush()


def _undo(db: Session, tenant: Tenant, req: ApprovalRequest, how: str) -> None:
    from app.models.payables import BillPayment

    if req.doc_type == "bill":
        e = _bill_row(db, tenant.id, req.doc_ref)
        if e is not None and e.bill_state == "pending":
            e.bill_state = "draft" if how == "recalled" else "rejected"
    elif req.doc_type == "bill_payment":
        p = db.query(BillPayment).filter(BillPayment.id == req.doc_ref, BillPayment.tenant_id == tenant.id).first()
        if p is not None and p.status == "pending":
            p.status = "rejected"
    db.flush()


def _do_refund(db: Session, tenant: Tenant, user: User, req: ApprovalRequest) -> None:
    from datetime import date

    from app.models.property import Stay
    from app.models.stay_finance import StayPayment
    from app.services import booking_service

    p = req.payload or {}
    stay = db.query(Stay).filter(Stay.id == p.get("stay_id"), Stay.tenant_id == tenant.id).first()
    if stay is None:
        raise HTTPException(status_code=409, detail="That booking no longer exists.")
    received = booking_service.financials_for(db, tenant.id, [stay])[stay.id]["paid"]
    if float(p["amount"]) > received + 0.005:
        raise HTTPException(status_code=409, detail=f"Only ₹{received:,.2f} has been received on this booking now.")
    pay = StayPayment(
        tenant_id=tenant.id, stay_id=stay.id, kind="refund", amount=Decimal(str(p["amount"])), method=p.get("method") or "upi",
        reference=p.get("reference"), paid_on=date.fromisoformat(p["paid_on"]), notes=p.get("notes"),
        created_by=req.submitted_by,
    )
    db.add(pay)
    db.flush()
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=user.id, action="booking.refund_recorded", target_type="booking",
        target_id=stay.id, payload={"amount": p["amount"], "method": pay.method, "approved_request": req.id},
    )


def _do_deduction(db: Session, tenant: Tenant, user: User, req: ApprovalRequest) -> None:
    from app.models.ops_files import OpsFile
    from app.schemas.ops_files import DepositDecisionIn
    from app.services import ops_stay_service

    p = req.payload or {}
    f = db.query(OpsFile).filter(OpsFile.id == p.get("file_id"), OpsFile.tenant_id == tenant.id).first()
    if f is None:
        raise HTTPException(status_code=409, detail="That stay file no longer exists.")
    ops_stay_service.decide_deposit(db, f, DepositDecisionIn(**p["decision"]), req.submitted_by or user.id)


# ── Reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────


def out(r: ApprovalRequest, names: dict, user: User | None = None, tenant: Tenant | None = None) -> dict:
    can = can_decide(tenant, user, r)[0] if user is not None and tenant is not None else False
    return {
        "id": r.id,
        "doc_type": r.doc_type,
        "doc_label": DOC_LABELS.get(r.doc_type, r.doc_type),
        "doc_ref": r.doc_ref,
        "amount": float(r.amount or 0),
        "summary": r.summary,
        "status": r.status,
        "step": r.step,
        "steps": [
            {"any": s["any"], "who": [_who_label(w, names) for w in s["any"]], "by": names.get(s.get("by")) if s.get("by") else None,
             "at": s.get("at")}
            for s in (r.steps or [])
        ],
        "submitted_by": names.get(r.submitted_by) or None,
        "mine": bool(user is not None and r.submitted_by == user.id),
        "decided_by": names.get(r.decided_by) if r.decided_by else None,
        "decided_at": r.decided_at.isoformat() if r.decided_at else None,
        "reason": r.reason,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "can_decide": can,
    }


def _who_label(w: str, names: dict) -> str:
    if w.startswith("role:"):
        return {"owner": "An owner", "manager": "A manager", "compliance": "Compliance", "reservations": "Reservations"}.get(w[5:], w[5:])
    return names.get(w[5:]) or "A team member"


def user_names(db: Session, tenant_id: str) -> dict:
    return {u.id: (u.name or u.email) for u in db.query(User).filter(User.tenant_id == tenant_id)}


def notify(db: Session, tenant: Tenant, req: ApprovalRequest) -> None:
    """Best effort: a push to whoever can decide the current step (after commit)."""
    from app.services import push_service

    try:
        step = req.steps[req.step]["any"] if req.steps and req.step < len(req.steps) else []
        users = [u for u in db.query(User).filter(User.tenant_id == tenant.id, User.is_active.is_(True))
                 if any(_matches(u, w) for w in step) and u.id != req.submitted_by]
        for u in users[:10]:
            push_service.send_to_tenant(
                db, tenant.id, "Waiting for your approval", f"{DOC_LABELS.get(req.doc_type)}: {req.summary or ''}"[:120],
                url="/dashboard/accounts?approvals=1", tag=f"approval-{req.id}", user_id=u.id,
            )
    except Exception as exc:  # noqa: BLE001 - a push never fails the request
        log.warning("approval_notify_failed", error=type(exc).__name__)
