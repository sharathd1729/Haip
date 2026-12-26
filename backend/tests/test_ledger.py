"""Accounts ledger (Phase 1): posting rules, idempotent sync, never-edited entries, the difference check against today's
P&L, manual journals, opening balances and the /accounts/ledger endpoints. Fixed dates (books from 1 Oct 2026, today
13 Dec 2026) so nothing depends on the machine clock."""

import uuid
from datetime import date
from decimal import Decimal

import pytest

from app.models.account_expense import AccountExpense
from app.models.ad_metrics import AdMetric
from app.models.audit_event import AuditEvent as AuditLog
from app.models.ledger import LedgerAccount, LedgerEntry, LedgerLine
from app.models.stay_finance import StayDeposit, StayPayment
from app.models.tenant import Tenant
from app.services import ledger_chart, ledger_manual, ledger_reports, ledger_service
from app.schemas.ledger import JournalIn, OpeningIn
from tests.conftest import seed_capabilities
from tests.test_accounts_pnl import NOV, TODAY, _bill, _file, _h, _kabir, _role, _setup, _stay

pytestmark = pytest.mark.usefixtures("capabilities_seeded")
START = date(2026, 10, 1)


def _start(db, tenant):
    ledger_service.start_books(db, tenant, None, START)
    db.flush()
    return ledger_service.sync(db, tenant, TODAY)


def _bal(db, tenant, key, hi=TODAY, lo=None):
    a = ledger_chart.accounts_by_key(db, tenant.id)[key]
    d, c = ledger_reports._sums(db, tenant.id, lo, hi).get(a.id, (Decimal(0), Decimal(0)))
    return ledger_reports._balance(a, d, c)


def _nov(db, tenant):
    prop = _setup(db, tenant)
    s = _kabir(db, tenant, prop)
    db.add_all([
        StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=56000, method="razorpay", paid_on=date(2026, 10, 20)),
        StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=56000, method="cash", paid_on=date(2026, 11, 8)),
        StayDeposit(tenant_id=tenant.id, stay_id=s.id, amount=10000, status="held", method="cash",
                    collected_on=date(2026, 11, 8)),
        AccountExpense(tenant_id=tenant.id, label="Salaries", category="salaries", amount=180000,
                       spent_on=date(2026, 10, 1), repeats="monthly"),
        AdMetric(tenant_id=tenant.id, ad_account_id="act_1", date=date(2026, 11, 3), ad_id="a1", spend=1500),
    ])
    db.flush()
    return prop, s


# ── Posting ─────────────────────────────────────────────────────────────────────────────────────────────────────────


