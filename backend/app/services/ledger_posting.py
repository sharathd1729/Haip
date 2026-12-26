"""THE posting rules: what each HAIP record puts in the books. One function per record kind; nothing else decides an entry.

Amounts come from the same code as the P&L (services/accounts_pnl.py: the streams, the GST rate per booking, the client's
month rule, the ITC switch, the estimated fees), so the two can be compared line for line (ledger_reports.difference).

| Source (source_type)               | Entry                                                                                 |
|------------------------------------|---------------------------------------------------------------------------------------|
| Guest payment (payment)            | Dr Bank / Cash / Razorpay: paid, not settled · Cr Money received in advance            |
| Refund (payment, kind refund)      | the mirror of a payment                                                               |
| Booking in a month (booking_month) | Dr Money received in advance (gross) · Cr income per stream (without GST) · Cr Output  |
|                                    | GST; Dr estimated commission · Cr Costs accrued; Dr estimated gateway fee · Cr Razorpay|
|                                    | clearing; Dr each bill category · Cr Bills waiting for their booking                   |
| Bill on a booking (bill)           | Dr Bills waiting for their booking (+ Dr Input GST with ITC) · Cr SETTLED BY (below)   |
| Bill on a unit, no booking (bill)  | Dr the bill's category (+ Dr Input GST with ITC) · Cr SETTLED BY                       |
| Overhead in a month (overhead)     | Dr the overhead's category (+ Dr Input GST with ITC) · Cr SETTLED BY                   |
|   SETTLED BY (the cost's settle)   | paid: the account it was paid from · owed: Vendors we owe · not recorded: Paid from:   |
|                                    | not recorded (every cost before Phase 3)                                               |
| Bill payment (bill_payment)        | Dr Vendors we owe (what it pays off) · Cr the account paid from · Cr TDS payable (TDS) |
| Meta ad spend in a month (meta_ads)| Dr Meta ads · Cr Costs accrued                                                        |
| Security deposit taken (deposit_in)| Dr Bank / Cash · Cr Security deposits held (never income)                              |
| Deposit given back (deposit_out)   | Dr Security deposits held · Cr Bank / Cash (only the part given back)                  |

NOT posted (owner, 15 Dec 2026: "leave it for now"): money kept from a cancelled booking (it stays in "Money received in
advance") and the part of a deposit kept for damage or forfeited (it stays in "Security deposits held"). Both are listed
on the screen (ledger_reports.to_check) so nobody mistakes them for errors.

When a booking's income counts follows AccountsSettings.basis; an entry dated after today waits until that day. Books
start on the 1st of a month (``start_on``); nothing dated before it is posted (opening balances carry it).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.account_expense import AccountExpense
from app.models.ad_metrics import AdMetric
from app.models.ops_files import OpsExpense, OpsFile
from app.models.property import Stay
from app.models.stay_finance import StayDeposit, StayPayment
from app.models.tenant import Tenant
from app.services import accounts_pnl as pnl
from app.services.ledger_service import Spec, money

SOURCES = (
    "payment", "booking_month", "bill", "overhead", "meta_ads", "deposit_in", "deposit_out", "bill_payment", "bank_line",
    "petty_voucher", "petty_count", "ota_payout", "guest_compensation",
)
METHOD_ACCOUNT = {"cash": "cash", "razorpay": "clearing:razorpay", "netting": "clearing:netting"}


def method_account(method: str | None) -> str:
    return METHOD_ACCOUNT.get((method or "").lower(), "bank:default")


def _journal(account_key: str) -> str:
    return "CSH" if account_key == "cash" else "BNK"


def _months(first: date, last: date):
    cur = first.replace(day=1)
    while cur <= last:
        yield cur, pnl._month_end(cur)
        cur = pnl._month_end(cur) + timedelta(days=1)


def _ym(d: date) -> str:
    return d.strftime("%Y-%m")


def expected(db: Session, tenant: Tenant, start_on: date, today: date) -> dict[tuple[str, str], Spec]:
    cfg = pnl.settings(tenant)
    out: dict[tuple[str, str], Spec] = {}
    stays = _stays(db, tenant.id, start_on)
    banks = matched_banks(db, tenant.id)
    for spec in payments(db, tenant.id, start_on, today, stays, banks):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in deposits(db, tenant.id, start_on, today, stays, banks):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in booking_months(db, tenant, cfg, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in bills(db, tenant.id, cfg, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in overheads(db, tenant.id, cfg, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in meta_ads(db, tenant.id, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in bill_payments(db, tenant.id, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in bank_lines(db, tenant.id, cfg, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in petty(db, tenant.id, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in ota_payouts(db, tenant.id, cfg, start_on, today, banks):
        out[(spec.source_type, spec.source_id)] = spec
    for spec in guest_compensations(db, tenant.id, start_on, today):
        out[(spec.source_type, spec.source_id)] = spec
    return out


def compensation_spec(comp, stay, on_date: date) -> Spec:
    """A manager-approved guest compensation (goodwill): Dr Guest compensation / Cr Guest refunds payable, tagged with the
    unit and the booking. The one place its entry is built: approving posts it and ``expected`` re-derives it, so sync
    never reverses it."""
    amount = Decimal(comp.amount_paise) / Decimal(100)
    spec = Spec("guest_compensation", comp.id, "SAL", on_date, f"Guest compensation ({comp.kind})")
    spec.add("other:compensation", amount, property_id=stay.property_id, stay_id=stay.id)
    spec.add("payable:guest_refunds", -amount, property_id=stay.property_id, stay_id=stay.id)
    return spec


def local_date(db: Session, tenant_id: str, moment) -> date:
    """The workspace's calendar day of a moment (the day an approval is booked on)."""
    from datetime import UTC

    from app.services import roster_service

    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(roster_service.tenant_tz(db, tenant_id)).date()


