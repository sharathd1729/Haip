"""Matching bank lines to what HAIP already knows (plan Phase 4). A person confirms every match unless a rule they made
says "match by itself" (plan design rule 5: the machine suggests, a person decides).

What a line can be matched to (``match_kind`` / ``match_ref``):
  payment       a guest payment or refund already in HAIP (StayPayment id): the books move it from "Bank" to THIS bank
  deposit_in    a security deposit taken (StayDeposit id);  deposit_out  one given back
  settlement    a Razorpay payout (razorpay_settlements.settlement_id): Dr this bank · Cr Razorpay clearing
  bill_payment  a vendor payment (BillPayment id), recorded before or created here from open bills ("pay_bill")
  account       any other account in the chart (rent, salaries, owner's money, loan, interest...): Dr/Cr that account
  transfer      money moved to / from another bank account here (BankAccount id); the other side's line is then
                matched as transfer_pair (no second entry)
  records       one line against SEVERAL records (three guest UPI payments banked as one deposit; a payment less a
                bank fee; an OTA payout): ``match_detail.refs`` lists them, and any difference between the records and
                the line posts to ``diff_key`` (Bank charges by default)
  ota_payout    an OTA payout recorded in HAIP (services/ota_payouts.py); stored as ``records``
An ``account`` match may be split over the units by nights sold that month (``split: nights``, also a rule's choice).
Excluded lines (with a reason) are left out of the books. Lines in a reconciled month cannot change.

What the books post for a matched line is in ledger_posting (payments/deposits pick this bank, bank_lines posts the
rest). Matching never writes ledger rows itself; the 15-minute sync (or Post now) does.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.banking import BankAccount, BankMatchRule, BankStatementLine
from app.models.ledger import LedgerAccount
from app.models.payables import BillPayment, MoneyParty, RazorpaySettlement
from app.models.property import Stay
from app.models.stay_finance import StayDeposit, StayPayment
from app.models.tenant import Tenant
from app.services.bank_import import description
from app.services.ledger_service import money

DAYS = 5
SETTLE_DAYS = 3
POSTING_KINDS = ("account", "transfer", "settlement")
RECORD_KINDS = ("payment", "deposit_in", "deposit_out", "bill_payment", "settlement", "transfer_pair", "ota_payout")
OPEN_STATES = ("to_check", "suggested")
FEE_ABS = Decimal("500")  # a bank fee or short payment this small (or within FEE_PCT) is offered as a fee line
FEE_PCT = Decimal("0.02")
COMBO_MAX = 4  # one deposit made of at most this many guest payments
COMBO_POOL = 12


def refs_of(kind: str | None, ref: str | None, detail: dict | None) -> list[tuple[str, str]]:
    """The records a matched line stands for (a records line has several)."""
    if kind == "records":
        return [(r["kind"], r["ref"]) for r in (detail or {}).get("refs") or []]
    return [(kind, ref)] if kind else []


def _taken(db: Session, tenant_id: str, kinds) -> set[tuple[str, str]]:
    kinds = tuple(kinds)
    out = set()
    for k, r, d in db.query(BankStatementLine.match_kind, BankStatementLine.match_ref, BankStatementLine.match_detail).filter(
        BankStatementLine.tenant_id == tenant_id,
        BankStatementLine.state == "matched",
        BankStatementLine.match_kind.in_(kinds + ("records",)),
    ):
        out.update(x for x in refs_of(k, r, d) if x[0] in kinds)
    return out


def _fee_close(diff: Decimal, total: Decimal) -> bool:
    return Decimal(0) < diff <= max(FEE_ABS, abs(total) * FEE_PCT)


def _near(a: date | None, b: date, days: int) -> bool:
    return a is not None and abs((a - b).days) <= days


class _Ctx:
    """Everything one round of suggestions compares against, read once."""

    def __init__(self, db: Session, tenant: Tenant, account: BankAccount, lines: list[BankStatementLine]):
        tid = tenant.id
        self.account = account
        dates = [ln.line_date for ln in lines] or [date.today()]
        lo, hi = min(dates) - timedelta(days=DAYS + 1), max(dates) + timedelta(days=DAYS + 1)
        self.taken = _taken(db, tid, RECORD_KINDS)
        self.payments = (
            db.query(StayPayment)
            .filter(
                StayPayment.tenant_id == tid,
                StayPayment.paid_on.between(lo, hi),
                StayPayment.method != "razorpay",
            )
            .all()
        )
        if account.kind != "cash":
            self.payments = [p for p in self.payments if p.method != "cash"]
        self.deposits = [
            d
            for d in db.query(StayDeposit).filter(
                StayDeposit.tenant_id == tid, or_(StayDeposit.method.is_(None), StayDeposit.method != "razorpay")
            )
            if (d.collected_on and lo <= d.collected_on <= hi) or (d.resolved_on and lo <= d.resolved_on <= hi)
        ]
        stay_ids = {p.stay_id for p in self.payments} | {d.stay_id for d in self.deposits}
        from app.models.guest import Guest

        self.guest_of = {
            sid: name
            for sid, name in db.query(Stay.id, Guest.name)
            .join(Guest, Guest.id == Stay.guest_id)
            .filter(Stay.tenant_id == tid, Stay.id.in_(stay_ids or {""}))
        }
        self.settlements = (
            db.query(RazorpaySettlement)
            .filter(RazorpaySettlement.tenant_id == tid, RazorpaySettlement.settled_on.between(lo, hi))
            .all()
        )
        self.bill_payments = (
            db.query(BillPayment)
            .filter(
                BillPayment.tenant_id == tid,
                BillPayment.status == "posted",
                BillPayment.bank_line_id.is_(None),
                BillPayment.paid_on.between(lo, hi),
            )
            .all()
        )
        self.vendor = dict(db.query(MoneyParty.id, MoneyParty.name).filter(MoneyParty.tenant_id == tid))
        from app.models.accounts_more import OtaPayout

        self.payouts = (
            db.query(OtaPayout)
            .filter(OtaPayout.tenant_id == tid, OtaPayout.status == "posted", OtaPayout.payout_date.between(lo, hi))
            .all()
        )
        self.open_bills = None  # read lazily (all_bills is the heavier read)
        self.db, self.tenant = db, tenant
        self.rules = (
            db.query(BankMatchRule)
            .filter(
                BankMatchRule.tenant_id == tid,
                BankMatchRule.is_active.is_(True),
                (BankMatchRule.bank_account_id.is_(None)) | (BankMatchRule.bank_account_id == account.id),
            )
            .order_by(BankMatchRule.position, BankMatchRule.created_at)
            .all()
        )
        self.account_names = dict(db.query(LedgerAccount.id, LedgerAccount.name).filter(LedgerAccount.tenant_id == tid))
        self.other_lines = (
            db.query(BankStatementLine)
            .filter(
                BankStatementLine.tenant_id == tid,
                BankStatementLine.bank_account_id != account.id,
                BankStatementLine.state == "matched",
                BankStatementLine.match_kind == "transfer",
                BankStatementLine.match_ref == account.id,
                BankStatementLine.line_date.between(lo, hi),
            )
            .all()
        )

    def bills(self, today: date) -> list[dict]:
        if self.open_bills is None:
            from app.services import payables

            self.open_bills = [
                r for r in payables.all_bills(self.db, self.tenant, today) if r["settle"] == "owed" and r["open"] > 0
            ]
        return self.open_bills


def rule_hit(rules: list[BankMatchRule], text: str, amount: Decimal) -> BankMatchRule | None:
    t = (text or "").lower()
    for r in rules:
        if r.direction == "in" and amount < 0 or r.direction == "out" and amount > 0:
            continue
        if r.contains.lower() in t:
            return r
    return None


def suggest(ctx: _Ctx, line: BankStatementLine, today: date) -> dict | None:
    amt = money(line.amount)
    text = description(line)
    hay = f"{text} {line.reference or ''}".lower()
    taken = ctx.taken
    if amt > 0:
        for s in ctx.settlements:
            if ("settlement", s.settlement_id) in taken:
                continue
            if money(s.amount) == amt and (_near(s.settled_on, line.line_date, SETTLE_DAYS) or (s.utr and s.utr.lower() in hay)):
                return {"kind": "settlement", "ref": s.settlement_id,
                        "label": f"Razorpay payout · {s.items} payments, ₹{money(s.fees):,.2f} fees"}
        for p in ctx.payments:
            if p.kind != "refund" and ("payment", p.id) not in taken and money(p.amount) == amt and _near(p.paid_on, line.line_date, DAYS):
                return {"kind": "payment", "ref": p.id, "label": f"Payment from {ctx.guest_of.get(p.stay_id) or 'a guest'}",
                        "stay_id": p.stay_id}
        for d in ctx.deposits:
            if ("deposit_in", d.id) not in taken and money(d.amount) == amt and _near(d.collected_on, line.line_date, DAYS):
                return {"kind": "deposit_in", "ref": d.id,
                        "label": f"Security deposit from {ctx.guest_of.get(d.stay_id) or 'a guest'}", "stay_id": d.stay_id}
        for o in ctx.payouts:
            if ("ota_payout", o.id) not in taken and money(o.net) == amt and _near(o.payout_date, line.line_date, SETTLE_DAYS):
                return {"kind": "records", "refs": [{"kind": "ota_payout", "ref": o.id}],
                        "label": f"{o.channel.replace('_', ' ').title()} payout{f' {o.reference}' if o.reference else ''}"}
        open_pay = [
            p for p in ctx.payments
            if p.kind != "refund" and ("payment", p.id) not in taken and _near(p.paid_on, line.line_date, DAYS)
        ]
        for p in open_pay:  # a guest payment less a bank charge
            if _fee_close(money(p.amount) - amt, money(p.amount)):
                fee = money(p.amount) - amt
                return {"kind": "records", "refs": [{"kind": "payment", "ref": p.id}], "fee": float(fee),
                        "label": f"Payment from {ctx.guest_of.get(p.stay_id) or 'a guest'}, less ₹{fee:,.2f} bank charge",
                        "stay_id": p.stay_id}
        combo = _combo(open_pay[:COMBO_POOL], amt)
        if combo:
            names = sorted({ctx.guest_of.get(p.stay_id) or "a guest" for p in combo})
            return {"kind": "records", "refs": [{"kind": "payment", "ref": p.id} for p in combo],
                    "label": f"{len(combo)} guest payments together ({', '.join(names[:3])})"}
    else:
        out = -amt
        for bp in ctx.bill_payments:
            if ("bill_payment", bp.id) not in taken and money(bp.amount) == out and _near(bp.paid_on, line.line_date, DAYS):
                return {"kind": "bill_payment", "ref": bp.id, "label": f"Paid {ctx.vendor.get(bp.party_id) or 'a vendor'}"}
        for p in ctx.payments:
            if p.kind == "refund" and ("payment", p.id) not in taken and money(p.amount) == out and _near(p.paid_on, line.line_date, DAYS):
                return {"kind": "payment", "ref": p.id, "label": f"Refund to {ctx.guest_of.get(p.stay_id) or 'a guest'}",
                        "stay_id": p.stay_id}
        for d in ctx.deposits:
            back = money(d.amount) - money(d.deducted)
            if d.status == "released" and ("deposit_out", d.id) not in taken and back == out and _near(d.resolved_on, line.line_date, DAYS):
                return {"kind": "deposit_out", "ref": d.id,
                        "label": f"Deposit given back to {ctx.guest_of.get(d.stay_id) or 'a guest'}", "stay_id": d.stay_id}
        bills = [r for r in ctx.bills(today) if Decimal(str(r["open"])) == out]
        if bills:
            r = bills[0]
            return {"kind": "pay_bill", "ref": f"{r['bill_type']}|{r['bill_ref']}", "amount": float(out),
                    "label": f"Pay {r['vendor'] or 'vendor'}: {r['label']}"}
        part = [
            r for r in ctx.bills(today)
            if r["vendor"] and len(r["vendor"]) >= 4 and r["vendor"].lower() in hay and Decimal(str(r["open"])) > out
        ]
        if part:  # part payment of a named vendor's oldest open bill
            r = sorted(part, key=lambda r: r["due_on"] or r["bill_date"])[0]
            return {"kind": "pay_bill", "ref": f"{r['bill_type']}|{r['bill_ref']}", "amount": float(out), "part": True,
                    "label": f"Part-pay {r['vendor']}: {r['label']} (₹{r['open']:,.2f} open)"}
    for o in ctx.other_lines:
        if money(o.amount) == -amt and ("transfer_pair", o.id) not in taken and _near(o.line_date, line.line_date, SETTLE_DAYS):
            return {"kind": "transfer_pair", "ref": o.id, "label": "Transfer between your accounts"}
    r = rule_hit(ctx.rules, text, amt)
    if r is not None:
        split = " split by nights" if r.split == "nights" else ""
        return {"kind": "account", "ref": r.account_id,
                "label": f"{ctx.account_names.get(r.account_id, 'Account')}{split} (your rule “{r.name}”)",
                "rule_id": r.id, "auto": r.auto, "split": r.split}
    return None


def _combo(pool: list, target: Decimal) -> list | None:
    """The fewest payments (2 to COMBO_MAX) that add up exactly to the line."""
    from itertools import combinations

    for n in range(2, COMBO_MAX + 1):
        for c in combinations(pool, n):
            if sum((money(p.amount) for p in c), Decimal(0)) == target:
                return list(c)
    return None


def suggest_all(db: Session, tenant: Tenant, account: BankAccount, lines: list[BankStatementLine], *, actor=None,
                today: date | None = None) -> dict:
    from app.core.tenant_tz import get_tenant_now

    today = today or get_tenant_now(tenant).date()
    lines = [ln for ln in lines if ln.state in OPEN_STATES and not ln.reconciliation_id]
    if not lines:
        return {"suggested": 0, "auto": 0}
    ctx = _Ctx(db, tenant, account, lines)
    n = auto = 0
    for ln in lines:
        s = suggest(ctx, ln, today)
        if s and s.get("auto"):
            _set_match(ln, "account", s["ref"], {"rule_id": s["rule_id"], "auto": True, "split": s.get("split")}, None)
            auto += 1
            continue
        ln.suggestion = s
        ln.state = "suggested" if s else "to_check"
        if s:
            for k, r in refs_of(s["kind"], s.get("ref"), {"refs": s.get("refs")}):
                if k in RECORD_KINDS:
                    ctx.taken.add((k, r))  # one record is offered to one line per round
        n += bool(s)
    db.flush()
    return {"suggested": n, "auto": auto}


def _set_match(ln: BankStatementLine, kind: str, ref: str, detail: dict | None, actor: str | None) -> None:
    ln.state, ln.match_kind, ln.match_ref, ln.match_detail = "matched", kind, ref, detail or {}
    ln.suggestion, ln.reason = None, None
    ln.matched_by, ln.matched_at = actor, datetime.now(UTC)


def _check_open(ln: BankStatementLine) -> None:
    if ln.reconciliation_id:
        raise HTTPException(status_code=409, detail="This line is in a reconciled month. Undo that month first.")


def get_line(db: Session, tenant_id: str, line_id: str) -> BankStatementLine:
    ln = db.query(BankStatementLine).filter(BankStatementLine.id == line_id, BankStatementLine.tenant_id == tenant_id).first()
    if ln is None:
        raise HTTPException(status_code=404, detail="Bank line not found")
    return ln


def match(db: Session, tenant: Tenant, actor: str | None, account: BankAccount, ln: BankStatementLine, body, today: date) -> None:
    """Confirm what a line is. ``body``: kind + ref (record id, ledger account id, bank account id), or kind pay_bill +
    bills [{bill_type, bill_ref, amount}] + optional TDS."""
    _check_open(ln)
    if ln.state == "matched":
        raise HTTPException(status_code=409, detail="This line is matched already. Undo it first.")
    amt = money(ln.amount)
    kind, ref = body.kind, body.ref
    detail: dict = {}
    if kind == "ota_payout":
        from app.schemas.banking import RecordRef

        kind, body = "records", body.model_copy(update={"refs": [RecordRef(kind="ota_payout", ref=ref or "")]})
    if kind in RECORD_KINDS and (kind, ref) in _taken(db, tenant.id, (kind,)):
        raise HTTPException(status_code=409, detail="That record is matched to another bank line already.")
    if kind == "records":
        ref, detail = _records(db, tenant, account, ln, body)
        _set_match(ln, "records", ref, detail, actor)
        db.flush()
        append_audit(
            db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_line_matched",
            target_type="bank_line", target_id=ln.id,
            payload={"kind": "records", "records": len(detail["refs"]), "amount": str(amt), "difference": detail.get("diff")},
        )
        return
    if kind == "payment":
        p = db.query(StayPayment).filter(StayPayment.id == ref, StayPayment.tenant_id == tenant.id).first()
        if p is None or money(p.amount) != abs(amt) or (p.kind == "refund") != (amt < 0):
            raise HTTPException(status_code=422, detail="That guest payment does not match this line's amount.")
        if p.method == "razorpay":
            raise HTTPException(status_code=422, detail="Razorpay payments reach the bank in a payout: match the payout.")
    elif kind in ("deposit_in", "deposit_out"):
        d = db.query(StayDeposit).filter(StayDeposit.id == ref, StayDeposit.tenant_id == tenant.id).first()
        want = money(d.amount) if d and kind == "deposit_in" else (money(d.amount) - money(d.deducted)) if d else None
        if d is None or want != abs(amt) or (kind == "deposit_in") != (amt > 0):
            raise HTTPException(status_code=422, detail="That deposit does not match this line.")
    elif kind == "settlement":
        s = db.query(RazorpaySettlement).filter(RazorpaySettlement.settlement_id == ref, RazorpaySettlement.tenant_id == tenant.id).first()
        if s is None or money(s.amount) != amt:
            raise HTTPException(status_code=422, detail="That Razorpay payout does not match this line's amount.")
        detail = {"tax": str(money(s.tax)), "fees": str(money(s.fees))}
    elif kind == "bill_payment":
        bp = db.query(BillPayment).filter(BillPayment.id == ref, BillPayment.tenant_id == tenant.id).first()
        if bp is None or bp.status != "posted" or money(bp.amount) != -amt or bp.bank_line_id:
            raise HTTPException(status_code=422, detail="That vendor payment does not match this line.")
        bp.bank_line_id, bp.account_id = ln.id, account.ledger_account_id
    elif kind == "pay_bill":
        from app.schemas.payables import PayIn
        from app.services import payables

        if amt >= 0:
            raise HTTPException(status_code=422, detail="Only money going out can pay a bill.")
        pay_in = PayIn(
            paid_on=ln.line_date,
            account_id=account.ledger_account_id,
            lines=body.bills,
            tds_amount=body.tds_amount or 0,
            tds_section=body.tds_section,
            reference=ln.reference,
        )
        if money(sum(b.amount for b in body.bills)) - money(pay_in.tds_amount) != -amt:
            raise HTTPException(status_code=422, detail="The bills paid, less TDS, must add up to this line.")
        bp = payables.pay(db, tenant, actor, pay_in, today, bank_line_id=ln.id)
        kind, ref, detail = "bill_payment", bp.id, {"created": True}
    elif kind == "account":
        led = db.query(LedgerAccount).filter(LedgerAccount.id == ref, LedgerAccount.tenant_id == tenant.id).first()
        if led is None or not led.is_active or led.id == account.ledger_account_id:
            raise HTTPException(status_code=422, detail="Pick another account from the chart.")
        if led.system_key and led.system_key.startswith(("income:", "clearing:", "advances", "deposits_held")):
            raise HTTPException(status_code=422, detail="Bookings post that account. Match the guest payment instead.")
        detail = {"note": (body.note or "")[:200] or None, "split": body.split}
    elif kind == "transfer":
        other = db.query(BankAccount).filter(BankAccount.id == ref, BankAccount.tenant_id == tenant.id).first()
        if other is None or other.id == account.id:
            raise HTTPException(status_code=422, detail="Pick the other account the money moved to or from.")
    elif kind == "transfer_pair":
        o = db.query(BankStatementLine).filter(BankStatementLine.id == ref, BankStatementLine.tenant_id == tenant.id).first()
        if o is None or o.match_kind != "transfer" or o.match_ref != account.id or money(o.amount) != -amt:
            raise HTTPException(status_code=422, detail="That is not the other side of this transfer.")
    else:
        raise HTTPException(status_code=422, detail="Unknown match.")
    _set_match(ln, kind, ref, detail, actor)
    db.flush()
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_line_matched",
        target_type="bank_line", target_id=ln.id, payload={"kind": kind, "amount": str(amt)},
    )


def exclude(db: Session, tenant: Tenant, actor: str | None, ln: BankStatementLine, reason: str) -> None:
    _check_open(ln)
    if ln.state == "matched":
        raise HTTPException(status_code=409, detail="Undo the match first.")
    ln.state, ln.reason, ln.suggestion = "excluded", reason[:200], None
    ln.matched_by, ln.matched_at = actor, datetime.now(UTC)
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_line_excluded",
        target_type="bank_line", target_id=ln.id, payload={"amount": str(money(ln.amount))},
    )


def undo(db: Session, tenant: Tenant, actor: str | None, account: BankAccount, ln: BankStatementLine, today: date) -> None:
    _check_open(ln)
    if ln.state not in ("matched", "excluded"):
        raise HTTPException(status_code=409, detail="This line is not matched.")
    was = ln.match_kind
    if ln.match_kind == "records":
        for k, r in refs_of("records", None, ln.match_detail):
            if k == "bill_payment":
                bp = db.get(BillPayment, r)
                if bp is not None and bp.bank_line_id == ln.id:
                    bp.bank_line_id = None
    if ln.match_kind == "bill_payment":
        bp = db.get(BillPayment, ln.match_ref)
        if bp is not None and (ln.match_detail or {}).get("created"):
            from app.services import payables

            if bp.status == "posted":
                payables.void_payment(db, tenant, actor, bp, "Bank match undone")
        elif bp is not None:
            bp.bank_line_id = None
    if ln.match_kind == "transfer":
        pair = (
            db.query(BankStatementLine)
            .filter(BankStatementLine.tenant_id == tenant.id, BankStatementLine.match_kind == "transfer_pair",
                    BankStatementLine.match_ref == ln.id)
            .first()
        )
        if pair is not None:
            raise HTTPException(status_code=409, detail="Undo the other side of this transfer first.")
    ln.state, ln.match_kind, ln.match_ref, ln.match_detail, ln.reason = "to_check", None, None, None, None
    ln.matched_by = ln.matched_at = None
    db.flush()
    suggest_all(db, tenant, account, [ln], today=today)
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_line_unmatched",
        target_type="bank_line", target_id=ln.id, payload={"kind": was},
    )


def record_amount(db: Session, tenant_id: str, kind: str, ref: str) -> tuple[Decimal, str]:
    """(signed amount the record moves through the bank, its words), or a 422."""
    from app.models.accounts_more import OtaPayout

    if kind == "payment":
        p = db.query(StayPayment).filter(StayPayment.id == ref, StayPayment.tenant_id == tenant_id).first()
        if p is None or p.method == "razorpay":
            raise HTTPException(status_code=422, detail="One of the guest payments cannot be matched here.")
        return (-money(p.amount) if p.kind == "refund" else money(p.amount)), "guest payment"
    if kind in ("deposit_in", "deposit_out"):
        d = db.query(StayDeposit).filter(StayDeposit.id == ref, StayDeposit.tenant_id == tenant_id).first()
        if d is None:
            raise HTTPException(status_code=422, detail="One of the deposits was not found.")
        return (money(d.amount) if kind == "deposit_in" else -(money(d.amount) - money(d.deducted))), "deposit"
    if kind == "settlement":
        s = db.query(RazorpaySettlement).filter(
            RazorpaySettlement.settlement_id == ref, RazorpaySettlement.tenant_id == tenant_id
        ).first()
        if s is None:
            raise HTTPException(status_code=422, detail="That Razorpay payout was not found.")
        return money(s.amount), "Razorpay payout"
    if kind == "bill_payment":
        bp = db.query(BillPayment).filter(BillPayment.id == ref, BillPayment.tenant_id == tenant_id).first()
        if bp is None or bp.status != "posted" or bp.bank_line_id:
            raise HTTPException(status_code=422, detail="One of the vendor payments cannot be matched here.")
        return -money(bp.amount), "vendor payment"
    if kind == "ota_payout":
        o = db.query(OtaPayout).filter(OtaPayout.id == ref, OtaPayout.tenant_id == tenant_id).first()
        if o is None or o.status != "posted":
            raise HTTPException(status_code=422, detail="That OTA payout was not found.")
        return money(o.net), "OTA payout"
    raise HTTPException(status_code=422, detail="Unknown record.")


def _records(db: Session, tenant: Tenant, account: BankAccount, ln: BankStatementLine, body) -> tuple[str, dict]:
    from app.services import ledger_chart

    if not body.refs:
        raise HTTPException(status_code=422, detail="Pick what this line is made of.")
    pairs = [(r.kind, r.ref) for r in body.refs]
    if len(set(pairs)) != len(pairs):
        raise HTTPException(status_code=422, detail="A record appears twice.")
    taken = _taken(db, tenant.id, {k for k, _ in pairs})
    if any(p in taken for p in pairs):
        raise HTTPException(status_code=409, detail="One of these is matched to another bank line already.")
    refs, total = [], Decimal(0)
    for k, r in pairs:
        a, _words = record_amount(db, tenant.id, k, r)
        refs.append({"kind": k, "ref": r, "amount": str(a)})
        total += a
    amt = money(ln.amount)
    diff = amt - total  # what the bank did beyond the records (a fee is negative)
    detail: dict = {"refs": refs}
    if diff:
        if body.fee_account_id:
            led = db.query(LedgerAccount).filter(LedgerAccount.id == body.fee_account_id, LedgerAccount.tenant_id == tenant.id).first()
            if led is None or not led.is_active or led.group_key in ("bank", "cash"):
                raise HTTPException(status_code=422, detail="Pick the account for the difference.")
            key = f"id:{led.id}"
        elif diff < 0 and _fee_close(-diff, total):
            key = "charges:bank"
        elif 0 < diff <= Decimal("10"):
            key = "other:rounding"
        else:
            raise HTTPException(
                status_code=422,
                detail=f"These come to ₹{total:,.2f} but the line is ₹{amt:,.2f}. Pick an account for the ₹{abs(diff):,.2f} difference.",
            )
        if abs(diff) > max(FEE_ABS, abs(total) * Decimal("0.10")):
            raise HTTPException(status_code=422, detail="The line and these records are too far apart to be one match.")
        ledger_chart.ensure(db, tenant, key, ledger_chart.accounts_by_key(db, tenant.id)) if not key.startswith("id:") else None
        detail.update(diff=str(diff), diff_key=key)
    for k, r in pairs:
        if k == "bill_payment":
            bp = db.get(BillPayment, r)
            bp.bank_line_id, bp.account_id = ln.id, account.ledger_account_id
    return (pairs[0][1] if len(pairs) == 1 else f"{len(pairs)} records"), detail


# ── Rules ────────────────────────────────────────────────────────────────────────────────────────────────────────────


def rule_out(r: BankMatchRule, names: dict) -> dict:
    return {
        "id": r.id, "name": r.name, "contains": r.contains, "direction": r.direction, "account_id": r.account_id,
        "account": names.get(r.account_id), "auto": r.auto, "bank_account_id": r.bank_account_id, "is_active": r.is_active,
        "position": r.position, "split": r.split,
    }


def save_rule(db: Session, tenant: Tenant, actor: str | None, body, rule: BankMatchRule | None = None) -> BankMatchRule:
    led = db.query(LedgerAccount).filter(LedgerAccount.id == body.account_id, LedgerAccount.tenant_id == tenant.id).first()
    if led is None or not led.is_active or led.group_key == "bank":
        raise HTTPException(status_code=422, detail="Pick the account these lines go to.")
    if body.bank_account_id:
        from app.services.bank_import import get_account

        get_account(db, tenant.id, body.bank_account_id)
    r = rule or BankMatchRule(tenant_id=tenant.id, created_by=actor)
    for k in ("name", "contains", "direction", "account_id", "auto", "bank_account_id", "split"):
        setattr(r, k, getattr(body, k))
    if rule is None:
        r.position = (db.query(BankMatchRule).filter(BankMatchRule.tenant_id == tenant.id).count()) + 1
        db.add(r)
    db.flush()
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_rule_saved",
        target_type="bank_rule", target_id=r.id, payload={"auto": r.auto, "direction": r.direction},
    )
    return r


def run_rules(db: Session, tenant: Tenant, actor: str | None, account: BankAccount, today: date) -> dict:
    lines = (
        db.query(BankStatementLine)
        .filter(BankStatementLine.tenant_id == tenant.id, BankStatementLine.bank_account_id == account.id,
                BankStatementLine.state.in_(OPEN_STATES), BankStatementLine.reconciliation_id.is_(None))
        .all()
    )
    return suggest_all(db, tenant, account, lines, actor=actor, today=today)


# ── Reading lines ────────────────────────────────────────────────────────────────────────────────────────────────────


def line_out(ln: BankStatementLine, names: dict) -> dict:
    return {
        "id": ln.id,
        "date": ln.line_date.isoformat(),
        "description": description(ln),
        "reference": ln.reference,
        "amount": float(money(ln.amount)),
        "balance": float(money(ln.balance)) if ln.balance is not None else None,
        "state": ln.state,
        "match_kind": ln.match_kind,
        "match_ref": ln.match_ref,
        "match_label": _label(ln, names),
        "suggestion": ln.suggestion,
        "reason": ln.reason,
        "locked": bool(ln.reconciliation_id),
    }


def _label(ln: BankStatementLine, names: dict) -> str | None:
    k = ln.match_kind
    if not k:
        return ln.reason
    if k == "account":
        return (names.get(ln.match_ref) or "Account") + (" (split by nights)" if (ln.match_detail or {}).get("split") else "")
    if k == "records":
        d = ln.match_detail or {}
        kinds = {r["kind"] for r in d.get("refs") or []}
        what = ("OTA payout" if kinds == {"ota_payout"} else f"{len(d.get('refs') or [])} guest payments"
                if kinds == {"payment"} and len(d.get("refs") or []) > 1 else "Guest payment" if kinds == {"payment"}
                else f"{len(d.get('refs') or [])} records")
        diff = Decimal(str(d.get("diff") or 0))
        return what + (f", less ₹{-diff:,.2f} bank charge" if diff < 0 else f", plus ₹{diff:,.2f}" if diff > 0 else "")
    return {
        "payment": "Guest payment", "deposit_in": "Security deposit taken", "deposit_out": "Security deposit given back",
        "settlement": "Razorpay payout", "bill_payment": "Vendor payment", "transfer": "Transfer between accounts",
        "transfer_pair": "Transfer between accounts",
    }.get(k, k)


def posts_entry(ln: BankStatementLine, bank_name: str, names: dict, keys: dict, itc: bool, tax: Decimal | None = None) -> dict:
    """The entry the books will post for this line as rows {account, debit, credit} (the match drawer's table), plus a
    note. ``keys``: system key -> account name. Guest payments, deposits and vendor payments post through their own
    record; the rows show that record's entry with this bank."""
    amt = money(ln.amount)
    a = abs(amt)
    k = ln.match_kind or (ln.suggestion or {}).get("kind")
    ref = ln.match_ref or (ln.suggestion or {}).get("ref")
    bank = {"account": bank_name, "debit": float(a) if amt > 0 else None, "credit": float(a) if amt < 0 else None}

    def other(name):
        return {"account": name, "debit": float(a) if amt < 0 else None, "credit": float(a) if amt > 0 else None}

    note = None
    if k == "payment":
        rows = [bank, other(keys.get("advances", "Money received in advance"))]
        note = "The guest payment's own entry, now in this bank instead of the default one."
    elif k in ("deposit_in", "deposit_out"):
        rows = [bank, other(keys.get("deposits_held", "Security deposits held"))]
    elif k == "settlement":
        clearing = keys.get("clearing:razorpay", "Razorpay clearing")
        rows = [bank, other(clearing)]
        t = money(tax if tax is not None else Decimal(str((ln.match_detail or {}).get("tax") or 0)))
        if itc and t:
            rows += [{"account": keys.get("tax:input_gst", "Input GST"), "debit": float(t), "credit": None},
                     {"account": clearing, "debit": None, "credit": float(t)}]
        note = "Razorpay's real fee is already in each booking's P&L; this moves the payout from Razorpay to the bank."
    elif k in ("bill_payment", "pay_bill"):
        rows = [bank, other(keys.get("payable:vendors", "Vendors we owe"))]
        note = "Any TDS held back is credited to TDS payable on the same entry."
    elif k == "account":
        rows = [bank, other(names.get(ref) or "The account picked")]
    elif k == "transfer":
        rows = [bank, other("The other bank account")]
    elif k == "transfer_pair":
        return {"rows": [], "note": "Nothing new: the other side of this transfer posted it."}
    elif k == "records":
        d = ln.match_detail if ln.match_kind == "records" else {
            "refs": (ln.suggestion or {}).get("refs") or [],
            "diff": str(-Decimal(str((ln.suggestion or {}).get("fee") or 0))),
        }
        diff = money(Decimal(str(d.get("diff") or 0)))
        recs = a - diff if amt > 0 else a + diff  # what the records themselves move
        kinds = {r["kind"] for r in d.get("refs") or []}
        other_name = (keys.get("advances", "Money received in advance") if kinds <= {"payment"}
                      else keys.get("clearing:ota", "OTA: collected, not paid out") if kinds == {"ota_payout"}
                      else "The records' own accounts")
        if amt > 0:
            rows = [{"account": bank_name, "debit": float(recs), "credit": None},
                    {"account": other_name, "debit": None, "credit": float(recs)}]
        else:
            rows = [{"account": other_name, "debit": float(recs), "credit": None},
                    {"account": bank_name, "debit": None, "credit": float(recs)}]
        if diff:
            fee_name = names.get((d.get("diff_key") or "")[3:]) if (d.get("diff_key") or "").startswith("id:") else \
                keys.get(d.get("diff_key") or "charges:bank", "Bank charges")
            rows += ([{"account": fee_name, "debit": float(-diff), "credit": None},
                      {"account": bank_name, "debit": None, "credit": float(-diff)}] if diff < 0 else
                     [{"account": bank_name, "debit": float(diff), "credit": None},
                      {"account": fee_name, "debit": None, "credit": float(diff)}])
        note = "Each record posts its own entry with this bank; the difference is the bank's own line."
    else:
        return {"rows": [], "note": "Nothing is posted until the line is matched."}
    rows = [r for r in rows if r["debit"] or r["credit"]]
    d = sum((r["debit"] or 0) for r in rows)
    c = sum((r["credit"] or 0) for r in rows)
    return {"rows": rows, "debit": round(d, 2), "credit": round(c, 2), "balanced": abs(d - c) < 0.005, "note": note}
