"""Accounts: the P&L calculation (services/accounts_pnl.py), the GST month, the Excel file and the /accounts endpoints.
Months are fixed (Nov 2026) so the test never depends on today's date."""

import io
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
from openpyxl import load_workbook

from app.core.security import create_access_token, get_password_hash
from app.models.account_expense import AccountExpense
from app.models.ad_metrics import AdMetric
from app.models.audit_event import AuditEvent as AuditLog
from app.models.base import gen_uuid
from app.models.guest import Guest
from app.models.invoice import Invoice
from app.models.ops_files import OpsExpense, OpsFile
from app.models.property import Property, PropertyAddOn, Stay
from app.models.stay_finance import StayAddOn, StayDeposit, StayPayment
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.schemas.accounts import AccountsSettings, ExpenseIn
from app.services import accounts_pnl as pnl
from app.services import invoice_service
from tests.conftest import seed_capabilities

pytestmark = pytest.mark.usefixtures("capabilities_seeded")
TODAY = date(2026, 12, 13)
NOV = "2026-11"


def _h(tu):
    return {"Authorization": f"Bearer {tu['access_token']}"}


def _role(db, tid, role):
    u = User(id=str(uuid.uuid4()), tenant_id=tid, name=role, email=f"{role}-{uuid.uuid4().hex[:6]}@t.com",
             hashed_password=get_password_hash("pw"), role=UserRole(role), is_active=True)
    db.add(u)
    db.commit()
    return {"Authorization": "Bearer " + create_access_token({"sub": u.id, "tenant_id": tid, "role": role})}


def _setup(db, tenant, **cfg):
    tenant.business_type = "caravan"
    if cfg:
        tenant.brand_config = {**(tenant.brand_config or {}), "accounts": AccountsSettings(**cfg).model_dump(mode="json")}
    p = Property(id=gen_uuid(), tenant_id=tenant.id, name="Ratha 1", slug=f"r-{uuid.uuid4().hex[:6]}", type="caravan",
                 is_active=True)
    db.add(p)
    db.flush()
    return p


def _stay(db, tid, prop, ci, co, total, gst=12, status="confirmed", channel="direct", name="Kabir S."):
    g = Guest(id=gen_uuid(), tenant_id=tid, name=name, phone=f"+9198{uuid.uuid4().int % 10**8:08d}")
    db.add(g)
    db.flush()
    s = Stay(id=gen_uuid(), tenant_id=tid, guest_id=g.id, property_id=prop.id, check_in=ci, check_out=co, status=status,
             total_amount=total, channel_source=channel, gst_percent=gst)
    db.add(s)
    db.flush()
    return s


def _file(db, stay):
    f = OpsFile(id=gen_uuid(), tenant_id=stay.tenant_id, stay_id=stay.id, pack="caravan_rv", state="handed_over", details={})
    db.add(f)
    db.flush()
    return f


def _bill(db, f, category, amount, gst=None, on=date(2026, 11, 9)):
    db.add(OpsExpense(id=gen_uuid(), tenant_id=f.tenant_id, file_id=f.id, category=category, amount=amount,
                      gst_amount=gst, bill_date=on, source="manual"))


def _kabir(db, tenant, prop):
    """The canvas booking: 96,000 trip + food 8,960 (catalogue meal) + bonfire 3,360 (typed) + extra distance 3,680,
    GST 12% inside = 1,12,000 / 1,00,000 net. Bills: fuel 16,800, groceries 3,900."""
    s = _stay(db, tenant.id, prop, date(2026, 11, 8), date(2026, 11, 10), 96000)
    meal = PropertyAddOn(id=gen_uuid(), tenant_id=tenant.id, property_id=prop.id, name="Breakfast and dinner",
                         category="meal", price=4480, price_type="per_night")
    db.add(meal)
    db.flush()
    db.add_all([
        StayAddOn(tenant_id=tenant.id, stay_id=s.id, addon_id=meal.id, name="Breakfast and dinner", quantity=2, unit_price=4480),
        StayAddOn(tenant_id=tenant.id, stay_id=s.id, name="Bonfire setup", quantity=1, unit_price=3360),
        StayAddOn(tenant_id=tenant.id, stay_id=s.id, name="Extra distance", quantity=1, unit_price=3680),
    ])
    f = _file(db, s)
    _bill(db, f, "fuel", 16800)
    _bill(db, f, "groceries", 3900)
    db.flush()
    return s


