"""Accounts: profit and loss per booking and per month. The ONE definition: the Accounts screen, the accountant's Excel file
and each booking's own P&L read only this module (owner decisions, 13 Dec 2026).

Revenue = what the booking page and invoices bill: the booking's price (stays.total_amount) plus its add-ons, GST included
(booking_service.financials_for has the same total). Deposits are never revenue. Cancelled bookings are left out.
Streams: the stay or trip itself ("core"), then each add-on by its catalogue type (property_addons.category), the
"Extra distance" line (ops_money.EXTRA_KM_ADDON), an approved ops extra by its kind, else a few plain words in its name.
GST inside a booking: invoice_service.booking_tax_rates (the rate printed on its current tax invoice when one is issued,
else the invoice's own rule, booking_gst_rates); the ops trip / stay account reads the same function.
Each line's GST = amount - amount / (1 + rate).
Bills: ops_expenses on the booking's ops file (groceries count against food when the booking sold food, every other bill
against the core stream); a bill on a unit with no booking counts by its bill date. Overheads: account_expenses (a monthly
row counts once a month) plus Meta ad spend for the month (ad_metrics.spend, as Meta reports it).
Fees are ESTIMATES the owner sets (AccountsSettings): channel commission % of the booking's revenue without GST, and a
payment-gateway % of each Razorpay payment.
Which month a booking counts in is the workspace's choice (AccountsSettings.basis): check_in (default; the whole booking in
its check-in month, as Bookings and Targets count), nights (each night in its own month) or payment (the money on the day
it came in; bills on their bill date). With claims_itc on, a bill's GST is claimed back, so it counts without it.
Amounts that are not money (counts) are ints; money is Decimal here, rounded floats in the JSON (``out``).
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.account_expense import AccountExpense
from app.models.ad_metrics import AdMetric
from app.models.guest import Guest
from app.models.invoice import Invoice
from app.models.ops_files import GuestCompensation, OpsExpense, OpsExtra, OpsFile
from app.models.property import Property, PropertyAddOn, Stay
from app.models.stay_finance import StayAddOn, StayDeposit, StayPayment
from app.models.tenant import Tenant
from app.schemas.accounts import OVERHEAD_CATEGORIES, AccountsSettings, channel_key

KEY = "accounts"
D0 = Decimal("0")
_C = Decimal("0.01")
TREND_MONTHS = 6

STREAM_LABELS = {
    "food": "Food and meals",
    "experiences": "Experiences",
    "transfers": "Transfers",
    "stay_changes": "Early check-in and late check-out",
    "extra_distance": "Extra distance",
    "other": "Other extras",
}
STREAM_ORDER = ("core", "food", "experiences", "transfers", "stay_changes", "extra_distance", "other")
CATALOG_STREAM = {"meal": "food", "experience": "experiences", "transfer": "transfers", "stay": "stay_changes"}
EXTRA_STREAM = {"extra_hours": "core", "extra_route": "core", "extra_guest": "core"}
# An add-on typed by hand (no catalogue row) is placed by its own words; anything else is "Other extras".
_WORDS = (
    ("stay_changes", re.compile(r"\b(early check|late check|extra night|check-?in early|check-?out late)", re.I)),
    ("food", re.compile(r"\b(breakfast|lunch|dinner|meal|food|bbq|barbe?cue|snack|chef|cook|buffet|drinks?)\b", re.I)),
    ("transfers", re.compile(r"\b(pick-?up|drop|transfer|cab|taxi|airport|station)\b", re.I)),
    (
        "experiences",
        re.compile(
            r"\b(decor|decoration|cake|bonfire|trek|tour|guide|activity|experience|celebration|"
            r"photo|safari|spa|massage|kayak|campfire|stargaz)",
            re.I,
        ),
    ),
)
BILL_LABELS = {
    "fuel": "Fuel",
    "toll": "Tolls",
    "parking": "Parking",
    "driver": "Driver",
    "helper": "Helper",
    "repair": "Repairs",
    "consumables": "Consumables",
    "groceries": "Groceries",
    "other": "Other bills",
}
META_ADS = "meta_ads"


def _d(v) -> Decimal:
    return Decimal(str(v)) if v is not None else D0


def _r(v: Decimal) -> float:
    return float(Decimal(v).quantize(_C, rounding=ROUND_HALF_UP))


def _pct(part: Decimal, whole: Decimal) -> float | None:
    return round(float(part / whole * 100), 1) if whole and whole > 0 else None


# ── Settings ────────────────────────────────────────────────────────────────────────────────────────────────────────


def settings(tenant: Tenant) -> AccountsSettings:
    raw = (tenant.brand_config or {}).get(KEY) or {}
    try:
        return AccountsSettings(**raw)
    except ValueError:
        return AccountsSettings()


def save_settings(db: Session, tenant: Tenant, actor_id: str | None, new: AccountsSettings) -> dict:
    before, after = settings(tenant).model_dump(mode="json"), new.model_dump(mode="json")
    changes = {k: {"from": before.get(k), "to": after[k]} for k in after if before.get(k) != after[k]}
    if changes:
        cfg = dict(tenant.brand_config or {})
        cfg[KEY] = after
        tenant.brand_config = cfg
        append_audit(
            db,
            tenant_id=tenant.id,
            actor_user_id=actor_id,
            action="accounts.settings_changed",
            target_type="tenant",
            target_id=tenant.id,
            payload={"changes": changes},
        )
    return changes


def core_label(tenant: Tenant) -> str:
    """The main stream in the business's own word: trips for a caravan, room stays for a hotel, stays otherwise."""
    from app.services import ops_pack_catalog as packs

    pack = packs.pack_for_business_type(tenant.business_type)
    if pack is None:
        return "Stays"
    if packs.get(pack)["file_word"] == "trip":
        return "Trips"
    return "Room stays" if packs.flow_of(pack) == "room" else "Stays"


