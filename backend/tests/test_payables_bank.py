"""Accounts Phases 3 and 4: vendors, bills, paying them with TDS, statement import, matching, Razorpay real fees and
payouts, reconciliation, and the /accounts money endpoints. Service tests use fixed dates (books from 1 Oct 2026, today
13 Dec 2026); endpoint tests use the workspace's own today."""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.models.account_expense import AccountExpense
from app.models.banking import BankStatementLine
from app.models.ledger import LedgerEntry, LedgerLine
from app.models.payables import MoneyParty, PaymentFee, RazorpaySettlement
from app.models.stay_finance import StayPayment
from app.models.tenant import Tenant
from app.schemas.banking import BankAccountIn, MatchIn, RuleIn
from app.schemas.payables import BillPatch, PayIn, PayLine, VendorIn
from app.services import (
    accounts_pnl,
    bank_import,
    bank_matching,
    bank_reconcile,
    bill_receipts,
    ledger_chart,
    ledger_service,
    payables,
    razorpay_fees,
    tds,
)
from tests.conftest import seed_capabilities
from tests.test_accounts_pnl import TODAY, _h, _kabir, _role, _setup
from tests.test_ledger import _bal, _start

pytestmark = pytest.mark.usefixtures("capabilities_seeded")

CSV = b"""HDFC BANK Ltd.
Account No : XXXXXXXX4821
,,,,,,
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/12/26,UPI/ARJUN M/advance,UTR001,01/12/26,,"25,000.00","1,25,000.00"
03/12/26,ACH D- BESCOM ELECTRICITY,ACH77,03/12/26,"14,820.00",,"1,10,180.00"
05/12/26,NEFT SRI LAKSHMI LINEN,N123,05/12/26,"9,440.00",,"1,00,740.00"
07/12/26,SMS CHARGES QTR,,07/12/26,59.00,,"1,00,681.00"
"""


def _vendor(db, tenant, **kw):
    body = VendorIn(name=kw.pop("name", "Sri Lakshmi Linen"), **kw)
    return payables.add_vendor(db, tenant, None, body)


def _owed_bill(db, tenant, vendor, amount=9440, gst=1440, on=date(2026, 11, 26)):
    e = AccountExpense(tenant_id=tenant.id, label="Linen wash", category="maintenance", amount=amount, gst_amount=gst,
                       spent_on=on, repeats="none", party_id=vendor.id, vendor=vendor.name, bill_number="LIN-2211",
                       settle="owed", due_on=on + timedelta(days=10))
    db.add(e)
    db.flush()
    return e, f"{e.id}:{on:%Y-%m}"


def _bank(db, tenant, name="HDFC current"):
    return bank_import.add_account(db, tenant, None, BankAccountIn(name=name, bank="hdfc", last4="4821"))


# ── Vendors and TDS ─────────────────────────────────────────────────────────────────────────────────────────────────


def test_vendor_pan_is_encrypted_and_checked_against_the_gstin(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    v = _vendor(db, tenant, gstin="29ABCDE1234F1ZW", tds_section="194C")
    assert v.pan_last4 == "234F" and v.pan_enc and "ABCDE1234F" not in v.pan_enc
    assert payables.pan_of(v) == "ABCDE1234F"
    with pytest.raises(ValueError):
        VendorIn(name="X", gstin="29ABCDE1234F1ZW", pan="ZZZZZ9999Z")
    assert tds.rate("194C", "ABCPE1234F") == 1           # a person's PAN
    assert tds.rate("194C", "ABCDE1234F") == 2
    assert tds.rate("194J", None) == 20                  # no PAN
    assert tds.due_date(date(2026, 11, 20)) == date(2026, 12, 7)
    assert tds.due_date(date(2027, 3, 3)) == date(2027, 4, 30)


# ── Bills and paying them ───────────────────────────────────────────────────────────────────────────────────────────


def test_an_owed_bill_posts_to_vendors_and_a_payment_with_tds_clears_it(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant, claims_itc=True)
    _start(db, tenant)
    v = _vendor(db, tenant, tds_section="194C")
    _e, ref = _owed_bill(db, tenant, v)
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 9440
    assert _bal(db, tenant, "tax:input_gst") == 1440

    rows = payables.list_bills(db, tenant, TODAY, status="unpaid")["bills"]
    assert [r["bill_ref"] for r in rows] == [ref] and rows[0]["overdue"] is True and rows[0]["open"] == 9440

    bank = ledger_chart.accounts_by_key(db, tenant.id)["bank:default"]
    with pytest.raises(HTTPException) as too_much:
        payables.pay(db, tenant, None, PayIn(paid_on=TODAY, account_id=bank.id,
                                              lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=9500)]), TODAY)
    assert too_much.value.status_code == 422
    p = payables.pay(db, tenant, None, PayIn(paid_on=TODAY, account_id=bank.id, tds_amount=160, tds_section="194C",
                                              lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=9440)]), TODAY)
    assert p.amount == Decimal("9280.00")
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 0
    assert _bal(db, tenant, "tax:tds_payable") == 160
    entry = db.query(LedgerEntry).filter(LedgerEntry.tenant_id == tenant.id, LedgerEntry.source_type == "bill_payment").one()
    lines = db.query(LedgerLine).filter(LedgerLine.entry_id == entry.id).all()
    assert sum(ln.debit for ln in lines) == sum(ln.credit for ln in lines) == Decimal("9440.00")
    assert payables.bill_detail(db, tenant, "overhead", ref, TODAY)["status"] == "paid"
    s = payables.summary(db, tenant, TODAY)
    assert s["tds_to_pay"][0]["total"] == 160 and s["tds_to_pay"][0]["due_on"] == "2027-01-07"

    payables.void_payment(db, tenant, None, p, "typed twice")
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 9440
    assert payables.bill_detail(db, tenant, "overhead", ref, TODAY)["status"] == "unpaid"