def guest_compensations(db: Session, tenant_id: str, start_on: date, today: date) -> list[Spec]:
    """Posted compensations approved in [start_on, today]."""
    from app.models.ops_files import GuestCompensation

    rows = db.query(GuestCompensation).filter(
        GuestCompensation.tenant_id == tenant_id,
        GuestCompensation.status == "posted",
        GuestCompensation.approved_at.isnot(None),
    ).all()
    stays = {s.id: s for s in db.query(Stay).filter(Stay.tenant_id == tenant_id, Stay.id.in_([c.stay_id for c in rows] or ["-"]))}
    out = []
    for c in rows:
        on = local_date(db, tenant_id, c.approved_at)
        if c.stay_id in stays and start_on <= on <= today:
            out.append(compensation_spec(c, stays[c.stay_id], on))
    return out


def petty(db: Session, tenant_id: str, start_on: date, today: date) -> list[Spec]:
    """Petty cash: a top-up moves money into the float; a count's difference is cash short or over. Spends post through
    the bill or running cost they became when approved (services/petty_cash.py)."""
    from app.models.accounts_more import PettyCount, PettyFloat, PettyVoucher

    floats = {f.id: f for f in db.query(PettyFloat).filter(PettyFloat.tenant_id == tenant_id)}
    out = []
    for v in db.query(PettyVoucher).filter(
        PettyVoucher.tenant_id == tenant_id, PettyVoucher.direction == "in", PettyVoucher.status == "approved",
        PettyVoucher.voucher_date >= start_on, PettyVoucher.voucher_date <= today,
    ):
        f = floats.get(v.float_id)
        if f is None or not v.from_account_id:
            continue
        spec = Spec("petty_voucher", v.id, "CSH", v.voucher_date, f"Top-up {f.name} ({v.number})"[:120])
        spec.add(f"id:{f.ledger_account_id}", money(v.amount))
        spec.add(f"id:{v.from_account_id}", -money(v.amount))
        out.append(spec)
    for c in db.query(PettyCount).filter(
        PettyCount.tenant_id == tenant_id, PettyCount.counted_on >= start_on, PettyCount.counted_on <= today
    ):
        f = floats.get(c.float_id)
        if f is None or not money(c.difference):
            continue
        spec = Spec("petty_count", c.id, "CSH", c.counted_on, f"Cash count {f.name}"[:120])
        spec.add(f"id:{f.ledger_account_id}", money(c.difference))
        spec.add("other:cash_difference", -money(c.difference))
        out.append(spec)
    return out