def _row(out, key):
    return next(r for r in out["statement"] if r.get("key") == key)


# ── The calculation ────────────────────────────────────────────────────────────────────────────────────────────────

def test_month_streams_gst_bills_overheads_and_meta_ads(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    s = _kabir(db, tenant, prop)
    _stay(db, tenant.id, prop, date(2026, 12, 2), date(2026, 12, 4), 50000)            # December: not in November
    _stay(db, tenant.id, prop, date(2026, 11, 20), date(2026, 11, 22), 70000, status="cancelled")
    db.add_all([
        AccountExpense(tenant_id=tenant.id, label="Salaries", category="salaries", amount=180000,
                       spent_on=date(2026, 10, 1), repeats="monthly"),
        AccountExpense(tenant_id=tenant.id, label="October rent", category="rent", amount=35000, spent_on=date(2026, 10, 5)),
        AccountExpense(tenant_id=tenant.id, label="Old phone plan", category="software_phone", amount=999,
                       spent_on=date(2026, 6, 1), repeats="monthly", ends_on=date(2026, 10, 31)),
        AdMetric(tenant_id=tenant.id, ad_account_id="act_1", date=date(2026, 11, 3), ad_id="a1", spend=1000),
        AdMetric(tenant_id=tenant.id, ad_account_id="act_1", date=date(2026, 11, 4), ad_id="a1", spend=500),
        AdMetric(tenant_id=tenant.id, ad_account_id="act_1", date=date(2026, 12, 1), ad_id="a1", spend=9999),
        StayDeposit(tenant_id=tenant.id, stay_id=s.id, amount=10000, status="held"),
    ])
    db.flush()

    out = pnl.period(db, tenant, NOV, TODAY)
    t = out["totals"]
    assert (t["revenue"], t["gst"], t["net"]) == (112000.0, 12000.0, 100000.0)
    assert t["bookings"] == 1 and t["direct_costs"] == 20700.0 and t["meta_ads"] == 1500.0
    assert t["overheads"] == 181500.0                           # salaries (monthly) + Meta ads; Oct rent and stopped plan out
    assert t["profit"] == pytest.approx(100000 - 20700 - 181500)
    assert out["core_label"] == "Trips"
    streams = {st["key"]: st for st in out["streams"]}
    assert streams["core"]["revenue"] == 96000.0 and streams["core"]["net"] == pytest.approx(85714.29)
    assert streams["food"]["net"] == 8000.0 and streams["food"]["costs"] == 3900.0   # groceries count against food
    assert streams["experiences"]["net"] == 3000.0 and streams["extra_distance"]["net"] == pytest.approx(3285.71)
    assert streams["core"]["costs"] == 16800.0
    assert _row(out, "overhead:meta_ads")["label"] == "Meta ads (read from Meta)"
    assert _row(out, "operating_profit")["amount"] == pytest.approx(-102200.0)
    row = out["bookings"][0]
    assert row["booking_id"] == s.id and row["profit"] == 79300.0 and row["margin_pct"] == 79.3
    assert row["overhead_share"] == 181500.0 and row["share"] is None
    assert out["not_counted"]["deposits_held"] == 10000.0
    assert [m["month"] for m in out["trend"]] == ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]
    assert out["trend"][4]["profit"] == pytest.approx(-(180000 + 35000 + 999))       # October: overheads only


def test_nights_basis_splits_a_booking_across_months(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant, basis="nights")
    _stay(db, tenant.id, prop, date(2026, 11, 30), date(2026, 12, 2), 20000, gst=0)
    nov, dec = pnl.period(db, tenant, NOV, TODAY), pnl.period(db, tenant, "2026-12", TODAY)
    assert nov["totals"]["revenue"] == 10000.0 and dec["totals"]["revenue"] == 10000.0
    assert nov["bookings"][0]["share"] == 0.5