def test_a_bill_paid_on_the_spot_credits_that_account_and_an_unrecorded_one_stays_as_before(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    _start(db, tenant)
    cash = ledger_chart.accounts_by_key(db, tenant.id)["cash"]
    e = AccountExpense(tenant_id=tenant.id, label="Diesel", category="other", amount=2000, spent_on=date(2026, 12, 2),
                       repeats="none")
    db.add(e)
    db.flush()
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "paid_unrecorded") == 2000
    out = payables.update_bill(db, tenant, None, "overhead", f"{e.id}:2026-12",
                               BillPatch(settle="paid", paid_from_account_id=cash.id), TODAY)
    assert out["status"] == "paid"
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "paid_unrecorded") == 0
    assert _bal(db, tenant, "cash") == -2000


def test_a_cost_with_payments_cannot_be_removed_or_switched_to_paid(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    _start(db, tenant)
    v = _vendor(db, tenant)
    e, ref = _owed_bill(db, tenant, v)
    bank = ledger_chart.accounts_by_key(db, tenant.id)["bank:default"]
    payables.pay(db, tenant, None, PayIn(paid_on=TODAY, account_id=bank.id,
                                          lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=1000)]), TODAY)
    assert payables.bill_detail(db, tenant, "overhead", ref, TODAY)["status"] == "part_paid"
    with pytest.raises(HTTPException) as gone:
        accounts_pnl.remove_expense(db, tenant, None, e)
    assert gone.value.status_code == 409
    with pytest.raises(HTTPException) as switch:
        payables.update_bill(db, tenant, None, "overhead", ref, BillPatch(settle="paid", paid_from_account_id=bank.id), TODAY)
    assert switch.value.status_code == 409


def test_the_receipt_read_only_suggests_fields():
    out = bill_receipts.read(_png(), describe=lambda j, p: ({
        "vendor": "CoolAir Services", "gstin": "29ABCDE1234F1ZW", "bill_number": "2026/883", "date": "2026-11-21",
        "total_inr": "7,080", "gst_inr": 1080, "category": "maintenance", "summary": "AC service", "confidence": 0.92,
    }, {}))
    assert out["vendor"] == "CoolAir Services" and out["amount"] == 7080 and out["gst_amount"] == 1080
    assert out["bill_date"] == "2026-11-21" and out["confident"]
    bad = bill_receipts.clean({"gstin": "29XXXXX", "gst_inr": 9000, "total_inr": 100, "category": "jewellery"})
    assert bad["gstin"] is None and bad["gst_amount"] is None and bad["category"] == "other"


def _png() -> bytes:
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (40, 40), "white").save(buf, "PNG")
    return buf.getvalue()


# ── Statement import ────────────────────────────────────────────────────────────────────────────────────────────────


