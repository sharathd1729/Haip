"""Reports read from the ledger: chart with balances, trial balance, one account's ledger, the day book, the P&L, and the
difference check against today's P&L (services/accounts_pnl.py stays THE P&L until that check is zero everywhere).

Draft entries never count. A reversed entry and its reversal both count: together they make zero, so every report stays
true for the dates it covers. The P&L layout is DATA (``PNL``): named sections over account groups and results as plain
formulas over them, so a CA's change to the layout is a row edit, not new code (the Odoo idea).
"""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.ledger import LedgerAccount, LedgerEntry, LedgerJournal, LedgerLine
from app.models.property import Stay
from app.models.stay_finance import StayDeposit, StayPayment
from app.models.tenant import Tenant
from app.services import accounts_pnl as pnl
from app.services import ledger_chart
from app.services.ledger_service import PERSON_SOURCES, money

D0 = Decimal("0")
COUNTED = ("posted", "reversed")
DEBIT_NORMAL = ("asset", "expense")

# kind "section": accounts of these groups, sign +1 = debit balance shown positive (costs), -1 = credit (income).
# kind "result": a formula over earlier keys.
PNL: list[dict] = [
    {"kind": "section", "key": "income", "label": "Income", "groups": ["income"], "sign": -1},
    {"kind": "section", "key": "direct", "label": "Direct costs", "groups": ["direct_cost", "fee"], "sign": 1},
    {"kind": "result", "key": "gross_profit", "label": "Gross profit", "formula": "income - direct"},
    {"kind": "section", "key": "running", "label": "Running costs", "groups": ["running_cost"], "sign": 1},
    {"kind": "result", "key": "operating_profit", "label": "Operating profit", "formula": "gross_profit - running"},
    {"kind": "section", "key": "other_income", "label": "Other income", "groups": ["other_income"], "sign": -1},
    {"kind": "section", "key": "other_cost", "label": "Other costs", "groups": ["other_cost"], "sign": 1},
    {"kind": "result", "key": "ebitda", "label": "EBITDA", "formula": "operating_profit + other_income - other_cost"},
    {
        "kind": "section",
        "key": "below",
        "label": "Depreciation, interest and tax",
        "groups": ["below_ebitda"],
        "sign": 1,
    },
    {"kind": "result", "key": "net_profit", "label": "Net profit", "formula": "ebitda - below", "final": True},
]
_TOKEN = re.compile(r"([+-]?)\s*([a-z_]+)")


def _eval(formula: str, values: dict[str, Decimal]) -> Decimal:
    total = D0
    for sign, key in _TOKEN.findall(formula.replace(" ", " ")):
        total += values.get(key, D0) * (-1 if sign == "-" else 1)
    return total


def _f(v: Decimal | None) -> float | None:
    return None if v is None else float(money(v))


def _accounts(db: Session, tenant_id: str) -> list[LedgerAccount]:
    return db.query(LedgerAccount).filter(LedgerAccount.tenant_id == tenant_id).order_by(LedgerAccount.code).all()


def _sums(db: Session, tenant_id: str, lo: date | None, hi: date | None, *, person_only: bool | None = None):
    """(account id) -> (debit, credit) over counted entries dated lo..hi (None = open end)."""
    q = (
        db.query(LedgerLine.account_id, func.coalesce(func.sum(LedgerLine.debit), 0), func.coalesce(func.sum(LedgerLine.credit), 0))
        .join(LedgerEntry, LedgerEntry.id == LedgerLine.entry_id)
        .filter(LedgerLine.tenant_id == tenant_id, LedgerEntry.tenant_id == tenant_id, LedgerEntry.status.in_(COUNTED))
    )
    if lo is not None:
        q = q.filter(LedgerEntry.entry_date >= lo)
    if hi is not None:
        q = q.filter(LedgerEntry.entry_date <= hi)
    if person_only is True:
        q = q.filter(LedgerEntry.source_type.in_(PERSON_SOURCES))
    elif person_only is False:
        q = q.filter(LedgerEntry.source_type.notin_(PERSON_SOURCES))
    return {aid: (Decimal(str(d)), Decimal(str(c))) for aid, d, c in q.group_by(LedgerLine.account_id)}


def _balance(acct: LedgerAccount, debit: Decimal, credit: Decimal) -> Decimal:
    """Shown the natural way round: assets and costs as debit balances, the rest as credit balances."""
    return debit - credit if acct.kind in DEBIT_NORMAL else credit - debit