def test_payment_basis_counts_money_on_the_day_it_came_in(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant, basis="payment")
    s = _stay(db, tenant.id, prop, date(2026, 12, 20), date(2026, 12, 22), 22400)
    db.add(StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=11200, method="upi", paid_on=date(2026, 11, 25)))
    db.flush()
    out = pnl.period(db, tenant, NOV, TODAY)
    assert out["totals"]["revenue"] == 11200.0 and out["totals"]["net"] == 10000.0


def test_input_credit_and_estimated_fees(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant, claims_itc=True, channel_fees={"Airbnb": Decimal(15)}, gateway_fee_percent=Decimal(2))
    s = _stay(db, tenant.id, prop, date(2026, 11, 5), date(2026, 11, 7), 11200, channel="Airbnb")
    db.add(StayPayment(tenant_id=tenant.id, stay_id=s.id, amount=11200, method="razorpay", paid_on=date(2026, 11, 1)))
    _bill(db, _file(db, s), "fuel", 11800, gst=1800)
    db.flush()
    out = pnl.period(db, tenant, NOV, TODAY)
    t = out["totals"]
    assert t["direct_costs"] == 10000.0                         # GST claimed back
    assert t["fees"] == pytest.approx(10000 * 0.15 + 11200 * 0.02)
    assert _row(out, "fee:commission")["estimate"] is True
    assert t["profit"] == pytest.approx(10000 - 10000 - 1500 - 224)