def test_statement_import_finds_the_columns_and_never_adds_a_line_twice(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    _start(db, tenant)
    a = _bank(db, tenant)
    pv = bank_import.preview(db, tenant, a, CSV, "hdfc.csv", None)
    assert pv["lines"] == 4 and pv["new"] == 4 and pv["money_in"] == 25000 and pv["money_out"] == 24319
    assert pv["columns"]["date"] == "Date" and pv["columns"]["debit"] == "Withdrawal Amt."
    imp = bank_import.import_file(db, tenant, None, a, CSV, "hdfc.csv", None)
    assert imp.added == 4
    again = bank_import.import_file(db, tenant, None, a, CSV, "hdfc.csv", None)
    assert again.added == 0 and again.duplicates == 4
    ln = db.query(BankStatementLine).filter(BankStatementLine.bank_account_id == a.id).order_by(BankStatementLine.line_date).first()
    assert ln.amount == Decimal("25000.00") and "ARJUN" not in (ln.description_enc or "")
    assert bank_import.description(ln) == "UPI/ARJUN M/advance"
    with pytest.raises(HTTPException) as nothing:
        bank_import.parse(b"a,b\n1,2\n", "x.csv")
    assert nothing.value.status_code == 422 and nothing.value.detail["code"] == "map_columns"
    assert bank_import.undo_last_import(db, tenant, None, a)["removed"] == 0      # the second import added nothing
    newest_first = (
        b"Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance\n"
        b"02/12/26,SECOND,100.00,,900.00\n02/12/26,FIRST,,500.00,1000.00\n01/12/26,OPEN,,500.00,500.00\n"
    )
    rows, _, _ = bank_import.parse(newest_first, "x.csv")
    assert [r["description"] for r in rows] == ["OPEN", "FIRST", "SECOND"]       # oldest first, the day's order kept
    b2 = _bank(db, tenant, "Second bank")
    bank_import.import_file(db, tenant, None, b2, newest_first, "x.csv", None)
    assert bank_reconcile.statement_closing(db, tenant.id, b2.id, date(2026, 12, 2)) == Decimal("900.00")


def test_matching_a_guest_payment_moves_it_to_that_bank_and_rules_post_costs(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    s = _kabir(db, tenant, prop)
    pay = StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=25000, method="upi", paid_on=date(2026, 12, 1))
    db.add(pay)
    db.flush()
    _start(db, tenant)
    a = _bank(db, tenant)
    power = ledger_chart.accounts_by_key(db, tenant.id)["overhead:utilities"]
    bank_matching.save_rule(db, tenant, None, RuleIn(name="Electricity", contains="bescom", direction="out",
                                                     account_id=power.id, auto=True))
    v = _vendor(db, tenant)
    _owed_bill(db, tenant, v)
    bank_import.import_file(db, tenant, None, a, CSV, "hdfc.csv", None)
    lines = {bank_import.description(ln): ln for ln in db.query(BankStatementLine).filter(BankStatementLine.bank_account_id == a.id)}
    advance = lines["UPI/ARJUN M/advance"]
    assert advance.state == "suggested" and advance.suggestion["kind"] == "payment" and advance.suggestion["ref"] == pay.id
    assert lines["ACH D- BESCOM ELECTRICITY"].state == "matched"                 # the rule matched it by itself
    linen = lines["NEFT SRI LAKSHMI LINEN"]
    assert linen.suggestion["kind"] == "pay_bill"

    bank_matching.match(db, tenant, None, a, advance, MatchIn(kind="payment", ref=pay.id), TODAY)
    with pytest.raises(HTTPException) as twice:
        bank_matching.match(db, tenant, None, a, lines["SMS CHARGES QTR"], MatchIn(kind="payment", ref=pay.id), TODAY)
    assert twice.value.status_code == 409
    t, r = linen.suggestion["ref"].split("|", 1)
    bank_matching.match(db, tenant, None, a, linen,
                        MatchIn(kind="pay_bill", bills=[PayLine(bill_type=t, bill_ref=r, amount=9440)]), TODAY)
    fee = ledger_chart.accounts_by_key(db, tenant.id)["overhead:other"]
    bank_matching.match(db, tenant, None, a, lines["SMS CHARGES QTR"], MatchIn(kind="account", ref=fee.id), TODAY)
    out = ledger_service.sync(db, tenant, TODAY)
    assert out["errors"] == []
    from app.models.ledger import LedgerAccount

    hdfc = db.get(LedgerAccount, a.ledger_account_id)
    from app.services.ledger_reports import _sums

    d, c = _sums(db, tenant.id, None, TODAY).get(hdfc.id)
    assert d - c == Decimal("25000") - Decimal("14820") - Decimal("9440") - Decimal("59")
    assert _bal(db, tenant, "payable:vendors") == 0

    st = bank_reconcile.status(db, tenant, a, date(2026, 12, 7))
    assert st["difference"] == 1_00_681 - 681 and not st["can_save"]           # the statement started at 1,00,000
    # Opening balance of the bank in the books -> the difference closes.
    from app.schemas.ledger import OpeningIn
    from app.services import ledger_manual

    ledger_manual.save_opening(db, tenant, None, OpeningIn(lines=[{"account_id": hdfc.id, "debit": "100000", "credit": "0"}]))
    ledger_service.sync(db, tenant, TODAY)
    st = bank_reconcile.status(db, tenant, a, date(2026, 12, 7))
    assert st["difference"] == 0 and st["can_save"], st
    rec = bank_reconcile.save(db, tenant, None, a, date(2026, 12, 7), None, None)
    with pytest.raises(HTTPException) as locked:
        bank_matching.undo(db, tenant, None, a, advance, TODAY)
    assert locked.value.status_code == 409
    bank_reconcile.undo(db, tenant, None, a, rec.id)
    bank_matching.undo(db, tenant, None, a, linen, TODAY)                     # the payment it made is voided
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 9440


def test_razorpay_real_fees_replace_the_estimate_and_the_payout_clears_razorpay(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant, gateway_fee_percent=2, claims_itc=True)
    s = _kabir(db, tenant, prop)
    p = StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=56000, method="razorpay", paid_on=date(2026, 11, 5),
                    external_id="pay_ABC")
    db.add(p)
    db.flush()
    data = accounts_pnl._load(db, tenant, date(2026, 11, 1), date(2026, 11, 30))
    assert accounts_pnl.gateway_fee(data, p) == Decimal("1120")                # 2% estimate

    settled_at = int(__import__("datetime").datetime(2026, 11, 7, 6, 0).timestamp())

    def fetch(k, s_, y, m, d, skip=0):
        if (y, m, d) != (2026, 11, 7):
            return []
        return [{"entity_id": "pay_ABC", "type": "payment", "credit": 5600000 - 106200, "debit": 0, "fee": 106200,
                 "tax": 16200, "settlement_id": "setl_1", "settlement_utr": "UTR9", "settled_at": settled_at}]

    out = razorpay_fees.sync(db, tenant, date(2026, 11, 10), keys=("k", "s"), fetch=fetch)
    assert out == {"status": "ok", "settlements": 1, "payments": 1}
    fee = db.query(PaymentFee).filter(PaymentFee.stay_payment_id == p.id).one()
    assert fee.fee == Decimal("1062.00") and fee.tax == Decimal("162.00")
    st = db.query(RazorpaySettlement).filter(RazorpaySettlement.settlement_id == "setl_1").one()
    assert st.amount == Decimal("54938.00")
    data = accounts_pnl._load(db, tenant, date(2026, 11, 1), date(2026, 11, 30))
    assert accounts_pnl.gateway_fee(data, p) == Decimal("900.00")              # real fee less its GST (credit claimed)

    _start(db, tenant)
    a = _bank(db, tenant)
    ln = BankStatementLine(tenant_id=tenant.id, bank_account_id=a.id, line_date=date(2026, 11, 8), amount=Decimal("54938"),
                           dedupe_key="x1", description_enc=bank_import._desc_enc("RAZORPAY SETTLEMENT UTR9"))
    db.add(ln)
    db.flush()
    bank_matching.suggest_all(db, tenant, a, [ln], today=TODAY)
    assert ln.suggestion["kind"] == "settlement"
    bank_matching.match(db, tenant, None, a, ln, MatchIn(kind="settlement", ref="setl_1"), TODAY)
    assert ledger_service.sync(db, tenant, TODAY)["errors"] == []
    assert _bal(db, tenant, "clearing:razorpay") == 0                           # 56,000 in = 900 fee + 162 GST + 54,938 paid out