def ota_payouts(db: Session, tenant_id: str, cfg, start_on: date, today: date, banks: dict) -> list[Spec]:
    """An OTA payout is the guests' payment for those bookings, arriving through the OTA (the booking months already
    took the revenue against "Money received in advance"): Dr the bank (net; the matched bank once matched on a
    statement) + TDS 194-O and TCS receivable + the commission as booked (Costs accrued carries the estimates the
    booking months posted; GST on it is claimed only with ITC) / Cr Money received in advance (gross, per booking)."""
    from app.models.accounts_more import OtaPayout, OtaPayoutLine
    from app.models.property import Stay as _Stay

    rows = db.query(OtaPayout).filter(
        OtaPayout.tenant_id == tenant_id, OtaPayout.status == "posted",
        OtaPayout.payout_date >= start_on, OtaPayout.payout_date <= today,
    ).all()
    if not rows:
        return []
    lines: dict[str, list] = defaultdict(list)
    for ln in db.query(OtaPayoutLine).filter(OtaPayoutLine.payout_id.in_([o.id for o in rows])):
        lines[ln.payout_id].append(ln)
    stay_ids = {ln.stay_id for ls in lines.values() for ln in ls if ln.stay_id}
    props = dict(db.query(_Stay.id, _Stay.property_id).filter(_Stay.tenant_id == tenant_id, _Stay.id.in_(stay_ids or {""})))
    out = []
    for o in rows:
        bank = banks.get(("ota_payout", o.id)) or (f"id:{o.account_id}" if o.account_id else "bank:default")
        spec = Spec("ota_payout", o.id, "BNK", o.payout_date, f"{o.channel.replace('_', ' ').title()} payout"[:120])
        commission = money(o.commission) + money(o.other)
        gst = money(o.commission_gst)
        spec.add(bank, money(o.net))
        spec.add("tax:tds_receivable", money(o.tds))
        spec.add("tax:tcs_receivable", money(o.tcs))
        if cfg.claims_itc:
            spec.add("accrued", commission)
            spec.add("tax:input_gst", gst)
        else:
            spec.add("accrued", commission + gst)
        for ln in lines.get(o.id, []):
            spec.add("advances", -money(ln.gross), property_id=props.get(ln.stay_id), stay_id=ln.stay_id)
        out.append(spec)
    return out


def matched_banks(db: Session, tenant_id: str) -> dict[tuple[str, str], str]:
    """(payment | deposit_in | deposit_out, record id) -> the bank it was matched to on a statement (Phase 4): the
    guest money then posts to that bank's ledger account instead of the default one."""
    from app.models.banking import BankAccount, BankStatementLine
    from app.services.bank_matching import refs_of

    out = {}
    for k, ref, detail, led in (
        db.query(BankStatementLine.match_kind, BankStatementLine.match_ref, BankStatementLine.match_detail,
                 BankAccount.ledger_account_id)
        .join(BankAccount, BankAccount.id == BankStatementLine.bank_account_id)
        .filter(
            BankStatementLine.tenant_id == tenant_id,
            BankStatementLine.state == "matched",
            BankStatementLine.match_kind.in_(("payment", "deposit_in", "deposit_out", "records")),
        )
    ):
        for rk, rr in refs_of(k, ref, detail):
            if rk in ("payment", "deposit_in", "deposit_out", "ota_payout"):
                out[(rk, rr)] = f"id:{led}"
    return out


def _banked(acct: str, banks: dict, kind: str, ref: str) -> str:
    return acct if acct == "clearing:razorpay" else banks.get((kind, ref), acct)


def _stays(db: Session, tenant_id: str, start_on: date) -> dict[str, tuple[str, str]]:
    """stay id -> (property id, status), for every booking with a payment or deposit on or after the start."""
    paid = db.query(StayPayment.stay_id).filter(StayPayment.tenant_id == tenant_id, StayPayment.paid_on >= start_on)
    dep = db.query(StayDeposit.stay_id).filter(StayDeposit.tenant_id == tenant_id)
    return {
        sid: (prop, status)
        for sid, prop, status in db.query(Stay.id, Stay.property_id, Stay.status).filter(
            Stay.tenant_id == tenant_id, or_(Stay.id.in_(paid), Stay.id.in_(dep))
        )
    }