def account_out(a: LedgerAccount, balance: Decimal | None = None) -> dict:
    return {
        "id": a.id,
        "code": a.code,
        "name": a.name,
        "kind": a.kind,
        "group": a.group_key,
        "section": ledger_chart.GROUPS.get(a.group_key, (a.kind, a.kind))[1],
        "system": a.system_key is not None,
        "system_key": a.system_key,
        "is_active": a.is_active,
        "balance": _f(balance),
    }


def chart(db: Session, tenant: Tenant, as_of: date) -> dict:
    sums = _sums(db, tenant.id, None, as_of)
    rows = []
    for a in _accounts(db, tenant.id):
        d, c = sums.get(a.id, (D0, D0))
        rows.append(account_out(a, _balance(a, d, c)))
    return {"as_of": as_of.isoformat(), "accounts": rows, "groups": ledger_chart.USER_GROUPS}


def trial_balance(db: Session, tenant: Tenant, lo: date, hi: date) -> dict:
    before = _sums(db, tenant.id, None, lo - timedelta(days=1))
    during = _sums(db, tenant.id, lo, hi)
    rows, tot = [], {"opening_dr": D0, "opening_cr": D0, "debit": D0, "credit": D0, "closing_dr": D0, "closing_cr": D0}
    for a in _accounts(db, tenant.id):
        od, oc = before.get(a.id, (D0, D0))
        d, c = during.get(a.id, (D0, D0))
        if not (od or oc or d or c):
            continue
        open_net, close_net = od - oc, od - oc + d - c
        row = {
            **account_out(a),
            "opening_dr": _f(max(open_net, D0)),
            "opening_cr": _f(max(-open_net, D0)),
            "debit": _f(d),
            "credit": _f(c),
            "closing_dr": _f(max(close_net, D0)),
            "closing_cr": _f(max(-close_net, D0)),
        }
        for k in tot:
            tot[k] += Decimal(str(row[k]))
        rows.append(row)
    return {
        "from": lo.isoformat(),
        "to": hi.isoformat(),
        "rows": rows,
        "totals": {k: _f(v) for k, v in tot.items()},
        "balanced": tot["debit"] == tot["credit"] and tot["closing_dr"] == tot["closing_cr"],
    }


def _entry_row(e: LedgerEntry, journals: dict[str, str]) -> dict:
    return {
        "id": e.id,
        "number": e.number,
        "date": e.entry_date.isoformat(),
        "journal": journals.get(e.journal_id),
        "status": e.status,
        "source_type": e.source_type,
        "source_id": e.source_id,
        "memo": e.memo,
        "reversal_of": e.reversal_of,
        "reversed_by": e.reversed_by,
        "reverse_on": e.reverse_on.isoformat() if e.reverse_on else None,
        "by_person": e.created_by is not None,
    }


def _journals(db: Session, tenant_id: str) -> dict[str, str]:
    return dict(db.query(LedgerJournal.id, LedgerJournal.code).filter(LedgerJournal.tenant_id == tenant_id))


def link_for(source_type: str, source_id: str, stay_id: str | None) -> str | None:
    """Where the record behind an entry lives in HAIP (screens link to it)."""
    sid = stay_id or (source_id.split(":")[0] if source_type == "booking_month" else None)
    if source_type in ("booking_month", "payment", "deposit_in", "deposit_out") and sid:
        return f"/dashboard/bookings/{sid}"
    if source_type in ("overhead", "meta_ads"):
        return "/dashboard/accounts?tab=expenses"
    if source_type == "bill" and sid:
        return f"/dashboard/bookings/{sid}"
    if source_type == "bill_payment":
        return "/dashboard/accounts?tab=bills"
    if source_type == "bank_line":
        return "/dashboard/accounts?tab=bank"
    return None