# ── Endpoints: roles and workspaces ─────────────────────────────────────────────────────────────────────────────────


def test_money_endpoints_roles_and_workspaces(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    db.commit()
    h = _h(tenant_and_user)
    today = __import__("app.core.tenant_tz", fromlist=["get_tenant_now"]).get_tenant_now(tenant).date()
    assert client.post("/api/v1/accounts/bank/accounts", json={"name": "HDFC"}, headers=h).status_code == 409  # no books
    client.post("/api/v1/accounts/ledger/start", json={"start_on": today.replace(day=1).isoformat()}, headers=h)

    v = client.post("/api/v1/accounts/vendors", json={"name": "CoolAir Services", "tds_section": "194C",
                                                      "payment_terms_days": 15}, headers=h)
    assert v.status_code == 201, v.text
    pay_from = client.get("/api/v1/accounts/pay-from", headers=h).json()["accounts"]
    assert any(x["group"] == "bank" for x in pay_from) and any(x["group"] == "equity" for x in pay_from)
    b = client.post("/api/v1/accounts/bills", json={
        "label": "AC service", "category": "maintenance", "amount": 7080, "gst_amount": 1080,
        "bill_date": today.isoformat(), "party_id": v.json()["id"], "bill_number": "2026/883",
    }, headers=h)
    assert b.status_code == 201, b.text
    bill = b.json()
    assert bill["status"] == "unpaid" and bill["due_on"] == (today + timedelta(days=15)).isoformat()
    assert client.get("/api/v1/accounts/bills?status=unpaid", headers=h).json()["total"] == 1
    one = client.get(f"/api/v1/accounts/bills/overhead/{bill['bill_ref']}", headers=h)
    assert one.status_code == 200 and "Vendors we owe" in one.json()["posts"]
    sug = client.get(f"/api/v1/accounts/tds-suggest?party_id={v.json()['id']}&base=6000", headers=h).json()
    assert sug["section"] == "194C" and sug["amount"] == 0                     # below the 30,000 limit
    bank = next(x for x in pay_from if x["group"] == "bank")
    r = client.post("/api/v1/accounts/bill-payments", json={
        "paid_on": today.isoformat(), "account_id": bank["id"],
        "lines": [{"bill_type": "overhead", "bill_ref": bill["bill_ref"], "amount": 7080}]}, headers=h)
    assert r.status_code == 201, r.text
    acct = client.post("/api/v1/accounts/bank/accounts", json={"name": "HDFC current", "bank": "hdfc", "last4": "4821"}, headers=h)
    assert acct.status_code == 201, acct.text
    imp = client.post(f"/api/v1/accounts/bank/accounts/{acct.json()['id']}/import", files={"file": ("s.csv", CSV, "text/csv")}, headers=h)
    assert imp.status_code == 201 and imp.json()["added"] == 4
    st = client.get(f"/api/v1/accounts/bank/accounts/{acct.json()['id']}/statement?show=all&month=2026-12", headers=h).json()
    assert st["counts"]["all"] == 4 and st["closing"] == 100681
    line = st["lines"][0]
    detail = client.get(f"/api/v1/accounts/bank/lines/{line['id']}", headers=h).json()
    assert detail["posts"]["rows"] == [] or detail["posts"]["balanced"]

    reservations = _role(db, tenant.id, "reservations")
    assert client.get("/api/v1/accounts/bills", headers=reservations).status_code == 403
    marketing = _role(db, tenant.id, "marketing")                              # reads money, does not change it
    assert client.get("/api/v1/accounts/bank/accounts", headers=marketing).status_code == 200
    assert client.post("/api/v1/accounts/vendors", json={"name": "X"}, headers=marketing).status_code == 403

    other = Tenant(name="Other", slug=f"other-{tenant.id[:6]}")
    db.add(other)
    db.commit()
    seed_capabilities(db, other.id)
    db.commit()
    stranger = _role(db, other.id, "owner")
    assert client.get(f"/api/v1/accounts/bills/overhead/{bill['bill_ref']}", headers=stranger).status_code == 404
    assert client.get(f"/api/v1/accounts/bank/lines/{line['id']}", headers=stranger).status_code == 404
    assert client.patch(f"/api/v1/accounts/vendors/{v.json()['id']}", json={"msme": True}, headers=stranger).status_code == 404
    assert client.get("/api/v1/accounts/vendors", headers=stranger).json()["vendors"] == []


def test_vendors_and_lines_stay_in_their_workspace(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    v = _vendor(db, tenant)
    other = Tenant(name="Other", slug=f"o-{tenant.id[:6]}")
    db.add(other)
    db.flush()
    with pytest.raises(HTTPException):
        payables.get_vendor(db, other.id, v.id)
    assert db.query(MoneyParty).filter(MoneyParty.tenant_id == other.id).count() == 0