# ── Money in and out ─────────────────────────────────────────────────────────────────────────────────────────────────


def payments(db: Session, tenant_id: str, start_on: date, today: date, stays: dict, banks: dict | None = None) -> list[Spec]:
    out = []
    for p in db.query(StayPayment).filter(
        StayPayment.tenant_id == tenant_id, StayPayment.paid_on >= start_on, StayPayment.paid_on <= today
    ):
        prop = (stays.get(p.stay_id) or (None, None))[0]
        acct = _banked(method_account(p.method), banks or {}, "payment", p.id)
        refund = p.kind == "refund"
        spec = Spec("payment", p.id, _journal(acct), p.paid_on, "Refund to guest" if refund else "Payment from guest")
        amt = money(p.amount) * (-1 if refund else 1)
        spec.add(acct, amt, property_id=prop, stay_id=p.stay_id)
        spec.add("advances", -amt, property_id=prop, stay_id=p.stay_id)
        out.append(spec)
    return out


def deposits(db: Session, tenant_id: str, start_on: date, today: date, stays: dict, banks: dict | None = None) -> list[Spec]:
    out = []
    for d in db.query(StayDeposit).filter(
        StayDeposit.tenant_id == tenant_id, StayDeposit.status.in_(("held", "released", "forfeited"))
    ):
        prop = (stays.get(d.stay_id) or (None, None))[0]
        acct = _banked(method_account(d.method), banks or {}, "deposit_in", d.id)
        taken = d.collected_on or (d.created_at.date() if d.created_at else None)
        if taken and start_on <= taken <= today:
            spec = Spec("deposit_in", d.id, _journal(acct), taken, "Security deposit taken")
            spec.add(acct, d.amount, property_id=prop, stay_id=d.stay_id)
            spec.add("deposits_held", -money(d.amount), property_id=prop, stay_id=d.stay_id)
            out.append(spec)
        back = money(d.amount) - money(d.deducted)
        given = d.resolved_on or (d.updated_at.date() if d.updated_at else None)
        if d.status == "released" and back > 0 and given and start_on <= given <= today:
            back_acct = _banked(method_account(d.method), banks or {}, "deposit_out", d.id)
            spec = Spec("deposit_out", d.id, _journal(back_acct), given, "Security deposit given back")
            spec.add("deposits_held", back, property_id=prop, stay_id=d.stay_id)
            spec.add(back_acct, -back, property_id=prop, stay_id=d.stay_id)
            out.append(spec)
    return out


# ── Bookings: income, GST, estimated fees and bills, month by month ────────────────────────────────────────────────


def _entry_day(cfg, b, ms: date, me: date) -> date:
    s = b.stay
    if cfg.basis == "nights":
        if s.check_out <= s.check_in:
            return s.check_in
        return max(ms, min(me, s.check_out - timedelta(days=1)))
    if cfg.basis == "payment":
        days = [p.paid_on for p in b.payments if ms <= p.paid_on <= me]
        days += [pnl._bill_day(e) for e in b.bills if ms <= pnl._bill_day(e) <= me]
        return max(days) if days else me
    return s.check_in


def _booking_ids(db: Session, tenant_id: str, start_on: date) -> list[str]:
    paid = db.query(StayPayment.stay_id).filter(StayPayment.tenant_id == tenant_id, StayPayment.paid_on >= start_on)
    billed = (
        db.query(OpsFile.stay_id)
        .join(OpsExpense, OpsExpense.file_id == OpsFile.id)
        .filter(OpsFile.tenant_id == tenant_id, OpsExpense.tenant_id == tenant_id)
    )
    return [
        sid
        for (sid,) in db.query(Stay.id).filter(
            Stay.tenant_id == tenant_id,
            Stay.status != "cancelled",
            or_(Stay.check_out >= start_on, Stay.id.in_(paid), Stay.id.in_(billed)),
        )
    ]