def test_sync_posts_balanced_entries_that_match_the_pnl(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _, s = _nov(db, tenant)
    out = _start(db, tenant)
    assert out["errors"] == [] and out["posted"] > 0

    for e in db.query(LedgerEntry).filter(LedgerEntry.tenant_id == tenant.id):
        lines = db.query(LedgerLine).filter(LedgerLine.entry_id == e.id).all()
        assert sum(ln.debit for ln in lines) == sum(ln.credit for ln in lines) > 0

    check = ledger_reports.difference(db, tenant, NOV, TODAY)
    assert check["ok"], check
    stmt = ledger_reports.ledger_pnl(db, tenant, date(2026, 11, 1), date(2026, 11, 30))["values"]
    assert stmt["income"] == 100000.0
    assert stmt["direct"] == 20700.0                                   # fuel + groceries, moved from "waiting" on check-in
    assert stmt["running"] == 181500.0                                 # salaries + Meta ads
    assert stmt["net_profit"] == pytest.approx(100000 - 20700 - 181500)

    assert _bal(db, tenant, "advances") == 0                           # 1,12,000 paid, 1,12,000 earned
    assert _bal(db, tenant, "tax:output_gst") == 12000
    assert _bal(db, tenant, "cash") == 56000 + 10000                   # cash payment + deposit
    assert _bal(db, tenant, "clearing:razorpay") == 56000
    assert _bal(db, tenant, "deposits_held") == 10000                  # never income
    assert _bal(db, tenant, "bills_pending") == 0
    tb = ledger_reports.trial_balance(db, tenant, START, TODAY)
    assert tb["balanced"]


def test_sync_twice_posts_nothing_and_a_change_is_reversed_not_edited(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _, s = _nov(db, tenant)
    _start(db, tenant)
    again = ledger_service.sync(db, tenant, TODAY)
    assert again["posted"] == 0 and again["reversed"] == 0

    old = db.query(LedgerEntry).filter(LedgerEntry.tenant_id == tenant.id, LedgerEntry.source_type == "booking_month").one()
    old_lines = [(ln.account_id, ln.debit, ln.credit) for ln in ledger_service.entry_lines(db, old)]
    s.total_amount = 91520                                               # trip price cut by 4,480 (GST inside)
    db.flush()
    out = ledger_service.sync(db, tenant, TODAY)
    assert out["reversed"] == 1 and out["posted"] == 1
    db.refresh(old)
    assert old.status == "reversed" and old.reversed_by
    assert [(ln.account_id, ln.debit, ln.credit) for ln in ledger_service.entry_lines(db, old)] == old_lines
    rev = db.get(LedgerEntry, old.reversed_by)
    assert rev.reversal_of == old.id and rev.entry_date == old.entry_date
    assert ledger_reports.difference(db, tenant, NOV, TODAY)["ok"]
    assert _bal(db, tenant, "advances") == 4480                          # the guest paid 4,480 more than now owed


def test_a_posted_line_or_entry_cannot_be_edited(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _nov(db, tenant)
    _start(db, tenant)
    ln = db.query(LedgerLine).filter(LedgerLine.tenant_id == tenant.id).first()
    with pytest.raises(ValueError), db.begin_nested():
        ln.debit = Decimal("1.00")
        db.flush()
    e = db.query(LedgerEntry).filter(LedgerEntry.tenant_id == tenant.id).first()
    with pytest.raises(ValueError), db.begin_nested():
        e.memo = "changed"
        db.flush()


def test_cancellation_money_and_deposit_kept_are_not_income(db, tenant_and_user):
    """Owner, 15 Dec 2026: "leave it for now"."""
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    gone = _stay(db, tenant.id, prop, date(2026, 11, 20), date(2026, 11, 22), 30000, status="cancelled")
    kept = _stay(db, tenant.id, prop, date(2026, 11, 2), date(2026, 11, 4), 20000, gst=0)
    db.add_all([
        StayPayment(tenant_id=tenant.id, stay_id=gone.id, amount=10000, method="upi", paid_on=date(2026, 11, 1)),
        StayPayment(tenant_id=tenant.id, stay_id=kept.id, amount=20000, method="upi", paid_on=date(2026, 11, 1)),
        StayDeposit(tenant_id=tenant.id, stay_id=kept.id, amount=5000, status="released", deducted=1500,
                    method="upi", collected_on=date(2026, 11, 2), resolved_on=date(2026, 11, 5)),
    ])
    db.flush()
    _start(db, tenant)
    stmt = ledger_reports.ledger_pnl(db, tenant, date(2026, 11, 1), date(2026, 11, 30))["values"]
    assert stmt["income"] == 20000.0 and stmt["other_income"] == 0.0
    assert _bal(db, tenant, "advances") == 10000                         # the cancelled booking's money waits here
    assert _bal(db, tenant, "deposits_held") == 1500                     # only 3,500 went back
    assert _bal(db, tenant, "bank:default") == 10000 + 20000 + 5000 - 3500
    checks = {c["key"]: c for c in ledger_reports.to_check(db, tenant, START)}
    assert checks["cancelled_money"]["amount"] == 10000.0 and checks["deposit_kept"]["amount"] == 1500.0


def test_nights_basis_and_entries_wait_for_their_day(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant, basis="nights")
    s = _stay(db, tenant.id, prop, date(2026, 11, 30), date(2026, 12, 2), 20000, gst=0)
    later = _stay(db, tenant.id, prop, date(2026, 12, 20), date(2026, 12, 22), 30000, gst=0)
    db.flush()
    _start(db, tenant)
    ids = {e.source_id for e in db.query(LedgerEntry).filter(LedgerEntry.source_type == "booking_month")}
    assert ids == {f"{s.id}:2026-11", f"{s.id}:2026-12"}               # Dec 20 has not come yet
    dec = ledger_reports.difference(db, tenant, "2026-12", TODAY)
    assert dec["ok"] and dec["waiting"] == 1
    assert next(b for b in dec["bookings"] if b["booking_id"] == later.id)["posts_on"] == "2026-12-21"


def test_input_gst_and_fee_estimates(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant, claims_itc=True, channel_fees={"Airbnb": Decimal(15)}, gateway_fee_percent=Decimal(2))
    s = _stay(db, tenant.id, prop, date(2026, 11, 5), date(2026, 11, 7), 11200, channel="Airbnb")
    db.add(StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=11200, method="razorpay", paid_on=date(2026, 11, 1)))
    _bill(db, _file(db, s), "fuel", 11800, gst=1800)
    db.flush()
    _start(db, tenant)
    assert ledger_reports.difference(db, tenant, NOV, TODAY)["ok"]
    assert _bal(db, tenant, "tax:input_gst") == 1800
    assert _bal(db, tenant, "fee:commission") == 1500 and _bal(db, tenant, "accrued") == 1500
    assert _bal(db, tenant, "clearing:razorpay") == Decimal("11200") - Decimal("224")
    assert _bal(db, tenant, "paid_unrecorded") == 11800


# ── People's entries ────────────────────────────────────────────────────────────────────────────────────────────────


def _acct(db, tenant, key):
    return ledger_chart.accounts_by_key(db, tenant.id)[key].id


def test_manual_journal_draft_post_and_self_reversal(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    _start(db, tenant)
    lines = [{"account_id": _acct(db, tenant, "overhead:utilities"), "debit": "8000"},
             {"account_id": _acct(db, tenant, "accrued"), "credit": "7000"}]
    draft = ledger_manual.save_journal(db, tenant, None, JournalIn(entry_date=date(2026, 11, 30), memo="Power, Nov",
                                                                    lines=lines))
    assert draft.status == "draft" and draft.number is None              # a draft may not balance yet
    with pytest.raises(Exception) as err:
        ledger_manual.save_journal(db, tenant, None, JournalIn(entry_date=date(2026, 11, 30), memo="x", lines=lines, post=True),
                                   draft=draft)
    assert "differ" in str(err.value.detail)
    lines[1]["credit"] = "8000"
    posted = ledger_manual.save_journal(
        db, tenant, None,
        JournalIn(entry_date=date(2026, 11, 30), memo="Power, Nov", lines=lines, post=True, reverse_on=date(2026, 12, 1)),
        draft=draft,
    )
    assert posted.status == "posted" and posted.number.startswith("MSC/")
    assert db.get(LedgerEntry, draft.id) is None
    ledger_service.sync(db, tenant, TODAY)                                # 1 Dec has passed: the accrual cancels itself
    db.refresh(posted)
    assert posted.status == "reversed"
    assert _bal(db, tenant, "overhead:utilities", hi=date(2026, 11, 30)) == 8000
    assert _bal(db, tenant, "overhead:utilities") == 0


def test_opening_balances_plug_the_difference_and_replace(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    _start(db, tenant)
    e = ledger_manual.save_opening(db, tenant, None, OpeningIn(lines=[
        {"account_id": _acct(db, tenant, "bank:default"), "debit": "250000"},
        {"account_id": _acct(db, tenant, "equity:capital"), "credit": "200000"},
    ]))
    assert e.entry_date == START
    assert _bal(db, tenant, "equity:opening_difference") == 50000
    ledger_manual.save_opening(db, tenant, None, OpeningIn(lines=[
        {"account_id": _acct(db, tenant, "bank:default"), "debit": "200000"},
        {"account_id": _acct(db, tenant, "equity:capital"), "credit": "200000"},
    ]))
    assert _bal(db, tenant, "equity:opening_difference") == 0 and _bal(db, tenant, "bank:default") == 200000
    db.flush()
    assert db.query(AuditLog).filter(AuditLog.tenant_id == tenant.id, AuditLog.action == "ledger.opening_saved").count() == 2


def test_other_workspace_sees_none_of_it(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _nov(db, tenant)
    _start(db, tenant)
    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(other)
    db.flush()
    assert ledger_service.sync(db, other, TODAY) == {"skipped": "no_books"}
    ledger_service.start_books(db, other, None, START)
    assert ledger_service.sync(db, other, TODAY)["posted"] == 0
    assert ledger_reports.trial_balance(db, other, START, TODAY)["rows"] == []


# ── Endpoints ───────────────────────────────────────────────────────────────────────────────────────────────────────


def test_endpoints_start_read_roles_and_cross_tenant(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _nov(db, tenant)
    db.commit()
    h = _h(tenant_and_user)
    assert client.get("/api/v1/accounts/ledger/status", headers=h).json()["on"] is False
    assert client.post("/api/v1/accounts/ledger/start", json={"start_on": "2026-10-15"}, headers=h).status_code == 422
    marketing = _role(db, tenant.id, "marketing")
    assert client.post("/api/v1/accounts/ledger/start", json={"start_on": "2026-10-01"}, headers=marketing).status_code == 403
    r = client.post("/api/v1/accounts/ledger/start", json={"start_on": "2026-10-01"}, headers=h)
    assert r.status_code == 201, r.text
    assert r.json()["on"] is True and r.json()["last_sync"]["posted"] > 0
    assert client.post("/api/v1/accounts/ledger/start", json={"start_on": "2026-10-01"}, headers=h).status_code == 409

    assert client.get("/api/v1/accounts/ledger/accounts", headers=marketing).status_code == 200
    assert client.get("/api/v1/accounts/ledger/accounts", headers=_role(db, tenant.id, "reservations")).status_code == 403
    tb = client.get("/api/v1/accounts/ledger/trial-balance?from=2026-10-01&to=2026-12-13", headers=h).json()
    assert tb["balanced"] and tb["rows"]
    day = client.get("/api/v1/accounts/ledger/entries", headers=h).json()
    assert day["total"] > 0
    one = client.get(f"/api/v1/accounts/ledger/entries/{day['entries'][0]['id']}", headers=h).json()
    assert one["lines"] and "phone" not in str(one).lower()
    p = client.get(f"/api/v1/accounts/ledger/pnl?month={NOV}", headers=h).json()
    assert p["check"]["ok"] and p["statement"]["values"]["income"] == 100000.0

    auto = day["entries"][0]["id"]
    rv = client.post(f"/api/v1/accounts/ledger/entries/{auto}/reverse", json={"reason": "test"}, headers=h)
    assert rv.status_code == 409                                         # HAIP's own entries correct themselves

    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(other)
    db.commit()
    seed_capabilities(db, other.id)
    stranger = _role(db, other.id, "owner")
    assert client.get(f"/api/v1/accounts/ledger/entries/{auto}", headers=stranger).status_code == 404
    assert client.get("/api/v1/accounts/ledger/accounts", headers=stranger).status_code == 409   # no books there

    assert client.post("/api/v1/accounts/ledger/reset", json={"confirm": "RESET"},
                       headers=_role(db, tenant.id, "manager")).status_code == 403
    r = client.post("/api/v1/accounts/ledger/reset", json={"confirm": "RESET"}, headers=h)
    assert r.status_code == 200 and r.json()["on"] is False and r.json()["removed"] > 0
    assert db.query(LedgerAccount).filter(LedgerAccount.tenant_id == tenant.id).count() > 0      # the chart stays


def test_manual_journal_endpoint_and_account_add(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    db.commit()
    h = _h(tenant_and_user)
    client.post("/api/v1/accounts/ledger/start", json={"start_on": "2026-10-01"}, headers=h)
    r = client.post("/api/v1/accounts/ledger/accounts", json={"name": "HDFC current account", "group": "bank"}, headers=h)
    assert r.status_code == 201 and r.json()["code"] == "1101"
    loan = client.post("/api/v1/accounts/ledger/accounts", json={"name": "Vehicle loan", "group": "loans"}, headers=h).json()
    body = {"entry_date": "2026-11-15", "memo": "Loan received", "post": True,
            "lines": [{"account_id": r.json()["id"], "debit": 500000}, {"account_id": loan["id"], "credit": 500000}]}
    e = client.post("/api/v1/accounts/ledger/entries", json=body, headers=h)
    assert e.status_code == 201 and e.json()["status"] == "posted"
    assert client.post("/api/v1/accounts/ledger/entries", json={**body, "entry_date": "2026-09-30"},
                       headers=h).status_code == 422                     # before the books start
    sys_bank = next(a for a in client.get("/api/v1/accounts/ledger/accounts", headers=h).json()["accounts"]
                    if a["code"] == "1100")
    assert client.patch(f"/api/v1/accounts/ledger/accounts/{sys_bank['id']}", json={"is_active": False},
                        headers=h).status_code == 409
    rv = client.post(f"/api/v1/accounts/ledger/entries/{e.json()['id']}/reverse", json={"reason": "typed twice"}, headers=h)
    assert rv.status_code == 200 and rv.json()["reversal_of"] == e.json()["id"]


def test_postgres_refuses_an_entry_that_does_not_balance(db, tenant_and_user):
    """Below the ORM guard: even a raw UPDATE that unbalances a posted entry is refused (migration 232's trigger)."""
    if db.bind.dialect.name != "postgresql":
        pytest.skip("the balance trigger exists on PostgreSQL only")
    from sqlalchemy import text
    from sqlalchemy.exc import DBAPIError

    tenant = tenant_and_user["tenant"]
    _nov(db, tenant)
    _start(db, tenant)
    ln = db.query(LedgerLine).filter(LedgerLine.tenant_id == tenant.id, LedgerLine.debit > 0).first()
    with pytest.raises(DBAPIError, match="does not balance"), db.begin_nested():
        db.execute(text("UPDATE ledger_lines SET debit = debit + 1 WHERE id = :i"), {"i": ln.id})
        db.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))


def test_an_approved_guest_compensation_is_posted_balanced_and_never_reversed_by_sync(db, tenant_and_user):
    from datetime import UTC, datetime

    from app.models.ops_files import GuestCompensation
    from app.schemas.ops_files import CompensationIn
    from app.services import guest_compensation_service as gcs
    from tests.test_ops_files import _actor_u1

    tenant = tenant_and_user["tenant"]
    _, s = _nov(db, tenant)
    _start(db, tenant)
    actor = tenant_and_user["user"].id
    c = gcs.create(db, tenant.id, CompensationIn(stay_id=s.id, kind="discount", amount_paise=500000, reason="AC was warm"),
                   actor_user_id=actor)
    gcs.approve(db, tenant.id, c.id, actor_user_id=actor, now=datetime(2026, 11, 15, 6, 0, tzinfo=UTC))
    db.flush()
    assert c.status == "posted" and c.ledger_entry_id
    entry = db.get(LedgerEntry, c.ledger_entry_id)
    lines = db.query(LedgerLine).filter(LedgerLine.entry_id == entry.id).all()
    assert entry.source_type == "guest_compensation" and entry.status == "posted" and entry.entry_date == date(2026, 11, 15)
    assert sum(ln.debit for ln in lines) == sum(ln.credit for ln in lines) == Decimal("5000.00")
    assert _bal(db, tenant, "other:compensation") == Decimal("5000.00")

    out = ledger_service.sync(db, tenant, TODAY)                  # expected() re-derives the same entry
    assert out["errors"] == [] and out["posted"] == 0 and out["reversed"] == 0
    live = db.query(LedgerEntry).filter_by(tenant_id=tenant.id, source_type="guest_compensation").all()
    assert [(e.id, e.status) for e in live] == [(entry.id, "posted")]
    assert db.query(GuestCompensation).filter_by(id=c.id).one().ledger_entry_id == entry.id