def stream_label(tenant: Tenant, key: str) -> str:
    if key == "core":
        return core_label(tenant)
    if key == "stay_changes" and core_label(tenant) == "Trips":
        return "Extra hours and early pickup"  # a trip has no check-in/out: its extra time is hours on the vehicle
    return STREAM_LABELS.get(key, key)


def stream_of(name: str, catalog_category: str | None, extra_kind: str | None) -> str:
    from app.services.ops_money import EXTRA_KM_ADDON

    if (name or "").strip().lower() == EXTRA_KM_ADDON.lower():
        return "extra_distance"
    if extra_kind:
        return EXTRA_STREAM.get(extra_kind, "other")
    if catalog_category:
        return CATALOG_STREAM.get(catalog_category, "other")
    for key, words in _WORDS:
        if words.search(name or ""):
            return key
    return "other"


# ── Months ──────────────────────────────────────────────────────────────────────────────────────────────────────────


def month_bounds(month: str | None, today: date) -> tuple[date, date]:
    try:
        y, m = (int(x) for x in (month or "").split("-"))
        start = date(y, m, 1)
    except ValueError:
        start = today.replace(day=1)
    return start, _month_end(start)


def _month_end(start: date) -> date:
    return (start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def _prev_month(start: date) -> date:
    return (start - timedelta(days=1)).replace(day=1)


def overhead_counts(e: AccountExpense, ms: date, me: date) -> bool:
    """A one-off cost counts in the month of its date; a monthly one in every month from its first until it stops.
    A bill still a draft, waiting for approval or rejected (``bill_state``) counts nowhere."""
    if getattr(e, "bill_state", None):
        return False
    if e.repeats == "monthly":
        return e.spent_on <= me and (e.ends_on is None or e.ends_on >= ms)
    return ms <= e.spent_on <= me


def _bill_day(e: OpsExpense) -> date:
    return e.bill_date or (e.created_at.date() if e.created_at else date.min)


def _bill_between(lo: date, hi: date):
    """SQL side of _bill_day (a bill with no date counts on the day it was added); same expression as Ops › Money."""
    return func.coalesce(OpsExpense.bill_date, func.date(OpsExpense.created_at)).between(lo, hi)


# ── Loading (a few grouped queries for a whole window of months) ────────────────────────────────────────────────────


@dataclass
class _Line:
    stream: str
    label: str
    gross: Decimal


@dataclass
class _Booking:
    stay: Stay
    guest: str
    unit: str
    rate: Decimal
    invoice: str | None
    lines: list[_Line]
    bills: list[OpsExpense]
    payments: list[StayPayment]
    file_id: str | None
    deposit: StayDeposit | None
    compensations: list = field(default_factory=list)  # posted guest compensation: (rupees, day approved)

    @property
    def total(self) -> Decimal:
        return sum((ln.gross for ln in self.lines), D0)

    @property
    def paid(self) -> Decimal:
        return sum((_d(p.amount) * (-1 if p.kind == "refund" else 1) for p in self.payments), D0)


@dataclass
class _Data:
    tenant: Tenant
    cfg: AccountsSettings
    bookings: dict[str, _Booking]
    unit_bills: list[OpsExpense]
    overheads: list[AccountExpense]
    ad_spend: dict[date, Decimal]  # first of month -> spend
    unit_names: dict[str, str] = field(default_factory=dict)
    real_fees: dict[str, tuple[Decimal, Decimal]] = field(default_factory=dict)  # stay payment id -> (fee, tax)
    real_commission: dict[str, Decimal] = field(default_factory=dict)  # stay id -> commission from an OTA payout


def unit_names(db: Session, tenant_id: str) -> dict[str, str]:
    return dict(db.query(Property.id, Property.name).filter(Property.tenant_id == tenant_id))


def _load(db: Session, tenant: Tenant, ws: date, we: date, *, stay_ids: list[str] | None = None) -> _Data:
    from app.services import invoice_service

    tid, cfg = tenant.id, settings(tenant)
    q = db.query(Stay).filter(Stay.tenant_id == tid, Stay.status != "cancelled")
    if stay_ids is not None:
        q = q.filter(Stay.id.in_(stay_ids or [""]))
    else:
        paid_in = db.query(StayPayment.stay_id).filter(
            StayPayment.tenant_id == tid, StayPayment.paid_on.between(ws, we)
        )
        q = q.filter(
            or_(Stay.check_in.between(ws, we), (Stay.check_in <= we) & (Stay.check_out > ws), Stay.id.in_(paid_in))
        )
    stays = q.all()
    ids = [s.id for s in stays] or [""]
    guests = dict(
        db.query(Guest.id, Guest.name).filter(Guest.tenant_id == tid, Guest.id.in_({s.guest_id for s in stays} or {""}))
    )
    units = unit_names(db, tid)
    invoices: dict[str, Invoice] = {}
    for inv in (
        db.query(Invoice)
        .filter(
            Invoice.tenant_id == tid, Invoice.stay_id.in_(ids), Invoice.kind == "invoice", Invoice.status == "issued"
        )
        .order_by(Invoice.issued_at.asc())
    ):
        invoices[inv.stay_id] = inv  # the newest issued one wins
    rates = invoice_service.booking_tax_rates(db, tenant, stays, invoices)
    addons = (
        db.query(StayAddOn)
        .filter(StayAddOn.tenant_id == tid, StayAddOn.stay_id.in_(ids))
        .order_by(StayAddOn.created_at)
        .all()
    )
    cats = dict(
        db.query(PropertyAddOn.id, PropertyAddOn.category).filter(
            PropertyAddOn.tenant_id == tid, PropertyAddOn.id.in_({a.addon_id for a in addons if a.addon_id} or {""})
        )
    )
    kinds = dict(
        db.query(OpsExtra.stay_addon_id, OpsExtra.kind).filter(
            OpsExtra.tenant_id == tid, OpsExtra.stay_addon_id.in_({a.id for a in addons} or {""})
        )
    )
    files = dict(db.query(OpsFile.id, OpsFile.stay_id).filter(OpsFile.tenant_id == tid, OpsFile.stay_id.in_(ids)))
    bills: dict[str, list[OpsExpense]] = defaultdict(list)
    for e in db.query(OpsExpense).filter(OpsExpense.tenant_id == tid, OpsExpense.file_id.in_(list(files) or [""])):
        bills[files[e.file_id]].append(e)
    pays: dict[str, list[StayPayment]] = defaultdict(list)
    for p in db.query(StayPayment).filter(StayPayment.tenant_id == tid, StayPayment.stay_id.in_(ids)):
        pays[p.stay_id].append(p)
    deposits = {
        d.stay_id: d for d in db.query(StayDeposit).filter(StayDeposit.tenant_id == tid, StayDeposit.stay_id.in_(ids))
    }
    file_of = {stay_id: fid for fid, stay_id in files.items()}
    comps: dict[str, list] = defaultdict(list)
    posted = db.query(GuestCompensation).filter(
        GuestCompensation.tenant_id == tid, GuestCompensation.stay_id.in_(ids), GuestCompensation.status == "posted"
    ).all()
    if posted:
        from app.services import roster_service

        tz = roster_service.tenant_tz(db, tid)
        for c in posted:
            at = c.approved_at if c.approved_at.tzinfo else c.approved_at.replace(tzinfo=UTC)
            comps[c.stay_id].append((_d(c.amount_paise) / Decimal(100), at.astimezone(tz).date()))
    by_stay: dict[str, list[StayAddOn]] = defaultdict(list)
    for a in addons:
        by_stay[a.stay_id].append(a)

    out: dict[str, _Booking] = {}
    core = core_label(tenant)
    for s in stays:
        inv = invoices.get(s.id)
        rate = _d(rates.get(s.id))
        lines = [_Line("core", units.get(s.property_id) or core, _d(s.total_amount))]
        for a in by_stay[s.id]:
            gross = _d(a.unit_price) * (a.quantity or 1)
            if gross:
                lines.append(
                    _Line(
                        stream_of(a.name, cats.get(a.addon_id), kinds.get(a.id)),
                        a.name + (f" × {a.quantity}" if (a.quantity or 1) > 1 else ""),
                        gross,
                    )
                )
        out[s.id] = _Booking(
            stay=s,
            guest=guests.get(s.guest_id) or "Guest",
            unit=units.get(s.property_id) or "",
            rate=rate,
            invoice=inv.number if inv is not None else None,
            lines=lines,
            bills=bills.get(s.id, []),
            payments=pays.get(s.id, []),
            file_id=file_of.get(s.id),
            deposit=deposits.get(s.id),
            compensations=comps.get(s.id, []),
        )

    unit_bills = (
        []
        if stay_ids is not None
        else [
            e
            for e in db.query(OpsExpense).filter(
                OpsExpense.tenant_id == tid, OpsExpense.file_id.is_(None), _bill_between(ws, we)
            )
            if ws <= _bill_day(e) <= we
        ]
    )
    overheads = (
        []
        if stay_ids is not None
        else db.query(AccountExpense)
        .filter(
            AccountExpense.tenant_id == tid,
            AccountExpense.spent_on <= we,
            or_(AccountExpense.repeats == "monthly", AccountExpense.spent_on >= ws),
        )
        .all()
    )
    ad_spend: dict[date, Decimal] = defaultdict(lambda: D0)
    if stay_ids is None:
        for day, spend in (
            db.query(AdMetric.date, func.coalesce(func.sum(AdMetric.spend), 0))
            .filter(AdMetric.tenant_id == tid, AdMetric.date.between(ws, we))
            .group_by(AdMetric.date)
        ):
            ad_spend[day.replace(day=1)] += _d(spend)
    return _Data(
        tenant=tenant,
        cfg=cfg,
        bookings=out,
        unit_bills=unit_bills,
        overheads=overheads,
        ad_spend=ad_spend,
        unit_names=units,
        real_fees=_real_fees(db, tid, [p.id for ps in pays.values() for p in ps if p.method == "razorpay"]),
        real_commission=real_commission(db, tid, list(out), cfg.claims_itc),
    )


def real_commission(db: Session, tenant_id: str, stay_ids: list[str], itc: bool) -> dict[str, Decimal]:
    """The commission an OTA payout says it took per booking (with its GST unless GST is claimed back). Replaces the
    estimated channel % for those bookings (owner: real figures when HAIP has them)."""
    from app.models.accounts_more import OtaPayout, OtaPayoutLine

    if not stay_ids:
        return {}
    out: dict[str, Decimal] = defaultdict(lambda: D0)
    for sid, c, g in (
        db.query(OtaPayoutLine.stay_id, OtaPayoutLine.commission, OtaPayoutLine.commission_gst)
        .join(OtaPayout, OtaPayout.id == OtaPayoutLine.payout_id)
        .filter(OtaPayoutLine.tenant_id == tenant_id, OtaPayout.status == "posted", OtaPayoutLine.stay_id.in_(stay_ids))
    ):
        out[sid] += _d(c) + (D0 if itc else _d(g))
    return dict(out)


def _real_fees(db: Session, tenant_id: str, payment_ids: list[str]) -> dict[str, tuple[Decimal, Decimal]]:
    from app.models.payables import PaymentFee

    out: dict[str, tuple[Decimal, Decimal]] = {}
    for i in range(0, len(payment_ids), 500):
        for pid, fee, tax in db.query(PaymentFee.stay_payment_id, PaymentFee.fee, PaymentFee.tax).filter(
            PaymentFee.tenant_id == tenant_id, PaymentFee.stay_payment_id.in_(payment_ids[i : i + 500])
        ):
            out[pid] = (_d(fee), _d(tax))
    return out


# ── One booking in one month ───────────────────────────────────────────────────────────────────────────────────────


def share(b: _Booking, basis: str, ms: date | None, me: date | None) -> Decimal:
    """How much of a booking counts in [ms, me]; None bounds = the whole booking (1)."""
    if ms is None or me is None:
        return Decimal(1)
    s = b.stay
    if basis == "payment":
        total = b.total
        if total <= 0:
            return D0
        got = sum((_d(p.amount) * (-1 if p.kind == "refund" else 1) for p in b.payments if ms <= p.paid_on <= me), D0)
        return got / total
    if basis == "nights":
        nights = (s.check_out - s.check_in).days
        if nights <= 0:
            return Decimal(1) if ms <= s.check_in <= me else D0
        a, z = max(s.check_in, ms), min(s.check_out, me + timedelta(days=1))
        return Decimal(max(0, (z - a).days)) / Decimal(nights)
    return Decimal(1) if ms <= s.check_in <= me else D0


def _bill_cost(e: OpsExpense | AccountExpense, itc: bool) -> Decimal:
    amount = _d(e.amount)
    return amount - _d(e.gst_amount) if itc and e.gst_amount else amount


def gateway_fee(data: _Data, p: StayPayment) -> Decimal:
    """One Razorpay payment's gateway fee: the REAL fee once Razorpay's settlement report has it (payment_fees, its GST
    left out when the client claims input credit), else the estimate % from the accounting choices."""
    real = data.real_fees.get(p.id)
    if real is not None:
        fee, tax = real
        return fee - tax if data.cfg.claims_itc else fee
    pct = data.cfg.gateway_fee_percent
    return _d(p.amount) * _d(pct) / 100 if pct else D0


def booking_result(data: _Data, b: _Booking, ms: date | None = None, me: date | None = None) -> dict:
    """The booking's revenue by stream, GST, bills, estimated fees and profit, for the part that counts in [ms, me]
    (None = the whole booking). Decimal values."""
    cfg = data.cfg
    k = share(b, cfg.basis, ms, me)
    rate = b.rate
    streams: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"revenue": D0, "net": D0, "costs": D0})
    lines = []
    for ln in b.lines:
        gross = ln.gross * k
        net = gross / (1 + rate / 100) if rate else gross
        streams[ln.stream]["revenue"] += gross
        streams[ln.stream]["net"] += net
        lines.append({"stream": ln.stream, "label": ln.label, "gross": gross, "net": net, "gst": gross - net})
    revenue = sum((s["revenue"] for s in streams.values()), D0)
    net = sum((s["net"] for s in streams.values()), D0)
    sells_food = any(ln.stream == "food" for ln in b.lines)

    if cfg.basis == "payment" and ms is not None:
        bills = [e for e in b.bills if ms <= _bill_day(e) <= me]
        bk = Decimal(1)
    else:
        bills, bk = b.bills, k
    by_cat: dict[str, Decimal] = defaultdict(lambda: D0)
    bill_gst = D0
    for e in bills:
        cost = _bill_cost(e, cfg.claims_itc) * bk
        by_cat[e.category] += cost
        bill_gst += _d(e.gst_amount) * bk
        streams["food" if e.category == "groceries" and sells_food else "core"]["costs"] += cost
    bill_total = sum(by_cat.values(), D0)

    pct = cfg.channel_fees.get(channel_key(b.stay.channel_source))
    full_net = sum(((ln.gross / (1 + rate / 100)) if rate else ln.gross for ln in b.lines), D0)
    commission = full_net * k * _d(pct) / 100 if pct else D0
    if b.stay.id in data.real_commission:  # the OTA's own figure, from its payout
        commission = data.real_commission[b.stay.id] * k
    rzp = [p for p in b.payments if p.method == "razorpay" and p.kind != "refund"]
    if cfg.basis == "payment" and ms is not None:
        gateway = sum((gateway_fee(data, p) for p in rzp if ms <= p.paid_on <= me), D0)
    else:
        gateway = sum((gateway_fee(data, p) for p in rzp), D0) * k
    fees = commission + gateway
    if fees and net > 0:  # fees follow the revenue: each stream carries its share
        for st in streams.values():
            st["costs"] += fees * st["net"] / net
    # Goodwill given back to the guest (approved by a manager): a contra to revenue, on the day it was approved.
    if cfg.basis == "payment" and ms is not None:
        compensation = sum((amt for amt, day in b.compensations if ms <= day <= me), D0)
    else:
        compensation = sum((amt for amt, _ in b.compensations), D0) * k
    profit = net - compensation - bill_total - fees
    return {
        "compensation": compensation,
        "share": k,
        "revenue": revenue,
        "gst": revenue - net,
        "net": net,
        "lines": lines,
        "streams": dict(streams),
        "bills_by_category": dict(by_cat),
        "bills": bill_total,
        "bill_gst": bill_gst,
        "bill_count": len(bills) if bk else 0,
        "commission": commission,
        "gateway": gateway,
        "fees": fees,
        "profit": profit,
    }