def booking_months(db: Session, tenant: Tenant, cfg, start_on: date, today: date) -> list[Spec]:
    ids = _booking_ids(db, tenant.id, start_on)
    if not ids:
        return []
    data = pnl._load(db, tenant, start_on, today, stay_ids=ids)
    out = []
    for b in data.bookings.values():
        s = b.stay
        first = max(start_on, min([s.check_in] + [p.paid_on for p in b.payments] + [pnl._bill_day(e) for e in b.bills]))
        last = min(today, max([s.check_out] + [p.paid_on for p in b.payments] + [pnl._bill_day(e) for e in b.bills]))
        for ms, me in _months(first, last):
            res = pnl.booking_result(data, b, ms, me)
            if res["share"] == 0 and res["bill_count"] == 0:
                continue
            on = _entry_day(cfg, b, ms, me)
            if on < start_on or on > today:
                continue
            spec = booking_month_spec(b, res, ms, on)
            if spec.clean():
                out.append(spec)
    return out


def booking_month_spec(b, res: dict, ms: date, on: date) -> Spec:
    s = b.stay
    tags = {"property_id": s.property_id, "stay_id": s.id}
    spec = Spec("booking_month", f"{s.id}:{_ym(ms)}", "SAL", on, f"Booking {s.check_in:%d %b} to {s.check_out:%d %b}")
    nets: dict[str, Decimal] = defaultdict(Decimal)
    gross = Decimal(0)
    for ln in res["lines"]:
        nets[ln["stream"]] += ln["net"]
        gross += ln["gross"]
    gross_r = money(gross)
    net_r = Decimal(0)
    for stream, net in nets.items():
        spec.add(f"income:{stream}", -money(net), **tags)
        net_r += money(net)
    spec.add("tax:output_gst", -(gross_r - net_r), **tags)
    spec.add("advances", gross_r, **tags)
    if res["commission"]:
        spec.add("fee:commission", res["commission"], **tags)
        spec.add("accrued", -money(res["commission"]), **tags)
    if res["gateway"]:
        spec.add("fee:gateway", res["gateway"], **tags)
        spec.add("clearing:razorpay", -money(res["gateway"]), **tags)
    waiting = Decimal(0)
    for cat, cost in res["bills_by_category"].items():
        spec.add(f"bill:{cat}", cost, **tags)
        waiting += money(cost)
    spec.add("bills_pending", -waiting, **tags)
    return spec


# ── Costs ──────────────────────────────────────────────────────────────────────────────────────────────────────────


def settled_by(e) -> str:
    """Where a cost's money came from (models/payables.py): the account it was paid from, the vendor (owed), or not
    recorded."""
    if e.settle == "paid" and e.paid_from_account_id:
        return f"id:{e.paid_from_account_id}"
    if e.settle == "owed":
        return "payable:vendors"
    return "paid_unrecorded"


def _cost_lines(spec: Spec, debit_key: str, amount, gst, itc: bool, credit_key: str = "paid_unrecorded", **tags) -> None:
    amt = money(amount)
    tax = money(gst) if itc and gst else Decimal(0)
    spec.add(debit_key, amt - tax, **tags)
    spec.add("tax:input_gst", tax, **tags)
    spec.add(credit_key, -amt, **tags)


def bills(db: Session, tenant_id: str, cfg, start_on: date, today: date) -> list[Spec]:
    files = dict(db.query(OpsFile.id, OpsFile.stay_id).filter(OpsFile.tenant_id == tenant_id))
    props = dict(
        db.query(Stay.id, Stay.property_id).filter(
            Stay.tenant_id == tenant_id, Stay.id.in_(set(files.values()) or {""})
        )
    )
    out = []
    for e in db.query(OpsExpense).filter(OpsExpense.tenant_id == tenant_id, pnl._bill_between(start_on, today)):
        on = pnl._bill_day(e)
        if not (start_on <= on <= today):
            continue
        stay_id = files.get(e.file_id) if e.file_id else None
        tags = {"property_id": props.get(stay_id) or e.property_id, "stay_id": stay_id}
        label = pnl.BILL_LABELS.get(e.category, e.category.title())
        spec = Spec("bill", e.id, "PUR", on, f"Bill: {label}" + (f" ({e.vendor})" if e.vendor else ""))
        key = "bills_pending" if stay_id else f"bill:{e.category}"
        _cost_lines(spec, key, e.amount, e.gst_amount, cfg.claims_itc, settled_by(e), **tags)
        out.append(spec)
    return out


