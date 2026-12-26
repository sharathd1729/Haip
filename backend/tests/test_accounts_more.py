"""Accounts, the rest of plan Phases 3-4 (migration 234): approvals, vendor advances and netting, TDS only, vendor
statements, bills by email, bank matches of several records / with a fee / split by nights, OFX-QIF-camt files,
petty cash, OTA payouts with real commission. Service tests use the ledger tests' fixed dates (today 13 Dec 2026)."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from email.message import EmailMessage

import pytest
from fastapi import HTTPException

from app.core.security import get_password_hash
from app.models.account_expense import AccountExpense
from app.models.accounts_more import ApprovalRequest, PettyVoucher
from app.models.banking import BankStatementLine
from app.models.integration import Integration
from app.models.ops_files import OpsExpense
from app.models.payables import BillPayment
from app.models.property import Stay
from app.models.stay_finance import StayPayment
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.schemas.accounts_more import ApprovalSettings, CountIn, FloatIn, PayoutIn, VoucherIn
from app.schemas.banking import MatchIn, RecordRef, RuleIn
from app.schemas.payables import AdvanceIn, NettingIn, PayIn, PayLine
from app.services import (
    accounts_pnl,
    approvals,
    bank_import,
    bank_matching,
    bill_mailbox,
    ledger_chart,
    ledger_posting,
    ledger_service,
    ota_payouts,
    payables,
    petty_cash,
)
from tests.conftest import seed_capabilities
from tests.test_accounts_pnl import TODAY, _h, _role, _setup, _stay
from tests.test_ledger import _bal, _start
from tests.test_payables_bank import _bank, _owed_bill, _vendor

pytestmark = pytest.mark.usefixtures("capabilities_seeded")


def _user(db, tenant, role="manager"):
    u = User(id=str(uuid.uuid4()), tenant_id=tenant.id, name=role.title(), email=f"{role}-{uuid.uuid4().hex[:6]}@t.com",
             hashed_password=get_password_hash("pw"), role=UserRole(role), is_active=True)
    db.add(u)
    db.flush()
    return u


def _bank_led(db, tenant):
    return ledger_chart.accounts_by_key(db, tenant.id)["bank:default"]


# ── Approvals ───────────────────────────────────────────────────────────────────────────────────────────────────────


def test_rules_by_amount_pick_the_steps():
    s = ApprovalSettings(bill={"on": True, "mode": "rules", "rules": [
        {"max_amount": 5000, "then": "auto"},
        {"min_amount": 5000, "max_amount": 50000, "then": "one", "approvers": ["role:manager", "role:owner"]},
        {"min_amount": 50000, "then": "chain", "approvers": ["role:manager", "role:owner"]},
    ]})
    assert approvals.plan(s.bill, Decimal(1200)) is None
    assert approvals.plan(s.bill, Decimal(9000)) == [["role:manager", "role:owner"]]
    assert approvals.plan(s.bill, Decimal(90000)) == [["role:manager"], ["role:owner"]]
    assert approvals.plan(ApprovalSettings().bill, Decimal(90000)) is None  # off by default
    with pytest.raises(ValueError):
        ApprovalSettings(bill={"on": True, "approvers": ["role:king"]})


def test_a_bill_waits_for_approval_and_is_not_counted_until_then(db, tenant_and_user):
    tenant, owner = tenant_and_user["tenant"], tenant_and_user["user"]
    _setup(db, tenant)
    _start(db, tenant)
    approvals.save_settings(db, tenant, owner.id, ApprovalSettings(bill={"on": True, "approvers": ["role:owner"]}))
    manager = _user(db, tenant)
    v = _vendor(db, tenant)
    from app.schemas.payables import BillIn

    out = payables.add_bill(db, tenant, manager.id, BillIn(label="Linen", category="maintenance", amount=9440,
                                                            bill_date=date(2026, 12, 2), party_id=v.id), TODAY)
    assert out["state"] == "pending" and out["status"] == "waiting_approval" and out["open"] == 0
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 0                       # not in the books yet
    waiting = payables.list_bills(db, tenant, TODAY, status="approval")
    assert [b["label"] for b in waiting["bills"]] == ["Linen"]          # the Waiting approval filter lists it
    import re
    from app.api.v1.endpoints.accounts_money import bills as bills_route
    pattern = next(m.pattern for m in bills_route.__defaults__[0].metadata if hasattr(m, "pattern"))
    assert all(re.fullmatch(pattern, f) for f in payables.FILTERS)       # the route accepts every filter the screen sends
    req = db.query(ApprovalRequest).filter_by(tenant_id=tenant.id, doc_type="bill").one()

    def seen_by(u):
        return payables.bill_detail(db, tenant, out["bill_type"], out["bill_ref"], TODAY, viewer=u)["approval"]

    assert seen_by(owner)["can_decide"] and not seen_by(owner)["mine"]  # the bill panel shows the owner Approve
    assert seen_by(manager)["mine"] and not seen_by(manager)["can_decide"]  # and the sender Take back
    with pytest.raises(HTTPException) as nope:
        approvals.approve(db, tenant, manager, req)                       # a manager is not an approver here
    assert nope.value.status_code == 403
    approvals.approve(db, tenant, owner, req)
    assert req.status == "approved"
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 9440
    with pytest.raises(HTTPException) as twice:
        approvals.approve(db, tenant, owner, req)
    assert twice.value.status_code == 403


def test_reject_and_recall_and_send_again(db, tenant_and_user):
    tenant, owner = tenant_and_user["tenant"], tenant_and_user["user"]
    _setup(db, tenant)
    approvals.save_settings(db, tenant, owner.id, ApprovalSettings(bill={"on": True, "approvers": ["role:owner"]}))
    manager = _user(db, tenant)
    from app.schemas.payables import BillIn

    out = payables.add_bill(db, tenant, manager.id, BillIn(label="Gas", category="utilities", amount=1500,
                                                            bill_date=date(2026, 12, 2), settle="owed"), TODAY)
    req = approvals.get(db, tenant.id, out["approval"]["id"])
    with pytest.raises(HTTPException):
        approvals.reject(db, tenant, owner, req, "")                      # a reason is needed
    approvals.reject(db, tenant, owner, req, "Wrong vendor")
    e = db.get(AccountExpense, out["expense_id"] if "expense_id" in out else out["bill_ref"].split(":")[0])
    assert e.bill_state == "rejected"
    again = payables.confirm_draft(db, tenant, manager.id, out["bill_ref"], TODAY)
    assert again["state"] == "pending"
    req2 = approvals.get(db, tenant.id, again["approval"]["id"])
    approvals.recall(db, tenant, manager, req2)
    assert e.bill_state == "draft"


def test_own_document_needs_someone_else_unless_allowed(db, tenant_and_user):
    tenant, owner = tenant_and_user["tenant"], tenant_and_user["user"]
    _setup(db, tenant)
    _start(db, tenant)
    approvals.save_settings(db, tenant, owner.id, ApprovalSettings(bill_payment={"on": True, "approvers": ["role:owner"]}))
    v = _vendor(db, tenant)
    _e, ref = _owed_bill(db, tenant, v)
    p = payables.pay(db, tenant, owner.id, PayIn(paid_on=TODAY, account_id=_bank_led(db, tenant).id,
                                                  lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=9440)]), TODAY)
    assert p.status == "pending"
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 9440                    # still owed: not paid until approved
    with pytest.raises(HTTPException):                                     # held money counts against the bill
        payables.pay(db, tenant, owner.id, PayIn(paid_on=TODAY, account_id=_bank_led(db, tenant).id,
                                                  lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=100)]), TODAY)
    req = db.query(ApprovalRequest).filter_by(tenant_id=tenant.id, doc_type="bill_payment").one()
    with pytest.raises(HTTPException) as own:
        approvals.approve(db, tenant, owner, req)
    assert own.value.status_code == 403
    approvals.save_settings(db, tenant, owner.id, ApprovalSettings(
        bill_payment={"on": True, "approvers": ["role:owner"], "allow_self": True}))
    approvals.approve(db, tenant, owner, req)
    assert p.status == "posted"
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 0


def test_a_journal_waits_then_posts(db, tenant_and_user, client):
    tenant, owner = tenant_and_user["tenant"], tenant_and_user["user"]
    _setup(db, tenant)
    db.commit()
    h = _h(tenant_and_user)
    today = __import__("app.core.tenant_tz", fromlist=["get_tenant_now"]).get_tenant_now(tenant).date()
    client.post("/api/v1/accounts/ledger/start", json={"start_on": today.replace(day=1).isoformat()}, headers=h)
    r = client.put("/api/v1/accounts/approvals/settings", json={"journal": {"on": True, "approvers": ["role:owner"],
                                                                            "allow_self": True}}, headers=h)
    assert r.status_code == 200, r.text
    keys = ledger_chart.accounts_by_key(db, tenant.id)
    body = {"entry_date": today.isoformat(), "memo": "Owner put money in", "post": True, "lines": [
        {"account_id": keys["bank:default"].id, "debit": 50000}, {"account_id": keys["equity:capital"].id, "credit": 50000}]}
    j = client.post("/api/v1/accounts/ledger/entries", json=body, headers=h)
    assert j.status_code == 201, j.text
    assert j.json()["status"] == "draft" and j.json()["waiting_for_approval"]
    assert client.delete(f"/api/v1/accounts/ledger/entries/{j.json()['id']}", headers=h).status_code == 409
    a = client.post(f"/api/v1/accounts/approvals/{j.json()['waiting_for_approval']}/approve", headers=h)
    assert a.status_code == 200 and a.json()["status"] == "approved", a.text
    db.expire_all()
    assert _bal(db, tenant, "equity:capital", hi=today) == 50000


# ── Advances, netting, TDS only, statements ─────────────────────────────────────────────────────────────────────────


def test_advance_then_a_bill_paid_from_it(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    _start(db, tenant)
    v = _vendor(db, tenant, tds_section="194C")
    bank = _bank_led(db, tenant)
    payables.pay_advance(db, tenant, None, AdvanceIn(party_id=v.id, paid_on=date(2026, 11, 20), account_id=bank.id,
                                                       amount=9900, tds_amount=100, tds_section="194C"), TODAY)
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "advances:vendors") == 10000
    assert _bal(db, tenant, "tax:tds_payable") == 100
    _e, ref = _owed_bill(db, tenant, v)
    adv = ledger_chart.accounts_by_key(db, tenant.id)["advances:vendors"]
    with pytest.raises(HTTPException):  # TDS was taken on the advance
        payables.pay(db, tenant, None, PayIn(paid_on=TODAY, account_id=adv.id, tds_amount=10, tds_section="194C",
                                              lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=9440)]), TODAY)
    payables.pay(db, tenant, None, PayIn(paid_on=TODAY, account_id=adv.id,
                                          lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=9440)]), TODAY)
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "advances:vendors") == 560
    assert _bal(db, tenant, "payable:vendors") == 0
    assert payables.advances_left(db, tenant.id)[v.id] == Decimal("560.00")
    st = payables.vendor_statement(db, tenant, v, TODAY)
    assert st["closing"] == -560 and st["advance_left"] == 560
    assert any("taken from their advance" in (r["note"] or "") for r in st["rows"])


def test_tds_only_books_the_tax_without_money(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    _start(db, tenant)
    v = _vendor(db, tenant, tds_section="194C")
    _e, ref = _owed_bill(db, tenant, v)
    payables.pay(db, tenant, None, PayIn(paid_on=TODAY, mode="tds_only", tds_amount=94, tds_section="194C",
                                          lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=94)]), TODAY)
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "payable:vendors") == 9346
    assert _bal(db, tenant, "tax:tds_payable") == 94
    with pytest.raises(ValueError):
        PayIn(paid_on=TODAY, mode="tds_only", tds_amount=50, tds_section="194C",
              lines=[PayLine(bill_type="overhead", bill_ref=ref, amount=94)])


def test_netting_a_partner_who_owes_us_and_we_owe(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    _start(db, tenant)
    s = _stay(db, tenant.id, prop, date(2026, 12, 20), date(2026, 12, 22), 30000)
    v = _vendor(db, tenant, name="Wander Trips")
    with pytest.raises(HTTPException):
        payables.netting(db, tenant, None, v, NettingIn(stay_id=s.id, amount=5000, on=TODAY), TODAY)  # not linked yet
    v.guest_id = s.guest_id
    _e, ref = _owed_bill(db, tenant, v, amount=8000, gst=0)
    assert [b["stay_id"] for b in payables.netting_bookings(db, tenant, v)] == [s.id]
    p = payables.netting(db, tenant, None, v, NettingIn(stay_id=s.id, amount=5000, on=TODAY), TODAY)
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "clearing:netting") == 0
    assert _bal(db, tenant, "payable:vendors") == 3000
    sp = db.get(StayPayment, p.stay_payment_id)
    assert sp.method == "netting" and sp.amount == 5000
    payables.void_payment(db, tenant, None, p, "wrong booking")
    assert db.get(StayPayment, p.stay_payment_id) is None


def test_vendor_bank_details_are_encrypted(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    v = _vendor(db, tenant, bank_holder="Sri Lakshmi", bank_ifsc="hdfc0001234", bank_account="50100123456789",
                upi="lakshmi@okhdfc")
    assert v.bank_last4 == "6789" and v.has_upi and "50100123456789" not in (v.bank_enc or "")
    assert payables.bank_of(v) == {"account": "50100123456789", "upi": "lakshmi@okhdfc"}
    assert payables.vendor_out(v)["has_bank"] is True and "bank_enc" not in payables.vendor_out(v)
    with pytest.raises(ValueError):
        _vendor(db, tenant, name="Bad", bank_ifsc="HDFC123")


# ── Bills by email ──────────────────────────────────────────────────────────────────────────────────────────────────


def _mail(pdf=b"%PDF-1.4 test bill", mid="<abc@vendor.in>"):
    m = EmailMessage()
    m["From"] = "CoolAir Services <billing@coolair.in>"
    m["To"] = "bills@ourvillas.in"
    m["Subject"] = "Invoice 2026/883"
    m["Message-ID"] = mid
    m["Date"] = "Wed, 09 Dec 2026 10:00:00 +0530"
    m.set_content("Please find the bill attached.")
    m.add_attachment(pdf, maintype="application", subtype="pdf", filename="bill.pdf")
    return m.as_bytes()


def test_a_mailed_pdf_becomes_one_draft_bill(db, tenant_and_user, monkeypatch):
    from app.services import media_storage

    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    monkeypatch.setattr(media_storage, "upload_bill_receipt", lambda t, i, c, ct, e: f"{t}/accounts/receipts/{i}.{e}")
    row = Integration(id=str(uuid.uuid4()), tenant_id=tenant.id, kind="email_bills", status="active",
                      config={"address": "bills@ourvillas.in"})
    db.add(row)
    db.flush()
    made = bill_mailbox.ingest(db, row, _mail(), today=TODAY)
    assert len(made) == 1
    assert bill_mailbox.ingest(db, row, _mail(), today=TODAY) == []          # the same mail again: nothing new
    e = db.get(AccountExpense, made[0])
    assert e.bill_state == "draft" and e.spent_on == date(2026, 12, 9) and e.vendor == "CoolAir Services"
    v = _vendor(db, tenant, name="CoolAir Services", gstin="29ABCDE1234F1ZW")
    bill_mailbox.apply_read(db, tenant, e, {"amount": 7080, "gst_amount": 1080, "gstin": "29ABCDE1234F1ZW",
                                            "bill_number": "2026/883", "category": "maintenance", "label": "AC service"})
    assert e.party_id == v.id and e.amount == 7080 and e.receipt_amount == 7080
    assert not accounts_pnl.overhead_counts(e, date(2026, 12, 1), date(2026, 12, 31))   # a draft counts nowhere
    rows = payables.list_bills(db, tenant, TODAY, status="drafts")["bills"]
    assert [r["state"] for r in rows] == ["draft"]
    e.amount = 7000  # the person typed another total: HAIP points it out
    detail = payables.confirm_draft(db, tenant, None, f"{e.id}:{e.spent_on:%Y-%m}", TODAY)
    assert detail["state"] is None and any("receipt says" in w for w in detail["warnings"])
    assert bill_mailbox.ingest(db, row, _mail(pdf=b"not a pdf", mid="<x@y>"), today=TODAY) == []


# ── Bank: several records, fees, splits, files ──────────────────────────────────────────────────────────────────────


def _line(db, tenant, acct, amount, on=date(2026, 12, 5), text="UPI CREDIT"):
    ln = BankStatementLine(tenant_id=tenant.id, bank_account_id=acct.id, line_date=on, amount=Decimal(str(amount)),
                           description_enc=bank_import._desc_enc(text), dedupe_key=uuid.uuid4().hex, state="to_check")
    db.add(ln)
    db.flush()
    return ln


def test_one_line_for_three_guest_payments_and_a_fee(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    _start(db, tenant)
    acct = _bank(db, tenant)
    s = _stay(db, tenant.id, prop, date(2026, 12, 20), date(2026, 12, 22), 60000)
    pays = [StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=a, method="upi", paid_on=date(2026, 12, 4))
            for a in (10000, 7000, 3000)]
    db.add_all(pays)
    db.flush()
    ln = _line(db, tenant, acct, 20000)
    bank_matching.suggest_all(db, tenant, acct, [ln], today=TODAY)
    assert ln.suggestion["kind"] == "records" and len(ln.suggestion["refs"]) == 3
    bank_matching.match(db, tenant, None, acct, ln, MatchIn(kind="records", refs=[
        RecordRef(kind="payment", ref=p.id) for p in pays]), TODAY)
    fee = StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=15000, method="bank_transfer", paid_on=date(2026, 12, 6))
    db.add(fee)
    db.flush()
    ln2 = _line(db, tenant, acct, 14982.30, on=date(2026, 12, 6), text="NEFT IN")
    bank_matching.suggest_all(db, tenant, acct, [ln2], today=TODAY)
    assert ln2.suggestion["kind"] == "records" and ln2.suggestion["fee"] == 17.7
    bank_matching.match(db, tenant, None, acct, ln2, MatchIn(kind="records", refs=[RecordRef(kind="payment", ref=fee.id)]), TODAY)
    assert ln2.match_detail["diff_key"] == "charges:bank"
    with pytest.raises(HTTPException):  # already in a line
        bank_matching.match(db, tenant, None, acct, _line(db, tenant, acct, 10000), MatchIn(kind="payment", ref=pays[0].id), TODAY)
    ledger_service.sync(db, tenant, TODAY)
    from app.models.ledger import LedgerAccount
    from app.services import ledger_reports

    led = db.get(LedgerAccount, acct.ledger_account_id)
    d, c = ledger_reports._sums(db, tenant.id, None, TODAY).get(led.id, (Decimal(0), Decimal(0)))
    assert ledger_reports._balance(led, d, c) == Decimal("34982.30")     # 20,000 + 14,982.30 reached this bank
    assert _bal(db, tenant, "charges:bank") == Decimal("17.70")
    bank_matching.undo(db, tenant, None, acct, ln, TODAY)
    assert ln.state != "matched"


def test_a_shared_cost_split_by_nights(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    from app.models.property import Property

    p2 = Property(tenant_id=tenant.id, name="Ratha 2", slug=f"r2-{uuid.uuid4().hex[:6]}", type="caravan", is_active=True)
    db.add(p2)
    db.flush()
    _start(db, tenant)
    _stay(db, tenant.id, prop, date(2026, 12, 1), date(2026, 12, 4), 30000)   # 3 nights
    _stay(db, tenant.id, p2, date(2026, 12, 2), date(2026, 12, 3), 10000)     # 1 night
    shares = dict(ledger_posting.split_by_nights(db, tenant.id, date(2026, 12, 10), Decimal(1000)))
    assert shares == {prop.id: Decimal("750.00"), p2.id: Decimal("250.00")}
    acct = _bank(db, tenant)
    elec = ledger_chart.ensure(db, tenant, "overhead:utilities", ledger_chart.accounts_by_key(db, tenant.id))
    bank_matching.save_rule(db, tenant, None, RuleIn(name="Power", contains="bescom", direction="out",
                                                     account_id=elec.id, split="nights"))
    ln = _line(db, tenant, acct, -1000, on=date(2026, 12, 10), text="ACH BESCOM")
    bank_matching.suggest_all(db, tenant, acct, [ln], today=TODAY)
    assert ln.suggestion["split"] == "nights"
    bank_matching.match(db, tenant, None, acct, ln, MatchIn(kind="account", ref=elec.id, split="nights"), TODAY)
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "overhead:utilities") == 1000


def test_ofx_qif_and_camt_files_are_read():
    ofx = (b"OFXHEADER:100\n<OFX><BANKTRANLIST><STMTTRN><DTPOSTED>20261203<TRNAMT>12000.00<FITID>A1<NAME>UPI RAVI"
           b"<STMTTRN><DTPOSTED>20261202<TRNAMT>-500.50<FITID>A2<NAME>BESCOM</BANKTRANLIST></OFX>")
    lines, used, _ = bank_import.parse(ofx, "dec.ofx")
    assert used == {"format": "OFX"} and [str(x["amount"]) for x in lines] == ["-500.50", "12000.00"]
    qif = b"!Type:Bank\nD03/12/2026\nT-1,250.00\nPAirtel\n^\n"
    assert bank_import.parse(qif, "x.qif")[0][0]["amount"] == Decimal("-1250.00")
    camt = (b'<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>'
            b'<Ntry><Amt Ccy="INR">2500.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-12-05</Dt></BookgDt>'
            b"<NtryDtls><TxDtls><RmtInf><Ustrd>RENT</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>")
    assert bank_import.parse(camt, "s.xml")[0][0]["description"] == "RENT"
    with pytest.raises(HTTPException):
        bank_import.parse(b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Document/>', "s.xml")


# ── Petty cash ──────────────────────────────────────────────────────────────────────────────────────────────────────


def test_petty_cash_book_review_and_count(db, tenant_and_user):
    tenant, owner = tenant_and_user["tenant"], tenant_and_user["user"]
    prop = _setup(db, tenant)
    _start(db, tenant)
    manager = _user(db, tenant)
    f = petty_cash.add_float(db, tenant, owner.id, FloatIn(name="Villa 1 caretaker", holder_name="Ravi",
                                                          fixed_amount=5000, property_id=prop.id))
    bank = _bank_led(db, tenant)
    petty_cash.add_voucher(db, tenant, owner.id, f, VoucherIn(direction="in", voucher_date=date(2026, 12, 1), amount=5000,
                                                              from_account_id=bank.id), TODAY)
    with pytest.raises(HTTPException):  # a spend needs its receipt
        petty_cash.add_voucher(db, tenant, manager.id, f, VoucherIn(direction="out", voucher_date=date(2026, 12, 3),
                                                                    amount=800, category="groceries", label="Milk"), TODAY)
    v1 = petty_cash.add_voucher(db, tenant, manager.id, f, VoucherIn(
        direction="out", voucher_date=date(2026, 12, 3), amount=800, category="groceries", label="Milk and bread",
        receipt_key=f"{tenant.id}/accounts/receipts/x.jpg"), TODAY)
    v2 = petty_cash.add_voucher(db, tenant, manager.id, f, VoucherIn(
        direction="out", voucher_date=date(2026, 12, 4), amount=1200, category="utilities", label="Gas cylinder",
        receipt_key=f"{tenant.id}/accounts/receipts/y.jpg"), TODAY)
    assert v1.number.endswith("/0002") and v1.status == "pending"
    view = petty_cash.float_out(db, f)
    assert view["balance"] == 5000 and view["waiting"] == 2000 and view["top_up"] == 2000
    with pytest.raises(HTTPException):  # whoever entered it cannot review it
        petty_cash.review(db, tenant, manager, v1, True, None)
    petty_cash.review(db, tenant, owner, v1, True, None)
    petty_cash.review(db, tenant, owner, v2, True, None)
    assert db.get(OpsExpense, v1.ops_expense_id).paid_from_account_id == f.ledger_account_id
    assert db.get(AccountExpense, v2.account_expense_id).settle == "paid"
    with pytest.raises(HTTPException):
        petty_cash.review(db, tenant, owner, v1, True, None)
    petty_cash.count(db, tenant, owner.id, f, CountIn(counted_on=date(2026, 12, 10), counted=2950), TODAY)
    ledger_service.sync(db, tenant, TODAY)
    from app.models.ledger import LedgerAccount
    from app.services import ledger_reports

    acc = db.get(LedgerAccount, f.ledger_account_id)
    d, c = ledger_reports._sums(db, tenant.id, None, TODAY).get(acc.id, (Decimal(0), Decimal(0)))
    assert ledger_reports._balance(acc, d, c) == Decimal("2950.00")
    assert _bal(db, tenant, "other:cash_difference") == 50
    book = petty_cash.book(db, tenant, f, date(2026, 12, 1), TODAY)
    assert book["closing"] == 2950 and [r["kind"] for r in book["rows"]] == ["voucher", "voucher", "voucher", "count"]


# ── OTA payouts ─────────────────────────────────────────────────────────────────────────────────────────────────────


def test_ota_payout_posts_and_replaces_the_estimated_commission(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant, channel_fees={"airbnb": 15})
    _start(db, tenant)
    s = _stay(db, tenant.id, prop, date(2026, 11, 8), date(2026, 11, 10), 56000, channel="airbnb")
    data = accounts_pnl._load(db, tenant, date(2026, 11, 1), date(2026, 11, 30))
    est = accounts_pnl.booking_result(data, data.bookings[s.id])["commission"]
    assert est > 0
    o = ota_payouts.add(db, tenant, None, PayoutIn(
        channel="Airbnb", payout_date=date(2026, 11, 12), net=Decimal("47268.80"), lines=[
            {"stay_id": s.id, "gross": 56000, "commission": 6720, "commission_gst": 1209.60, "tds": 560, "tcs": 241.60}]),
        TODAY)
    data = accounts_pnl._load(db, tenant, date(2026, 11, 1), date(2026, 11, 30))
    assert accounts_pnl.booking_result(data, data.bookings[s.id])["commission"] == Decimal("7929.60")
    ledger_service.sync(db, tenant, TODAY)
    assert _bal(db, tenant, "tax:tds_receivable") == 560 and _bal(db, tenant, "tax:tcs_receivable") == Decimal("241.60")
    assert _bal(db, tenant, "accrued") == 0                              # the booking's commission = what the OTA took
    with pytest.raises(HTTPException):                                   # a booking is in one payout only
        ota_payouts.add(db, tenant, None, PayoutIn(channel="airbnb", payout_date=date(2026, 11, 12), net=100,
                                                   lines=[{"stay_id": s.id, "gross": 100}]), TODAY)
    with pytest.raises(ValueError):                                      # the payout must add up
        PayoutIn(channel="airbnb", payout_date=date(2026, 11, 12), net=999, lines=[{"stay_id": s.id, "gross": 100}])
    acct = _bank(db, tenant)
    ln = _line(db, tenant, acct, 47268.80, on=date(2026, 11, 13), text="AIRBNB PAYOUT")
    bank_matching.suggest_all(db, tenant, acct, [ln], today=TODAY)
    assert ln.suggestion["refs"] == [{"kind": "ota_payout", "ref": o.id}]
    bank_matching.match(db, tenant, None, acct, ln, MatchIn(kind="ota_payout", ref=o.id), TODAY)
    with pytest.raises(HTTPException):
        ota_payouts.void(db, tenant, None, o, "x")                        # matched: undo the bank match first


# ── Endpoints: roles and workspaces ─────────────────────────────────────────────────────────────────────────────────


def test_new_money_endpoints_roles_and_workspaces(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    db.commit()
    h = _h(tenant_and_user)
    today = __import__("app.core.tenant_tz", fromlist=["get_tenant_now"]).get_tenant_now(tenant).date()
    client.post("/api/v1/accounts/ledger/start", json={"start_on": today.replace(day=1).isoformat()}, headers=h)
    f = client.post("/api/v1/accounts/petty", json={"name": "Front desk", "fixed_amount": 3000}, headers=h)
    assert f.status_code == 201, f.text
    assert client.get("/api/v1/accounts/petty", headers=h).json()["floats"][0]["name"] == "Front desk"
    assert client.get("/api/v1/accounts/approvals", headers=h).status_code == 200
    assert client.get("/api/v1/accounts/ota-payouts", headers=h).status_code == 200
    assert client.get("/api/v1/accounts/bill-mailbox", headers=h).json() == {"connected": False}

    reservations = _role(db, tenant.id, "reservations")
    assert client.get("/api/v1/accounts/petty", headers=reservations).status_code == 403
    manager = _role(db, tenant.id, "manager")
    assert client.put("/api/v1/accounts/approvals/settings", json={}, headers=manager).status_code == 403  # owner only
    marketing = _role(db, tenant.id, "marketing")
    assert client.post("/api/v1/accounts/petty", json={"name": "X"}, headers=marketing).status_code == 403

    other = Tenant(name="Other", slug=f"other-{tenant.id[:6]}")
    db.add(other)
    db.commit()
    seed_capabilities(db, other.id)
    db.commit()
    stranger = _role(db, other.id, "owner")
    assert client.get(f"/api/v1/accounts/petty/{f.json()['id']}/book", headers=stranger).status_code == 404
    assert client.get("/api/v1/accounts/petty", headers=stranger).json()["floats"] == []
    r = client.patch("/api/v1/tenants/me", json={"brand_config": {"accounts_approvals": {}}}, headers=h)
    assert r.status_code == 422


def test_a_whatsapp_bill_from_a_float_holder_becomes_a_spend_to_review(db, tenant_and_user):
    import io

    from PIL import Image

    from app.services import ops_photo_intake as intake
    from tests.ops_helpers import staff

    tenant, owner = tenant_and_user["tenant"], tenant_and_user["user"]
    _setup(db, tenant)
    _start(db, tenant)
    s = staff(db, tenant.id, "Ravi", duty="caretaker")
    f = petty_cash.add_float(db, tenant, owner.id, FloatIn(name="Ravi's cash", holder_staff_id=s.id, fixed_amount=3000))
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 120, 60)).save(buf, format="JPEG")
    out = intake.handle_photo(
        db, tenant.id, s, raw=buf.getvalue(), caption="gas cylinder", message_id="wamid.p1",
        describe=lambda j, p: ({"amount_inr": 1100, "confidence": 0.9, "category": "other"}, {"model": "fake"}),
        store=lambda t, fid, m, j: f"{t}/ops/{fid}/{m}.jpg",
    )
    assert "PC/" in out.reply and "once reviewed" in out.reply
    v = db.query(PettyVoucher).filter_by(float_id=f.id).one()
    assert v.status == "pending" and v.source == "whatsapp" and v.amount == 1100 and v.label == "gas cylinder"
    other = staff(db, tenant.id, "Someone")
    assert "No trip found" in intake.handle_photo(
        db, tenant.id, other, raw=buf.getvalue(), caption="bill", message_id="wamid.p2",
        describe=lambda j, p: ({}, {}), store=lambda *a: "k").reply


def test_payout_file_headings_are_guessed():
    from app.services.ota_payouts import guess_columns

    g = guess_columns(["Confirmation Code", "Guest Name", "Check-in", "Gross Earnings", "Host Fee", "GST on Fee", "TDS 194-O", "Payout"])
    assert g == {"booking_ref": "Confirmation Code", "guest": "Guest Name", "check_in": "Check-in",
                 "commission_gst": "GST on Fee", "commission": "Host Fee", "tds": "TDS 194-O", "gross": "Gross Earnings"}