# ── One month ──────────────────────────────────────────────────────────────────────────────────────────────────────


def _month(data: _Data, ms: date, me: date) -> dict:
    cfg = data.cfg
    results: dict[str, dict] = {}
    streams: dict[str, dict] = {}
    bills_by_cat: dict[str, Decimal] = defaultdict(lambda: D0)
    bill_gst = D0
    commission = gateway = D0
    for b in data.bookings.values():
        res = booking_result(data, b, ms, me)
        has_bills_here = res["bill_count"] > 0 or res["compensation"] != 0
        if res["share"] == 0 and not has_bills_here:
            continue
        results[b.stay.id] = res
        for key, st in res["streams"].items():
            agg = streams.setdefault(key, {"revenue": D0, "net": D0, "costs": D0, "bookings": 0})
            agg["revenue"] += st["revenue"]
            agg["net"] += st["net"]
            agg["costs"] += st["costs"]
            if st["revenue"] > 0:
                agg["bookings"] += 1
        for cat, v in res["bills_by_category"].items():
            bills_by_cat[cat] += v
        bill_gst += res["bill_gst"]
        commission += res["commission"]
        gateway += res["gateway"]
    for e in data.unit_bills:
        if ms <= _bill_day(e) <= me:
            cost = _bill_cost(e, cfg.claims_itc)
            bills_by_cat[e.category] += cost
            bill_gst += _d(e.gst_amount)
            streams.setdefault("core", {"revenue": D0, "net": D0, "costs": D0, "bookings": 0})["costs"] += cost
    revenue = sum((s["revenue"] for s in streams.values()), D0)
    net = sum((s["net"] for s in streams.values()), D0)
    direct = sum(bills_by_cat.values(), D0)
    fees = commission + gateway
    compensation = sum((r["compensation"] for r in results.values()), D0)

    over_by_cat: dict[str, Decimal] = defaultdict(lambda: D0)
    over_gst = D0
    over_rows = []
    for e in data.overheads:
        if overhead_counts(e, ms, me):
            cost = _bill_cost(e, cfg.claims_itc)
            over_by_cat[e.category] += cost
            over_gst += _d(e.gst_amount)
            over_rows.append(e)
    ads = data.ad_spend.get(ms, D0)
    if ads:
        over_by_cat[META_ADS] += ads
    overheads = sum(over_by_cat.values(), D0)
    gross_profit = net - compensation - direct - fees
    operating = gross_profit - overheads
    return {
        "from": ms,
        "to": me,
        "results": results,
        "streams": streams,
        "revenue": revenue,
        "gst": revenue - net,
        "net": net,
        "compensation": compensation,
        "bills_by_category": dict(bills_by_cat),
        "direct": direct,
        "bill_gst": bill_gst,
        "commission": commission,
        "gateway": gateway,
        "fees": fees,
        "gross_profit": gross_profit,
        "overheads_by_category": dict(over_by_cat),
        "overheads": overheads,
        "overhead_gst": over_gst,
        "overhead_rows": over_rows,
        "ads": ads,
        "operating_profit": operating,
    }