def overheads(db: Session, tenant_id: str, cfg, start_on: date, today: date) -> list[Spec]:
    out = []
    for e in db.query(AccountExpense).filter(AccountExpense.tenant_id == tenant_id, AccountExpense.spent_on <= today):
        for ms, me in _months(max(start_on, e.spent_on), today):
            if not pnl.overhead_counts(e, ms, me):
                continue
            on = e.spent_on if e.repeats != "monthly" else max(ms, e.spent_on)
            if on < start_on or on > today:
                continue
            spec = Spec("overhead", f"{e.id}:{_ym(ms)}", "PUR", on, e.label)
            _cost_lines(
                spec, f"overhead:{e.category}", e.amount, e.gst_amount, cfg.claims_itc, settled_by(e),
                property_id=e.property_id,
            )
            out.append(spec)
            if e.repeats != "monthly":
                break
    return out


def meta_ads(db: Session, tenant_id: str, start_on: date, today: date) -> list[Spec]:
    spend: dict[date, Decimal] = defaultdict(Decimal)
    for day, total in (
        db.query(AdMetric.date, func.coalesce(func.sum(AdMetric.spend), 0))
        .filter(AdMetric.tenant_id == tenant_id, AdMetric.date.between(start_on, today))
        .group_by(AdMetric.date)
    ):
        spend[day.replace(day=1)] += Decimal(str(total))
    out = []
    for ms, total in sorted(spend.items()):
        if not money(total):
            continue
        spec = Spec("meta_ads", _ym(ms), "MSC", min(pnl._month_end(ms), today), f"Meta ad spend, {ms:%b %Y}")
        spec.add("overhead:meta_ads", total)
        spec.add("accrued", -money(total))
        out.append(spec)
    return out


def bill_payments(db: Session, tenant_id: str, start_on: date, today: date) -> list[Spec]:
    from app.models.ledger import LedgerAccount
    from app.models.payables import BillPayment, MoneyParty

    names = dict(db.query(MoneyParty.id, MoneyParty.name).filter(MoneyParty.tenant_id == tenant_id))
    groups = dict(db.query(LedgerAccount.id, LedgerAccount.group_key).filter(LedgerAccount.tenant_id == tenant_id))
    out = []
    for p in db.query(BillPayment).filter(
        BillPayment.tenant_id == tenant_id,
        BillPayment.status == "posted",
        BillPayment.paid_on >= start_on,
        BillPayment.paid_on <= today,
    ):
        kind = p.kind or "payment"
        journal = "MSC" if kind == "netting" else "CSH" if groups.get(p.account_id) == "cash" else "BNK"
        who = names.get(p.party_id) or "a vendor"
        memo = {"advance": f"Advance to {who}", "netting": f"{who}: set against their booking"}.get(kind, f"Paid {who}")
        spec = Spec("bill_payment", p.id, journal, p.paid_on, memo)
        # an advance has no bill yet: it is something the vendor owes us in work (Dr Advances paid to vendors)
        spec.add("advances:vendors" if kind == "advance" else "payable:vendors", money(p.amount) + money(p.tds_amount))
        spec.add(f"id:{p.account_id}", -money(p.amount))
        spec.add("tax:tds_payable", -money(p.tds_amount))
        out.append(spec)
    return out


def split_by_nights(db: Session, tenant_id: str, on: date, amount: Decimal) -> list[tuple[str | None, Decimal]]:
    """A shared cost spread over the units by nights sold in its month (cancelled bookings and the Unassigned holder left
    out); no nights that month = one untagged line. The last unit takes the rounding."""
    from app.services.vehicle_pool import placeholder_ids

    ms, me = on.replace(day=1), pnl._month_end(on)
    skip = set(placeholder_ids(db, tenant_id))
    nights: dict[str, int] = {}
    for pid, ci, co in db.query(Stay.property_id, Stay.check_in, Stay.check_out).filter(
        Stay.tenant_id == tenant_id, Stay.status != "cancelled", Stay.check_in <= me, Stay.check_out > ms
    ):
        if not pid or pid in skip:
            continue
        n = (min(co, me + timedelta(days=1)) - max(ci, ms)).days
        if n > 0:
            nights[pid] = nights.get(pid, 0) + n
    total = sum(nights.values())
    if not total:
        return [(None, money(amount))]
    out, left = [], money(amount)
    items = sorted(nights.items())
    for i, (pid, n) in enumerate(items):
        part = left if i == len(items) - 1 else money(amount * n / total)
        out.append((pid, part))
        left -= part
    return out