def entries(
    db: Session,
    tenant: Tenant,
    *,
    lo: date | None,
    hi: date | None,
    journal: str | None,
    source: str | None,
    corrections: bool,
    page: int,
    size: int = 50,
) -> dict:
    """The day book: newest first. Corrections (a reversed entry + its reversal) are hidden unless asked for."""
    journals = _journals(db, tenant.id)
    q = db.query(LedgerEntry).filter(LedgerEntry.tenant_id == tenant.id)
    if lo:
        q = q.filter(LedgerEntry.entry_date >= lo)
    if hi:
        q = q.filter(LedgerEntry.entry_date <= hi)
    if journal:
        jid = next((k for k, v in journals.items() if v == journal), "")
        q = q.filter(LedgerEntry.journal_id == jid)
    if source == "person":
        q = q.filter(LedgerEntry.source_type.in_(PERSON_SOURCES))
    elif source:
        q = q.filter(LedgerEntry.source_type == source)
    if not corrections:
        q = q.filter(LedgerEntry.status != "reversed", LedgerEntry.reversal_of.is_(None))
    total = q.count()
    rows = (
        q.order_by(LedgerEntry.entry_date.desc(), LedgerEntry.number.desc())
        .offset(max(0, page - 1) * size)
        .limit(size)
        .all()
    )
    amounts = dict(
        db.query(LedgerLine.entry_id, func.coalesce(func.sum(LedgerLine.debit), 0))
        .filter(LedgerLine.tenant_id == tenant.id, LedgerLine.entry_id.in_([e.id for e in rows] or [""]))
        .group_by(LedgerLine.entry_id)
    )
    out = []
    for e in rows:
        r = _entry_row(e, journals)
        r["amount"] = _f(Decimal(str(amounts.get(e.id, 0))))
        out.append(r)
    return {"total": total, "page": page, "size": size, "entries": out}


def entry_detail(db: Session, tenant: Tenant, entry_id: str) -> dict | None:
    e = db.query(LedgerEntry).filter(LedgerEntry.id == entry_id, LedgerEntry.tenant_id == tenant.id).first()
    if e is None:
        return None
    accts = {a.id: a for a in _accounts(db, tenant.id)}
    units = pnl.unit_names(db, tenant.id)
    lines = db.query(LedgerLine).filter(LedgerLine.entry_id == e.id).order_by(LedgerLine.line_no).all()
    out = _entry_row(e, _journals(db, tenant.id))
    stay = next((ln.stay_id for ln in lines if ln.stay_id), None)
    out["link"] = link_for(e.source_type, e.source_id, stay)
    out["lines"] = [
        {
            "account_id": ln.account_id,
            "account": f"{accts[ln.account_id].code} {accts[ln.account_id].name}" if ln.account_id in accts else "",
            "debit": _f(ln.debit),
            "credit": _f(ln.credit),
            "property_id": ln.property_id,
            "unit": units.get(ln.property_id) if ln.property_id else None,
            "stay_id": ln.stay_id,
            "text": ln.text,
        }
        for ln in lines
    ]
    return out


def account_ledger(db: Session, tenant: Tenant, account_id: str, lo: date, hi: date, limit: int = 500) -> dict | None:
    a = db.query(LedgerAccount).filter(LedgerAccount.id == account_id, LedgerAccount.tenant_id == tenant.id).first()
    if a is None:
        return None
    od, oc = _sums(db, tenant.id, None, lo - timedelta(days=1)).get(a.id, (D0, D0))
    running = _balance(a, od, oc)
    journals = _journals(db, tenant.id)
    rows = (
        db.query(LedgerLine, LedgerEntry)
        .join(LedgerEntry, LedgerEntry.id == LedgerLine.entry_id)
        .filter(
            LedgerLine.tenant_id == tenant.id,
            LedgerLine.account_id == a.id,
            LedgerEntry.status.in_(COUNTED),
            LedgerEntry.entry_date.between(lo, hi),
        )
        .order_by(LedgerEntry.entry_date, LedgerEntry.number, LedgerLine.line_no)
        .limit(limit + 1)
        .all()
    )
    out, opening = [], running
    for ln, e in rows[:limit]:
        running += _balance(a, money(ln.debit), money(ln.credit))
        out.append(
            {
                **_entry_row(e, journals),
                "debit": _f(ln.debit),
                "credit": _f(ln.credit),
                "balance": _f(running),
                "text": ln.text,
                "stay_id": ln.stay_id,
                "link": link_for(e.source_type, e.source_id, ln.stay_id),
            }
        )
    return {
        "account": account_out(a),
        "from": lo.isoformat(),
        "to": hi.isoformat(),
        "opening": _f(opening),
        "closing": _f(running),
        "lines": out,
        "capped": len(rows) > limit,
    }


# ── P&L from the ledger + the difference check ─────────────────────────────────────────────────────────────────────