def _statement(tenant: Tenant, m: dict) -> list[dict]:
    """The P&L as rows, in order: kind = group | line | total | result. pct = share of net revenue."""
    net = m["net"]
    rows: list[dict] = [{"kind": "group", "label": "Revenue (with GST)"}]
    for key in STREAM_ORDER:
        if key in m["streams"] and m["streams"][key]["revenue"]:
            rows.append(
                {
                    "kind": "line",
                    "key": f"stream:{key}",
                    "label": stream_label(tenant, key),
                    "amount": _r(m["streams"][key]["revenue"]),
                }
            )
    rows += [
        {"kind": "total", "key": "revenue", "label": "Total revenue", "amount": _r(m["revenue"])},
        {"kind": "line", "key": "gst", "label": "Less GST collected", "amount": -_r(m["gst"])},
        {"kind": "result", "key": "net", "label": "Net revenue", "amount": _r(net), "pct": 100.0 if net > 0 else None},
    ]
    if m.get("compensation"):
        rows.append(
            {
                "kind": "line",
                "key": "contra:compensation",
                "label": "Less: guest compensation",
                "amount": -_r(m["compensation"]),
                "pct": _pct(m["compensation"], net),
            }
        )
    rows.append({"kind": "group", "label": "Direct costs (bills on bookings)"})
    for cat, v in sorted(m["bills_by_category"].items(), key=lambda kv: -kv[1]):
        rows.append(
            {
                "kind": "line",
                "key": f"bill:{cat}",
                "label": BILL_LABELS.get(cat, cat.title()),
                "amount": _r(v),
                "pct": _pct(v, net),
            }
        )
    if m["commission"]:
        rows.append(
            {
                "kind": "line",
                "key": "fee:commission",
                "label": "Channel commission",
                "amount": _r(m["commission"]),
                "pct": _pct(m["commission"], net),
                "estimate": True,
            }
        )
    if m["gateway"]:
        rows.append(
            {
                "kind": "line",
                "key": "fee:gateway",
                "label": "Payment gateway fees",
                "amount": _r(m["gateway"]),
                "pct": _pct(m["gateway"], net),
                "estimate": True,
            }
        )
    costs = m["direct"] + m["fees"]
    rows += [
        {"kind": "total", "key": "direct", "label": "Total direct costs", "amount": _r(costs), "pct": _pct(costs, net)},
        {
            "kind": "result",
            "key": "gross_profit",
            "label": "Gross profit",
            "amount": _r(m["gross_profit"]),
            "pct": _pct(m["gross_profit"], net),
        },
        {"kind": "group", "label": "Overheads"},
    ]
    for cat, v in sorted(m["overheads_by_category"].items(), key=lambda kv: -kv[1]):
        label = "Meta ads (read from Meta)" if cat == META_ADS else OVERHEAD_CATEGORIES.get(cat, cat.title())
        rows.append({"kind": "line", "key": f"overhead:{cat}", "label": label, "amount": _r(v), "pct": _pct(v, net)})
    rows += [
        {
            "kind": "total",
            "key": "overheads",
            "label": "Total overheads",
            "amount": _r(m["overheads"]),
            "pct": _pct(m["overheads"], net),
        },
        {
            "kind": "result",
            "key": "operating_profit",
            "label": "Operating profit",
            "amount": _r(m["operating_profit"]),
            "pct": _pct(m["operating_profit"], net),
            "final": True,
        },
    ]
    return rows