def _records_spec(db: Session, tenant_id: str, cfg, ln, bank: str, detail: dict) -> Spec | None:
    """A line matched to several records: the guest payments, deposits, vendor payments and OTA payouts post through
    their own records (to this bank); this entry carries any Razorpay payout in it and the difference (a bank charge)."""
    from app.models.payables import RazorpaySettlement

    spec = Spec("bank_line", ln.id, "BNK", ln.line_date, "Bank line (several records)")
    for r in detail.get("refs") or []:
        if r["kind"] != "settlement":
            continue
        st = db.query(RazorpaySettlement).filter(
            RazorpaySettlement.tenant_id == tenant_id, RazorpaySettlement.settlement_id == r["ref"]
        ).first()
        if st is None:
            continue
        spec.add(f"id:{bank}", money(st.amount))
        spec.add("clearing:razorpay", -money(st.amount))
        if st.tax and cfg.claims_itc:
            spec.add("tax:input_gst", money(st.tax))
            spec.add("clearing:razorpay", -money(st.tax))
    diff = Decimal(str(detail.get("diff") or 0))
    if diff:
        spec.add(f"id:{bank}", diff)
        spec.add(detail.get("diff_key") or "charges:bank", -diff)
        spec.memo = "Bank charge" if diff < 0 else "Bank line difference"
    return spec if spec.lines else None


def bank_lines(db: Session, tenant_id: str, cfg, start_on: date, today: date) -> list[Spec]:
    """Statement lines matched to an account, a transfer or a Razorpay payout (Phase 4). Lines matched to a guest
    payment, deposit or vendor payment post through those records instead."""
    from app.models.banking import BankAccount, BankStatementLine

    led_of = dict(db.query(BankAccount.id, BankAccount.ledger_account_id).filter(BankAccount.tenant_id == tenant_id))
    out = []
    for ln in db.query(BankStatementLine).filter(
        BankStatementLine.tenant_id == tenant_id,
        BankStatementLine.state == "matched",
        BankStatementLine.match_kind.in_(("account", "transfer", "settlement", "records")),
        BankStatementLine.line_date >= start_on,
        BankStatementLine.line_date <= today,
    ):
        bank = led_of.get(ln.bank_account_id)
        if bank is None:
            continue
        amt = money(ln.amount)
        detail = ln.match_detail or {}
        if ln.match_kind == "records":
            spec = _records_spec(db, tenant_id, cfg, ln, bank, detail)
            if spec is not None:
                out.append(spec)
            continue
        if ln.match_kind == "account" and detail.get("split") == "nights":
            spec = Spec("bank_line", ln.id, "BNK", ln.line_date, ((detail.get("note") or "Bank line") + " (split by nights)")[:120])
            spec.add(f"id:{bank}", amt)
            for pid, part in split_by_nights(db, tenant_id, ln.line_date, -amt):
                spec.add(f"id:{ln.match_ref}", part, property_id=pid)
            out.append(spec)
            continue
        if ln.match_kind == "account":
            other, label = f"id:{ln.match_ref}", ((ln.match_detail or {}).get("note") or "Bank line")
        elif ln.match_kind == "transfer":
            if ln.match_ref not in led_of:
                continue
            other, label = f"id:{led_of[ln.match_ref]}", "Transfer between accounts"
        else:
            other, label = "clearing:razorpay", "Razorpay payout"
        spec = Spec("bank_line", ln.id, "BNK", ln.line_date, label[:120])
        spec.add(f"id:{bank}", amt)
        spec.add(other, -amt)
        tax = Decimal(str((ln.match_detail or {}).get("tax") or 0)) if ln.match_kind == "settlement" else Decimal(0)
        if tax and cfg.claims_itc:
            spec.add("tax:input_gst", money(tax))
            spec.add("clearing:razorpay", -money(tax))
        out.append(spec)
    return out