def ledger_pnl(db: Session, tenant: Tenant, lo: date, hi: date) -> dict:
    sums = _sums(db, tenant.id, lo, hi)
    by_group: dict[str, list[tuple[LedgerAccount, Decimal]]] = defaultdict(list)
    for a in _accounts(db, tenant.id):
        d, c = sums.get(a.id, (D0, D0))
        if d or c:
            by_group[a.group_key].append((a, d - c))
    values: dict[str, Decimal] = {}
    rows: list[dict] = []
    for spec in PNL:
        if spec["kind"] == "section":
            lines = [(a, amt * spec["sign"]) for g in spec["groups"] for a, amt in by_group.get(g, [])]
            values[spec["key"]] = sum((v for _, v in lines), D0)
            if not lines:
                continue
            rows.append({"kind": "group", "label": spec["label"]})
            for a, v in sorted(lines, key=lambda x: x[0].code):
                rows.append({"kind": "line", "key": f"account:{a.id}", "label": a.name, "code": a.code, "amount": _f(v)})
            rows.append({"kind": "total", "key": spec["key"], "label": f"Total {spec['label'].lower()}", "amount": _f(values[spec["key"]])})
        else:
            values[spec["key"]] = _eval(spec["formula"], values)
            rows.append(
                {
                    "kind": "result",
                    "key": spec["key"],
                    "label": spec["label"],
                    "amount": _f(values[spec["key"]]),
                    "final": spec.get("final", False),
                }
            )
    return {"from": lo.isoformat(), "to": hi.isoformat(), "rows": rows, "values": {k: _f(v) for k, v in values.items()}}


def _ledger_by_key(db: Session, tenant_id: str, lo: date, hi: date) -> tuple[dict, dict, dict]:
    """Automatic entries only: P&L amount per system key, per booking (net, bills, fees), and person entries' P&L."""
    accts = {a.id: a for a in _accounts(db, tenant_id)}
    q = (
        db.query(LedgerLine, LedgerEntry.source_type)
        .join(LedgerEntry, LedgerEntry.id == LedgerLine.entry_id)
        .filter(
            LedgerLine.tenant_id == tenant_id,
            LedgerEntry.status.in_(COUNTED),
            LedgerEntry.entry_date.between(lo, hi),
        )
    )
    by_key: dict[str, Decimal] = defaultdict(lambda: D0)
    by_stay: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"net": D0, "bills": D0, "fees": D0})
    person: dict[str, Decimal] = defaultdict(lambda: D0)
    for ln, stype in q:
        a = accts.get(ln.account_id)
        if a is None or a.kind not in ("income", "expense") and a.system_key != "tax:output_gst":
            continue
        amt = money(ln.debit) - money(ln.credit)
        if stype in PERSON_SOURCES:
            person[f"{a.code} {a.name}"] += amt
            continue
        key = a.system_key or f"account:{a.code}"
        by_key[key] += amt
        if ln.stay_id and stype == "booking_month":
            if key.startswith("income:"):
                by_stay[ln.stay_id]["net"] -= amt
            elif key.startswith("bill:"):
                by_stay[ln.stay_id]["bills"] += amt
            elif key.startswith("fee:"):
                by_stay[ln.stay_id]["fees"] += amt
    return by_key, by_stay, person