def _row(data: _Data, b: _Booking, res: dict, overhead_rate: Decimal | None) -> dict:
    s, net = b.stay, res["net"]
    share_out = None if data.cfg.basis == "check_in" else round(float(res["share"]), 4)
    return {
        "booking_id": s.id,
        "guest": b.guest,
        "unit": b.unit,
        "check_in": s.check_in.isoformat(),
        "check_out": s.check_out.isoformat(),
        "nights": max(0, (s.check_out - s.check_in).days),
        "status": s.status,
        "channel": s.channel_source or "direct",
        "invoice": b.invoice,
        "gst_percent": float(b.rate),
        "share": share_out,
        "revenue": _r(res["revenue"]),
        "gst": _r(res["gst"]),
        "net": _r(net),
        "bills": _r(res["bills"]),
        "fees": _r(res["fees"]),
        "profit": _r(res["profit"]),
        "margin_pct": _pct(res["profit"], net),
        "overhead_share": _r(net * overhead_rate) if overhead_rate is not None else None,
        "after_overheads": _r(res["profit"] - net * overhead_rate) if overhead_rate is not None else None,
        "no_bills": not b.bills,
        "has_file": b.file_id is not None,
        "file_id": b.file_id,
        "streams": sorted({ln["stream"] for ln in res["lines"] if ln["gross"]}, key=STREAM_ORDER.index),
    }


