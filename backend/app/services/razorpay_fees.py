"""Real Razorpay fees and payouts (plan Phase 4, owner 15 Dec 2026: no manual work where a connector can do it).

Each day Razorpay's settlement report lists what it paid out to the client's bank and, per guest payment, the fee and
GST on the fee it kept. HAIP reads it with the client's own Razorpay keys (the same ones the payment links use):
- ``payment_fees``: one row per guest payment (StayPayment.external_id = the Razorpay payment id). accounts_pnl then
  uses the real fee instead of the estimate %, so booking P&L and the books show what Razorpay actually charged.
- ``razorpay_settlements``: one row per payout (net amount, fees, GST, UTR). services/bank_matching suggests it for
  the bank line of that amount, which clears "Razorpay clearing" to the bank.

Read-only on Razorpay. Runs in Celery (accounts.razorpay_fees_all at 05:20 IST -> accounts.razorpay_fees_tenant), never
inside a request; idempotent (rows upserted by id).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import structlog
from sqlalchemy.orm import Session

from app.adapters.payments import razorpay as rzp
from app.core.tenant_tz import get_tz
from app.models.payables import PaymentFee, RazorpaySettlement
from app.models.stay_finance import StayPayment
from app.models.tenant import Tenant

log = structlog.get_logger()

FIRST_RUN_DAYS = 60
DAILY_DAYS = 7
P = Decimal(100)


def _inr(paise) -> Decimal:
    return (Decimal(int(paise or 0)) / P).quantize(Decimal("0.01"))


def sync(db: Session, tenant: Tenant, today: date, *, keys: tuple[str, str] | None = None, fetch=None) -> dict:
    from app.services.payment_reconcile_service import _keys

    keys = keys or _keys(db, tenant.id)
    if keys is None:
        return {"status": "not_connected"}
    fetch = fetch or rzp.settlement_recon
    first = db.query(RazorpaySettlement.id).filter(RazorpaySettlement.tenant_id == tenant.id).first() is None
    days = FIRST_RUN_DAYS if first else DAILY_DAYS
    tz = get_tz(tenant)
    items: list[dict] = []
    for n in range(days, -1, -1):
        d = today - timedelta(days=n)
        skip = 0
        while True:
            try:
                page = fetch(keys[0], keys[1], d.year, d.month, d.day, skip=skip)
            except rzp.RazorpayError as exc:
                log.info("razorpay_fees_fetch_failed", tenant_id=tenant.id, error=str(exc)[:120])
                return {"status": "error", "reason": str(exc)[:200]}
            items += page
            if len(page) < 1000:
                break
            skip += len(page)

    by_settlement: dict[str, dict] = defaultdict(lambda: {"amount": 0, "fees": 0, "tax": 0, "items": 0})
    pay_items: dict[str, dict] = {}
    for it in items:
        sid = it.get("settlement_id")
        if not sid:
            continue
        s = by_settlement[sid]
        s["amount"] += int(it.get("credit") or 0) - int(it.get("debit") or 0)
        s["fees"] += int(it.get("fee") or 0)
        s["tax"] += int(it.get("tax") or 0)
        s["items"] += 1
        s["utr"] = it.get("settlement_utr") or s.get("utr")
        if it.get("settled_at"):
            s["on"] = datetime.fromtimestamp(int(it["settled_at"]), UTC).astimezone(tz).date()
        ent = it.get("entity_id") or ""
        if it.get("type") == "payment" and ent.startswith("pay_"):
            pay_items[ent] = it

    existing = {
        s.settlement_id: s
        for s in db.query(RazorpaySettlement).filter(
            RazorpaySettlement.tenant_id == tenant.id, RazorpaySettlement.settlement_id.in_(list(by_settlement) or [""])
        )
    }
    for sid, v in by_settlement.items():
        row = existing.get(sid) or RazorpaySettlement(tenant_id=tenant.id, settlement_id=sid)
        row.utr, row.settled_on = v.get("utr"), v.get("on")
        row.amount, row.fees, row.tax, row.items = _inr(v["amount"]), _inr(v["fees"]), _inr(v["tax"]), v["items"]
        db.add(row)

    matched = 0
    if pay_items:
        pays = {
            ext: pid
            for pid, ext in db.query(StayPayment.id, StayPayment.external_id).filter(
                StayPayment.tenant_id == tenant.id, StayPayment.external_id.in_(list(pay_items))
            )
        }
        fees = {
            f.stay_payment_id: f
            for f in db.query(PaymentFee).filter(
                PaymentFee.tenant_id == tenant.id, PaymentFee.stay_payment_id.in_(list(pays.values()) or [""])
            )
        }
        for ext, it in pay_items.items():
            pid = pays.get(ext)
            if pid is None:
                continue
            f = fees.get(pid) or PaymentFee(tenant_id=tenant.id, stay_payment_id=pid)
            f.fee, f.tax = _inr(it.get("fee")), _inr(it.get("tax"))
            f.settlement_id = it.get("settlement_id")
            f.settled_on = by_settlement[it["settlement_id"]].get("on")
            db.add(f)
            matched += 1
    db.flush()
    log.info("razorpay_fees_synced", tenant_id=tenant.id, settlements=len(by_settlement), payments=matched)
    return {"status": "ok", "settlements": len(by_settlement), "payments": matched}