def difference(db: Session, tenant: Tenant, month: str | None, today: date) -> dict:
    """Today's P&L (accounts_pnl) beside the ledger for one month, line by line and booking by booking. A booking whose
    entry is dated after today is "posts on <date>", not a difference. Zero everywhere = the screen may switch."""
    ms, me = pnl.month_bounds(month, today)
    data = pnl._load(db, tenant, ms, me)
    m = pnl._month(data, ms, me)
    by_key, by_stay, person = _ledger_by_key(db, tenant.id, ms, me)
    cfg = data.cfg

    waiting: dict[str, str] = {}
    from app.services.ledger_posting import _entry_day

    for sid, res in m["results"].items():
        b = data.bookings[sid]
        on = _entry_day(cfg, b, ms, me)
        if on > today:
            waiting[sid] = on.isoformat()

    def pnl_side() -> dict[str, Decimal]:
        out: dict[str, Decimal] = defaultdict(lambda: D0)
        for sid, res in m["results"].items():
            if sid in waiting:
                continue
            for st, v in res["streams"].items():
                out[f"income:{st}"] -= v["net"]
            out["tax:output_gst"] -= res["gst"]
            for cat, v in res["bills_by_category"].items():
                out[f"bill:{cat}"] += v
            out["fee:commission"] += res["commission"]
            out["fee:gateway"] += res["gateway"]
        for e in data.unit_bills:
            if ms <= pnl._bill_day(e) <= me:
                out[f"bill:{e.category}"] += pnl._bill_cost(e, cfg.claims_itc)
        for cat, v in m["overheads_by_category"].items():
            out[f"overhead:{cat}"] += v
        return out

    expect = pnl_side()
    labels = {row[1]: row[2] for row in ledger_chart.DEFAULT if row[1]}
    names = {a.system_key: a.name for a in _accounts(db, tenant.id) if a.system_key}
    rows = []
    for key in sorted(set(expect) | set(by_key)):
        e_amt, l_amt = money(expect.get(key, D0)), money(by_key.get(key, D0))
        if not e_amt and not l_amt:
            continue
        sign = -1 if key.startswith("income:") or key == "tax:output_gst" else 1
        tol = Decimal("0.01") * (len(m["results"]) + 1)
        rows.append(
            {
                "key": key,
                "label": names.get(key) or labels.get(key, key).format(core=pnl.core_label(tenant), stay_changes=""),
                "pnl": _f(e_amt * sign),
                "ledger": _f(l_amt * sign),
                "difference": _f((l_amt - e_amt) * sign),
                "ok": abs(l_amt - e_amt) <= tol,
            }
        )
    bookings = []
    for sid, res in m["results"].items():
        b = data.bookings[sid]
        led = by_stay.get(sid, {"net": D0, "bills": D0, "fees": D0})
        exp = {"net": res["net"], "bills": res["bills"], "fees": res["fees"]}
        if sid in waiting:
            bookings.append({"booking_id": sid, "guest": b.guest, "status": "waiting", "posts_on": waiting[sid]})
            continue
        diffs = {k: money(led[k]) - money(exp[k]) for k in exp}
        if any(abs(v) > Decimal("0.02") for v in diffs.values()):
            bookings.append(
                {
                    "booking_id": sid,
                    "guest": b.guest,
                    "status": "different",
                    "pnl": {k: _f(v) for k, v in exp.items()},
                    "ledger": {k: _f(v) for k, v in led.items()},
                }
            )
    ok = all(r["ok"] for r in rows) and not any(b["status"] == "different" for b in bookings)
    return {
        "month": ms.strftime("%Y-%m"),
        "ok": ok,
        "rows": rows,
        "bookings": bookings,
        "waiting": sum(1 for b in bookings if b["status"] == "waiting"),
        "person_entries": [{"account": k, "amount": _f(v)} for k, v in sorted(person.items()) if v],
    }


def to_check(db: Session, tenant: Tenant, start_on: date) -> list[dict]:
    """What the books hold on purpose but a person should know about (none of these is an error)."""
    out = []
    cancelled = [
        sid
        for (sid,) in db.query(Stay.id).filter(Stay.tenant_id == tenant.id, Stay.status == "cancelled")
    ]
    if cancelled:
        kept = D0
        n = 0
        for sid, kind, amt in db.query(StayPayment.stay_id, StayPayment.kind, StayPayment.amount).filter(
            StayPayment.tenant_id == tenant.id, StayPayment.stay_id.in_(cancelled), StayPayment.paid_on >= start_on
        ):
            kept += money(amt) * (-1 if kind == "refund" else 1)
            n += 1
        if kept > 0:
            out.append(
                {
                    "key": "cancelled_money",
                    "label": "Money kept from cancelled bookings",
                    "amount": _f(kept),
                    "detail": "Left in money received in advance. Not counted as income yet.",
                }
            )
    kept_dep = D0
    for d in db.query(StayDeposit).filter(StayDeposit.tenant_id == tenant.id, StayDeposit.status.in_(("released", "forfeited"))):
        kept_dep += money(d.amount) if d.status == "forfeited" else money(d.deducted)
    if kept_dep > 0:
        out.append(
            {
                "key": "deposit_kept",
                "label": "Deposit money kept for damage",
                "amount": _f(kept_dep),
                "detail": "Left in security deposits held. Not counted as income yet.",
            }
        )
    accts = ledger_chart.accounts_by_key(db, tenant.id)
    sums = _sums(db, tenant.id, None, None)
    for key, label, detail in (
        ("paid_unrecorded", "Bills not yet matched to a bank or cash account", "Bills marked paid without saying from where. Pick the bank or cash on the bill, or match it on the Bank tab."),
        ("bills_pending", "Bills waiting for their booking", "They move into costs in the month the booking counts. Bills on a cancelled booking stay here."),
    ):
        a = accts.get(key)
        if a is not None:
            d, c = sums.get(a.id, (D0, D0))
            bal = _balance(a, d, c)
            if bal:
                out.append({"key": key, "label": label, "amount": _f(bal), "detail": detail})
    return out