def _overhead_rate(data: _Data, m: dict) -> Decimal | None:
    return m["overheads"] / m["net"] if data.cfg.overhead_share and m["net"] > 0 else None


def period(db: Session, tenant: Tenant, month: str | None, today: date) -> dict:
    """Accounts › Profit and loss and Bookings for one month, plus the 6 months before it (trend)."""
    ms, me = month_bounds(month, today)
    first = ms
    for _ in range(TREND_MONTHS - 1):
        first = _prev_month(first)
    data = _load(db, tenant, first, me)
    m = _month(data, ms, me)
    rate = _overhead_rate(data, m)
    rows = [_row(data, data.bookings[sid], res, rate) for sid, res in m["results"].items()]
    rows.sort(key=lambda r: (r["check_in"], r["guest"]))
    trend, cursor = [], first
    while cursor <= ms:
        t = m if cursor == ms else _month(data, cursor, _month_end(cursor))
        trend.append(
            {
                "month": cursor.strftime("%Y-%m"),
                "revenue": _r(t["revenue"]),
                "net": _r(t["net"]),
                "costs": _r(t["direct"] + t["fees"] + t["overheads"]),
                "profit": _r(t["operating_profit"]),
                "bookings": sum(1 for r in t["results"].values() if r["share"] > 0),
            }
        )
        cursor = (cursor.replace(day=28) + timedelta(days=4)).replace(day=1)
    prev = trend[-2] if len(trend) > 1 else None
    counted = [data.bookings[sid] for sid, r in m["results"].items() if r["share"] > 0]
    held = [b.deposit for b in counted if b.deposit is not None and b.deposit.status == "held"]
    owed = sum((max(D0, b.total - b.paid) for b in counted), D0)
    streams = [
        {
            "key": key,
            "label": stream_label(tenant, key),
            "bookings": st["bookings"],
            "revenue": _r(st["revenue"]),
            "gst": _r(st["revenue"] - st["net"]),
            "net": _r(st["net"]),
            "costs": _r(st["costs"]),
            "margin": _r(st["net"] - st["costs"]),
            "margin_pct": _pct(st["net"] - st["costs"], st["net"]),
        }
        for key in STREAM_ORDER
        if (st := m["streams"].get(key)) and (st["revenue"] or st["costs"])
    ]
    return {
        "month": ms.strftime("%Y-%m"),
        "from": ms.isoformat(),
        "to": me.isoformat(),
        "today": today.isoformat(),
        "settings": data.cfg.model_dump(mode="json"),
        "core_label": core_label(tenant),
        "totals": {
            "bookings": len(counted),
            "revenue": _r(m["revenue"]),
            "gst": _r(m["gst"]),
            "net": _r(m["net"]),
            "direct_costs": _r(m["direct"]),
            "fees": _r(m["fees"]),
            "overheads": _r(m["overheads"]),
            "costs": _r(m["direct"] + m["fees"] + m["overheads"]),
            "gross_profit": _r(m["gross_profit"]),
            "profit": _r(m["operating_profit"]),
            "margin_pct": _pct(m["operating_profit"], m["net"]),
            "profit_change_pct": (
                round((m["operating_profit"] - _d(prev["profit"])) / abs(_d(prev["profit"])) * 100, 1)
                if prev and prev["profit"]
                else None
            ),
            "meta_ads": _r(m["ads"]),
        },
        "statement": _statement(tenant, m),
        "streams": streams,
        "bookings": rows,
        "trend": trend,
        "not_counted": {
            "deposits_held": _r(sum((_d(d.amount) for d in held), D0)),
            "deposits_held_count": len(held),
            "owed": _r(owed),
            "no_bills": sum(1 for b in counted if not b.bills),
        },
    }


def booking_pnl(db: Session, tenant: Tenant, stay_id: str, today: date) -> dict | None:
    """One booking's own P&L, in full (every line, bill and fee), plus its share of its check-in month's overheads."""
    data = _load(db, tenant, today, today, stay_ids=[stay_id])
    b = data.bookings.get(stay_id)
    if b is None:
        return None
    res = booking_result(data, b)
    ms, me = month_bounds(b.stay.check_in.strftime("%Y-%m"), today)
    month_data = _load(db, tenant, ms, me)
    m = _month(month_data, ms, me)
    rate = _overhead_rate(month_data, m)
    out = _row(data, b, res, rate)
    out.update(
        {
            "share": None,
            "month": ms.strftime("%Y-%m"),
            "lines": [
                {
                    "stream": ln["stream"],
                    "stream_label": stream_label(tenant, ln["stream"]),
                    "label": ln["label"],
                    "gross": _r(ln["gross"]),
                    "net": _r(ln["net"]),
                    "gst": _r(ln["gst"]),
                }
                for ln in res["lines"]
            ],
            "bills_list": [
                {
                    "category": e.category,
                    "label": BILL_LABELS.get(e.category, e.category.title()),
                    "amount": _r(_d(e.amount)),
                    "gst_amount": _r(_d(e.gst_amount)) if e.gst_amount is not None else None,
                    "cost": _r(_bill_cost(e, data.cfg.claims_itc)),
                    "vendor": e.vendor,
                    "on": _bill_day(e).isoformat() if e.bill_date or e.created_at else None,
                }
                for e in sorted(b.bills, key=_bill_day)
            ],
            "commission": _r(res["commission"]),
            "gateway": _r(res["gateway"]),
            "paid": _r(b.paid),
            "owed": _r(max(D0, b.total - b.paid)),
            "deposit": {"amount": _r(_d(b.deposit.amount)), "status": b.deposit.status} if b.deposit else None,
        }
    )
    return out