def test_booking_pnl_in_full_and_other_tenant_hidden(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    s = _kabir(db, tenant, prop)
    out = pnl.booking_pnl(db, tenant, s.id, TODAY)
    assert out["revenue"] == 112000.0 and out["bills"] == 20700.0 and out["month"] == NOV
    assert {ln["stream_label"] for ln in out["lines"]} == {"Trips", "Food and meals", "Experiences", "Extra distance"}
    assert len(out["bills_list"]) == 2
    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(other)
    db.flush()
    assert pnl.booking_pnl(db, other, s.id, TODAY) is None
    assert pnl.period(db, other, NOV, TODAY)["totals"]["revenue"] == 0.0


def test_gst_month_follows_invoices_and_bills(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    s = _kabir(db, tenant, prop)
    paid_only = _stay(db, tenant.id, prop, date(2026, 11, 14), date(2026, 11, 16), 56000, name="Rohan K.")
    db.add(StayPayment(tenant_id=tenant.id, stay_id=paid_only.id, amount=56000, method="upi", paid_on=date(2026, 11, 10)))
    db.add(Invoice(tenant_id=tenant.id, stay_id=s.id, kind="invoice", number="INV/2026-27/0042", financial_year="2026-27",
                   status="issued", gst_rate=12, taxable_value=100000, cgst=6000, sgst=6000, igst=0, total=112000,
                   buyer={"name": "Kabir S."}, issued_at=datetime(2026, 11, 5, 6, 0, tzinfo=UTC)))
    db.add(AccountExpense(tenant_id=tenant.id, label="Yard rent", category="rent", amount=35000, gst_amount=5339,
                          spent_on=date(2026, 9, 1), repeats="monthly"))
    db.flush()
    out = pnl.gst(db, tenant, NOV, TODAY)
    assert out["output"]["tax"] == 12000.0 and out["output"]["invoices"] == 1
    assert out["input"]["tax"] == 5339.0 and out["input"]["without_gst_typed"] == 2   # the two booking bills
    assert out["payable_with_credit"] == 6661.0 and out["payable_without_credit"] == 12000.0
    assert [r["guest"] for r in out["not_invoiced"]] == ["Rohan K."]
    # the booking with the invoice takes the invoice's own rate
    assert pnl.booking_pnl(db, tenant, s.id, TODAY)["invoice"] == "INV/2026-27/0042"


def test_booking_gst_rates_is_the_invoice_rule(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    a = _stay(db, tenant.id, prop, date(2026, 11, 1), date(2026, 11, 2), 1000, gst=5)
    b = _stay(db, tenant.id, prop, date(2026, 11, 1), date(2026, 11, 2), 1000, gst=None)
    rates = invoice_service.booking_gst_rates(db, tenant, [a, b])
    assert rates[a.id] == 5.0 and rates[b.id] == 0.0               # no GSTIN on the profile = no GST


def test_ops_trip_account_uses_the_same_rate_as_accounts(db, tenant_and_user):
    """The ops Trip / Stay Account Report (ops_money.gst_percent) and Accounts read ONE rule: the issued invoice's rate,
    else the booking's own (here: the slab on it, else 0 with no GSTIN). It used to fall back to a fixed 18%."""
    from app.services import ops_money

    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    plain = _stay(db, tenant.id, prop, date(2026, 11, 1), date(2026, 11, 2), 1000, gst=None)
    slab = _stay(db, tenant.id, prop, date(2026, 11, 3), date(2026, 11, 4), 1000, gst=5)
    invoiced = _stay(db, tenant.id, prop, date(2026, 11, 5), date(2026, 11, 6), 1120, gst=18)
    db.add(Invoice(tenant_id=tenant.id, stay_id=invoiced.id, kind="invoice", number="INV/2026-27/0007",
                   financial_year="2026-27", status="issued", gst_rate=12, taxable_value=1000, cgst=60, sgst=60, igst=0,
                   total=1120, buyer={"name": "Kabir S."}, issued_at=datetime(2026, 11, 5, 6, 0, tzinfo=UTC)))
    db.flush()
    stays = (plain, slab, invoiced)
    assert [ops_money.gst_percent(db, s) for s in stays] == [Decimal(0), Decimal(5), Decimal(12)]
    assert [pnl.booking_pnl(db, tenant, s.id, TODAY)["gst_percent"] for s in stays] == [0.0, 5.0, 12.0]


def test_overhead_service_add_change_remove_audited(db, tenant_and_user):
    tenant, user = tenant_and_user["tenant"], tenant_and_user["user"]
    _setup(db, tenant)
    e = pnl.add_expense(db, tenant, user.id, ExpenseIn(label="Insurance", category="insurance", amount=Decimal(22000),
                                                       spent_on=date(2026, 11, 1), repeats="monthly"))
    db.commit()
    assert pnl.overhead_counts(e, date(2027, 3, 1), date(2027, 3, 31))
    actions = {a for (a,) in db.query(AuditLog.action).filter(AuditLog.tenant_id == tenant.id)}
    assert "accounts.expense_added" in actions


# ── Endpoints ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_pnl_endpoint_owner_ok_reservations_forbidden(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    _kabir(db, tenant, prop)
    db.commit()
    r = client.get(f"/api/v1/accounts/pnl?month={NOV}", headers=_h(tenant_and_user))
    assert r.status_code == 200 and r.json()["totals"]["net"] == 100000.0
    assert client.get(f"/api/v1/accounts/pnl?month={NOV}", headers=_role(db, tenant.id, "reservations")).status_code == 403
    assert client.get("/api/v1/accounts/pnl?month=nov", headers=_h(tenant_and_user)).status_code == 422


def test_expense_endpoints_roles_and_cross_tenant(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    db.commit()
    body = {"label": "Yard rent", "category": "rent", "amount": 35000, "gst_amount": 5339, "spent_on": "2026-11-01",
            "repeats": "monthly"}
    r = client.post("/api/v1/accounts/expenses", json=body, headers=_h(tenant_and_user))
    assert r.status_code == 201, r.text
    eid = r.json()["id"]
    assert client.post("/api/v1/accounts/expenses", json=body,
                       headers=_role(db, tenant.id, "marketing")).status_code == 403   # can read money, cannot add costs
    bad = {**body, "gst_amount": 40000}
    assert client.post("/api/v1/accounts/expenses", json=bad, headers=_h(tenant_and_user)).status_code == 422
    r = client.patch(f"/api/v1/accounts/expenses/{eid}", json={"ends_on": "2026-12-31"}, headers=_h(tenant_and_user))
    assert r.status_code == 200 and r.json()["ends_on"] == "2026-12-31"
    ex = client.get(f"/api/v1/accounts/expenses?month={NOV}", headers=_h(tenant_and_user)).json()
    assert ex["overheads_total"] == 35000.0 and ex["overheads"][0]["unit"] is None

    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(other)
    db.commit()
    seed_capabilities(db, other.id)
    stranger = _role(db, other.id, "owner")
    assert client.patch(f"/api/v1/accounts/expenses/{eid}", json={"amount": 1}, headers=stranger).status_code == 404
    assert client.delete(f"/api/v1/accounts/expenses/{eid}", headers=stranger).status_code == 404
    assert client.delete(f"/api/v1/accounts/expenses/{eid}", headers=_h(tenant_and_user)).status_code == 204


def test_settings_endpoint_audited_and_not_via_tenants(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    _setup(db, tenant)
    db.commit()
    r = client.put("/api/v1/accounts/settings", headers=_h(tenant_and_user),
                   json={"basis": "nights", "claims_itc": False, "channel_fees": {"Booking.com": 18}, "overhead_share": True})
    assert r.status_code == 200, r.text
    assert r.json()["settings"]["channel_fees"] == {"bookingcom": "18"}
    assert db.query(AuditLog).filter(AuditLog.tenant_id == tenant.id, AuditLog.action == "accounts.settings_changed").count() == 1
    r = client.patch("/api/v1/tenants/me", headers=_h(tenant_and_user), json={"brand_config": {"accounts": {"basis": "payment"}}})
    assert r.status_code == 422


def test_export_xlsx(client, db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    _kabir(db, tenant, prop)
    db.commit()
    r = client.get(f"/api/v1/accounts/export.xlsx?month={NOV}", headers=_h(tenant_and_user))
    assert r.status_code == 200 and "spreadsheetml" in r.headers["content-type"]
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Profit and loss", "Bookings", "Expenses", "GST"]
    labels = [c.value for c in wb["Profit and loss"]["A"]]
    assert "Operating profit" in labels and "Trips" in labels
    assert client.get(f"/api/v1/accounts/export.xlsx?month={NOV}",
                      headers=_role(db, tenant.id, "marketing")).status_code == 403   # no reports.export


def _comp(db, stay, status, rupees=5000, approved=datetime(2026, 11, 15, 6, 0, tzinfo=UTC)):
    from app.models.ops_files import GuestCompensation

    c = GuestCompensation(id=gen_uuid(), tenant_id=stay.tenant_id, stay_id=stay.id, kind="discount",
                          amount_paise=rupees * 100, reason="AC was warm", status=status,
                          approved_at=approved if status in ("posted", "declined") else None)
    db.add(c)
    db.flush()
    return c


def test_posted_guest_compensation_is_a_contra_to_revenue_and_pending_or_declined_are_ignored(db, tenant_and_user):
    tenant = tenant_and_user["tenant"]
    prop = _setup(db, tenant)
    s = _kabir(db, tenant, prop)
    db.flush()
    before = pnl.period(db, tenant, NOV, TODAY)
    assert not any(r.get("key") == "contra:compensation" for r in before["statement"])
    _comp(db, s, "pending", 7000)
    _comp(db, s, "declined", 9000)
    ignored = pnl.period(db, tenant, NOV, TODAY)
    assert _row(ignored, "operating_profit")["amount"] == _row(before, "operating_profit")["amount"]

    _comp(db, s, "posted", 5000)
    out = pnl.period(db, tenant, NOV, TODAY)
    assert (out["totals"]["revenue"], out["totals"]["gst"]) == (112000.0, 12000.0)       # gross revenue and GST untouched
    assert _row(out, "contra:compensation")["amount"] == -5000.0 and _row(out, "contra:compensation")["label"] == "Less: guest compensation"
    assert _row(out, "gross_profit")["amount"] == pytest.approx(_row(before, "gross_profit")["amount"] - 5000)
    assert _row(out, "operating_profit")["amount"] == pytest.approx(_row(before, "operating_profit")["amount"] - 5000)
    keys = [r.get("key") for r in out["statement"]]
    assert keys.index("contra:compensation") == keys.index("net") + 1
    assert out["bookings"][0]["profit"] == pytest.approx(79300.0 - 5000)