# ── Overheads (typed) ──────────────────────────────────────────────────────────────────────────────────────────────


def expense_out(e: AccountExpense, units: dict[str, str]) -> dict:
    return {
        "id": e.id,
        "label": e.label,
        "category": e.category,
        "category_label": OVERHEAD_CATEGORIES.get(e.category, e.category),
        "amount": _r(_d(e.amount)),
        "gst_amount": _r(_d(e.gst_amount)) if e.gst_amount is not None else None,
        "spent_on": e.spent_on.isoformat(),
        "repeats": e.repeats,
        "ends_on": e.ends_on.isoformat() if e.ends_on else None,
        "property_id": e.property_id,
        "unit": units.get(e.property_id) if e.property_id else None,
        "vendor": e.vendor,
        "note": e.note,
    }


def expenses(db: Session, tenant: Tenant, month: str | None, today: date) -> dict:
    """Accounts › Expenses: the overheads that count this month (typed + Meta ads), the repeating ones that have stopped
    or not started yet, and this month's bills on bookings in total."""
    ms, me = month_bounds(month, today)
    data = _load(db, tenant, ms, me)
    m = _month(data, ms, me)
    units = data.unit_names
    rows = [expense_out(e, units) for e in sorted(m["overhead_rows"], key=lambda e: (-_d(e.amount), e.label))]
    other_monthly = [
        expense_out(e, units)
        for e in db.query(AccountExpense)
        .filter(AccountExpense.tenant_id == tenant.id, AccountExpense.repeats == "monthly")
        .order_by(AccountExpense.label)
        if not overhead_counts(e, ms, me) and not e.bill_state
    ]
    bill_count = sum(r["bill_count"] for r in m["results"].values()) + sum(
        1 for e in data.unit_bills if ms <= _bill_day(e) <= me
    )
    return {
        "month": ms.strftime("%Y-%m"),
        "settings": data.cfg.model_dump(mode="json"),
        "categories": [{"key": k, "label": v} for k, v in OVERHEAD_CATEGORIES.items()],
        "units": [{"id": k, "name": v} for k, v in sorted(units.items(), key=lambda kv: kv[1])],
        "overheads": rows,
        "meta_ads": _r(m["ads"]),
        "overheads_total": _r(m["overheads"]),
        "overheads_gst": _r(m["overhead_gst"]),
        "other_monthly": other_monthly,
        "bills": {
            "total": _r(m["direct"]),
            "count": bill_count,
            "gst": _r(m["bill_gst"]),
            "by_category": [
                {"key": c, "label": BILL_LABELS.get(c, c.title()), "amount": _r(v)}
                for c, v in sorted(m["bills_by_category"].items(), key=lambda kv: -kv[1])
            ],
        },
    }


def _apply(e: AccountExpense, values: dict) -> None:
    for k, v in values.items():
        setattr(e, k, v)
    if e.repeats != "monthly":
        e.ends_on = None


def _check_unit(db: Session, tenant_id: str, property_id: str | None) -> None:
    from fastapi import HTTPException

    if (
        property_id
        and not db.query(Property.id).filter(Property.id == property_id, Property.tenant_id == tenant_id).first()
    ):
        raise HTTPException(status_code=422, detail="That unit is not part of this business.")


def add_expense(db: Session, tenant: Tenant, actor_id: str | None, body) -> AccountExpense:
    values = body.model_dump()
    _check_unit(db, tenant.id, values.get("property_id"))
    e = AccountExpense(tenant_id=tenant.id, created_by=actor_id)
    _apply(e, values)
    db.add(e)
    db.flush()
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_id,
        action="accounts.expense_added",
        target_type="account_expense",
        target_id=e.id,
        payload={"category": e.category, "amount": str(e.amount), "repeats": e.repeats},
    )
    return e


def get_expense(db: Session, tenant_id: str, expense_id: str) -> AccountExpense | None:
    return (
        db.query(AccountExpense).filter(AccountExpense.id == expense_id, AccountExpense.tenant_id == tenant_id).first()
    )


def change_expense(db: Session, tenant: Tenant, actor_id: str | None, e: AccountExpense, body) -> dict:
    from fastapi import HTTPException

    values = body.model_dump(exclude_unset=True)
    if "property_id" in values:
        _check_unit(db, tenant.id, values["property_id"])
    before = {k: getattr(e, k) for k in values}
    _apply(e, values)
    if e.gst_amount is not None and _d(e.gst_amount) >= _d(e.amount):
        raise HTTPException(status_code=422, detail="The GST on the bill must be less than the amount.")
    if e.ends_on is not None and e.ends_on < e.spent_on:
        raise HTTPException(status_code=422, detail="A repeating expense cannot stop before it starts.")
    changed = {
        k: {
            "from": str(before[k]) if before[k] is not None else None,
            "to": str(getattr(e, k)) if getattr(e, k) is not None else None,
        }
        for k in values
        if before[k] != getattr(e, k)
    }
    if changed:
        append_audit(
            db,
            tenant_id=tenant.id,
            actor_user_id=actor_id,
            action="accounts.expense_changed",
            target_type="account_expense",
            target_id=e.id,
            payload={"changes": changed},
        )
    return changed


def remove_expense(db: Session, tenant: Tenant, actor_id: str | None, e: AccountExpense) -> None:
    from fastapi import HTTPException

    from app.services.payables import bill_has_payments

    if bill_has_payments(db, tenant.id, e.id, "overhead"):
        raise HTTPException(status_code=409, detail="This cost has vendor payments. Void them in Bills first.")
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_id,
        action="accounts.expense_removed",
        target_type="account_expense",
        target_id=e.id,
        payload={"label": e.label, "category": e.category, "amount": str(e.amount), "repeats": e.repeats},
    )
    db.delete(e)


# ── GST ────────────────────────────────────────────────────────────────────────────────────────────────────────────


def gst(db: Session, tenant: Tenant, month: str | None, today: date) -> dict:
    """Accounts › GST for one month: GST on the tax invoices ISSUED in the month (what gets filed), GST typed on bills and
    overheads (input), what is left to pay with and without claiming that input back, and paid bookings with no invoice."""
    from app.core.tenant_tz import get_tz

    ms, me = month_bounds(month, today)
    tz = get_tz(tenant)
    lo = datetime.combine(ms, time.min, tzinfo=tz).astimezone(UTC)
    hi = datetime.combine(me + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
    invs = (
        db.query(Invoice)
        .filter(
            Invoice.tenant_id == tenant.id, Invoice.kind == "invoice", Invoice.issued_at >= lo, Invoice.issued_at < hi
        )
        .order_by(Invoice.issued_at.asc(), Invoice.number.asc())
        .all()
    )
    live = [i for i in invs if i.status == "issued"]
    tot = {k: sum((_d(getattr(i, k)) for i in live), D0) for k in ("taxable_value", "cgst", "sgst", "igst", "total")}
    output = tot["cgst"] + tot["sgst"] + tot["igst"]
    by_rate: dict[float, dict[str, Decimal]] = defaultdict(lambda: {"taxable": D0, "tax": D0, "count": 0})
    for i in live:
        r = by_rate[float(i.gst_rate)]
        r["taxable"] += _d(i.taxable_value)
        r["tax"] += _d(i.cgst) + _d(i.sgst) + _d(i.igst)
        r["count"] += 1

    bills = [
        e
        for e in db.query(OpsExpense).filter(OpsExpense.tenant_id == tenant.id, _bill_between(ms, me))
        if ms <= _bill_day(e) <= me
    ]
    overs = [
        e
        for e in db.query(AccountExpense).filter(AccountExpense.tenant_id == tenant.id, AccountExpense.spent_on <= me)
        if overhead_counts(e, ms, me)
    ]
    bill_in = sum((_d(e.gst_amount) for e in bills), D0)
    over_in = sum((_d(e.gst_amount) for e in overs), D0)
    missing = sum(1 for e in bills if e.gst_amount is None) + sum(1 for e in overs if e.gst_amount is None)
    inp = bill_in + over_in

    paid_ids = {
        sid
        for (sid,) in db.query(StayPayment.stay_id).filter(
            StayPayment.tenant_id == tenant.id, StayPayment.kind == "payment", StayPayment.paid_on.between(ms, me)
        )
    }
    invoiced = {
        sid
        for (sid,) in db.query(Invoice.stay_id).filter(
            Invoice.tenant_id == tenant.id,
            Invoice.kind == "invoice",
            Invoice.status == "issued",
            Invoice.stay_id.in_(paid_ids or {""}),
        )
    }
    uninvoiced = (
        db.query(Stay)
        .filter(Stay.tenant_id == tenant.id, Stay.id.in_((paid_ids - invoiced) or {""}), Stay.status != "cancelled")
        .all()
    )
    names = dict(
        db.query(Guest.id, Guest.name).filter(
            Guest.tenant_id == tenant.id, Guest.id.in_({s.guest_id for s in uninvoiced} or {""})
        )
    )
    return {
        "month": ms.strftime("%Y-%m"),
        "settings": settings(tenant).model_dump(mode="json"),
        "output": {
            "invoices": len(live),
            "taxable": _r(tot["taxable_value"]),
            "cgst": _r(tot["cgst"]),
            "sgst": _r(tot["sgst"]),
            "igst": _r(tot["igst"]),
            "tax": _r(output),
            "total": _r(tot["total"]),
            "superseded": sum(1 for i in invs if i.status == "superseded"),
            "by_rate": [
                {"rate": k, "count": v["count"], "taxable": _r(v["taxable"]), "tax": _r(v["tax"])}
                for k, v in sorted(by_rate.items())
            ],
        },
        "input": {"tax": _r(inp), "bills": _r(bill_in), "overheads": _r(over_in), "without_gst_typed": missing},
        "payable_with_credit": _r(output - inp),
        "payable_without_credit": _r(output),
        "invoices": [
            {
                "id": i.id,
                "number": i.number,
                "status": i.status,
                "stay_id": i.stay_id,
                "issued_on": i.issued_at.astimezone(tz).date().isoformat(),
                "guest": (i.buyer or {}).get("name") or "Guest",
                "rate": float(i.gst_rate),
                "taxable": _r(_d(i.taxable_value)),
                "cgst": _r(_d(i.cgst)),
                "sgst": _r(_d(i.sgst)),
                "igst": _r(_d(i.igst)),
                "total": _r(_d(i.total)),
            }
            for i in invs
        ],
        "not_invoiced": [
            {
                "booking_id": s.id,
                "guest": names.get(s.guest_id) or "Guest",
                "check_in": s.check_in.isoformat(),
                "total": _r(_d(s.total_amount)),
            }
            for s in sorted(uninvoiced, key=lambda s: s.check_in)
        ],
    }
