"""The default chart of accounts and journals for a workspace's books (plan: reports/Accounts full accounting plan.md).

Codes follow Zoho and Odoo: assets 1xxx, liabilities 2xxx, equity 3xxx, income 4xxx, direct costs 5xxx, running costs
6xxx, other 7xxx, below EBITDA 8xxx. ``system_key`` is how posting code finds an account; a client can rename any account
and add its own, but a system account is never deleted. Words follow the business type (Trips / Room stays / Stays), like
the P&L (accounts_pnl.core_label). Accounts a business never uses (fuel for a villa) are not seeded; posting makes one on
first use (``ensure``), so a client's data is never lost for want of an account.
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.models.ledger import LedgerAccount, LedgerJournal
from app.models.tenant import Tenant

# group -> (kind, statement section). The P&L and balance sheet layouts read these groups (ledger_reports.PNL).
GROUPS: dict[str, tuple[str, str]] = {
    "bank": ("asset", "Bank and cash"),
    "cash": ("asset", "Bank and cash"),
    "clearing": ("asset", "Money on its way"),
    "receivable": ("asset", "Owed to us"),
    "tax_input": ("asset", "Tax"),
    "current_asset": ("asset", "Other current assets"),
    "fixed_asset": ("asset", "Fixed assets"),
    "advances": ("liability", "Guest money"),
    "deposits_held": ("liability", "Guest money"),
    "tax_output": ("liability", "Tax"),
    "accrued": ("liability", "Costs not yet billed"),
    "payable": ("liability", "Owed by us"),
    "suspense": ("liability", "To sort"),
    "loans": ("liability", "Loans"),
    "equity": ("equity", "Owner's money"),
    "income": ("income", "Income"),
    "other_income": ("income", "Other income"),
    "direct_cost": ("expense", "Direct costs"),
    "fee": ("expense", "Direct costs"),
    "running_cost": ("expense", "Running costs"),
    "other_cost": ("expense", "Other costs"),
    "below_ebitda": ("expense", "Below EBITDA"),
}

# (code, system_key, name, group, trip_only). Order = how the chart lists them.
DEFAULT: list[tuple[str, str | None, str, str, bool]] = [
    ("1100", "bank:default", "Bank", "bank", False),
    ("1150", "cash", "Cash in hand", "cash", False),
    ("1160", "clearing:razorpay", "Razorpay: paid, not settled", "clearing", False),
    ("1170", "clearing:ota", "OTA: collected, not paid out", "clearing", False),
    ("1180", "clearing:netting", "Set against what they owe us", "clearing", False),
    ("1200", "receivable:guests", "Guests and agents owe us", "receivable", False),
    ("1300", "tax:input_gst", "Input GST", "tax_input", False),
    ("1310", "tax:tds_receivable", "TDS deducted by OTAs and clients", "tax_input", False),
    ("1320", "tax:tcs_receivable", "TCS collected by OTAs", "tax_input", False),
    ("1400", "prepaid", "Prepaid costs", "current_asset", False),
    ("1410", "bills_pending", "Bills waiting for their booking", "current_asset", False),
    ("1420", "advances:vendors", "Advances paid to vendors", "current_asset", False),
    ("1500", "fixed:assets", "Vehicles, buildings and equipment", "fixed_asset", False),
    ("1590", "fixed:depreciation", "Accumulated depreciation", "fixed_asset", False),
    ("2100", "advances", "Money received in advance", "advances", False),
    ("2150", "deposits_held", "Security deposits held", "deposits_held", False),
    ("2200", "tax:output_gst", "Output GST payable", "tax_output", False),
    ("2300", "tax:tds_payable", "TDS payable", "tax_output", False),
    ("2400", "payable:vendors", "Vendors we owe", "payable", False),
    ("2460", "payable:guest_refunds", "Guest refunds and credits payable", "payable", False),
    ("2450", "accrued", "Costs accrued (not yet billed)", "accrued", False),
    ("2500", "loans", "Loans", "loans", False),
    ("2990", "paid_unrecorded", "Paid from: not recorded", "suspense", False),
    ("3000", "equity:capital", "Owner's capital", "equity", False),
    ("3100", "equity:drawings", "Owner's drawings", "equity", False),
    ("3900", "equity:retained", "Profit kept", "equity", False),
    ("3950", "equity:opening_difference", "Opening balance difference", "equity", False),
    ("4100", "income:core", "{core}", "income", False),
    ("4200", "income:food", "Food and meals", "income", False),
    ("4300", "income:experiences", "Experiences", "income", False),
    ("4400", "income:transfers", "Transfers", "income", False),
    ("4500", "income:stay_changes", "{stay_changes}", "income", False),
    ("4600", "income:extra_distance", "Extra distance", "income", True),
    ("4900", "income:other", "Other extras", "income", False),
    ("5100", "fee:commission", "Channel commission (estimated)", "fee", False),
    ("5200", "fee:gateway", "Payment gateway fees (estimated)", "fee", False),
    ("5300", "bill:groceries", "Groceries", "direct_cost", False),
    ("5400", "bill:fuel", "Fuel", "direct_cost", True),
    ("5410", "bill:toll", "Tolls", "direct_cost", True),
    ("5420", "bill:parking", "Parking", "direct_cost", True),
    ("5430", "bill:driver", "Driver", "direct_cost", True),
    ("5440", "bill:helper", "Helper", "direct_cost", True),
    ("5500", "bill:consumables", "Consumables", "direct_cost", False),
    ("5600", "bill:repair", "Repairs on bookings", "direct_cost", False),
    ("5900", "bill:other", "Other bills", "direct_cost", False),
    ("6100", "overhead:salaries", "Salaries", "running_cost", False),
    ("6200", "overhead:rent", "Rent", "running_cost", False),
    ("6300", "overhead:maintenance", "Maintenance and servicing", "running_cost", False),
    ("6400", "overhead:insurance", "Insurance", "running_cost", False),
    ("6500", "overhead:utilities", "Electricity and water", "running_cost", False),
    ("6600", "overhead:software_phone", "Software and phone", "running_cost", False),
    ("6700", "overhead:marketing", "Other marketing", "running_cost", False),
    ("6710", "overhead:meta_ads", "Meta ads (read from Meta)", "running_cost", False),
    ("6900", "overhead:other", "Other running costs", "running_cost", False),
    ("6950", "charges:bank", "Bank charges", "running_cost", False),
    ("7300", "other:interest_received", "Interest received", "other_income", False),
    ("7400", "other:compensation", "Guest compensation and goodwill", "other_cost", False),
    ("7900", "other:rounding", "Rounding", "other_cost", False),
    ("7910", "other:cash_difference", "Cash short or over", "other_cost", False),
    ("8100", "below:depreciation", "Depreciation", "below_ebitda", False),
    ("8200", "below:interest", "Loan interest", "below_ebitda", False),
    ("8300", "below:income_tax", "Income tax", "below_ebitda", False),
]
BY_KEY = {row[1]: row for row in DEFAULT if row[1]}

JOURNALS: list[tuple[str, str]] = [
    ("SAL", "Sales"),
    ("PUR", "Purchases and costs"),
    ("BNK", "Bank"),
    ("CSH", "Cash"),
    ("CRD", "Credit card"),
    ("MSC", "Miscellaneous"),
]

# Groups a person may add their own account under (Phase 1: banks, cash, loans, capital, fixed assets, costs, income).
USER_GROUPS = (
    "bank",
    "cash",
    "current_asset",
    "fixed_asset",
    "payable",
    "loans",
    "equity",
    "income",
    "other_income",
    "direct_cost",
    "running_cost",
    "other_cost",
    "below_ebitda",
)


def _words(tenant: Tenant) -> dict[str, str]:
    from app.services.accounts_pnl import core_label, stream_label

    return {"core": core_label(tenant), "stay_changes": stream_label(tenant, "stay_changes")}


def _is_trip(tenant: Tenant) -> bool:
    from app.services.accounts_pnl import core_label

    return core_label(tenant) == "Trips"


def seed(db: Session, tenant: Tenant) -> int:
    """Create the default chart and journals for a workspace (only what is missing). Returns accounts added."""
    words, trip = _words(tenant), _is_trip(tenant)
    have_codes = {c for (c,) in db.query(LedgerAccount.code).filter(LedgerAccount.tenant_id == tenant.id)}
    have_keys = {
        k
        for (k,) in db.query(LedgerAccount.system_key).filter(
            LedgerAccount.tenant_id == tenant.id, LedgerAccount.system_key.isnot(None)
        )
    }
    added = 0
    for code, key, name, group, trip_only in DEFAULT:
        if trip_only and not trip:
            continue
        if key in have_keys or code in have_codes:
            continue
        db.add(
            LedgerAccount(
                tenant_id=tenant.id,
                code=code,
                name=name.format(**words),
                kind=GROUPS[group][0],
                group_key=group,
                system_key=key,
            )
        )
        added += 1
    have_j = {c for (c,) in db.query(LedgerJournal.code).filter(LedgerJournal.tenant_id == tenant.id)}
    for code, name in JOURNALS:
        if code not in have_j:
            db.add(LedgerJournal(tenant_id=tenant.id, code=code, name=name))
    db.flush()
    return added


def accounts_by_key(db: Session, tenant_id: str) -> dict[str, LedgerAccount]:
    return {
        a.system_key: a
        for a in db.query(LedgerAccount).filter(
            LedgerAccount.tenant_id == tenant_id, LedgerAccount.system_key.isnot(None)
        )
    }


def ensure(db: Session, tenant: Tenant, key: str, cache: dict[str, LedgerAccount]) -> LedgerAccount:
    """The account for a system key, made on first use when the default chart has it (or, for an unknown bill or overhead
    category, a new account in the same range named after the category)."""
    acct = cache.get(key)
    if acct is not None:
        return acct
    row = BY_KEY.get(key)
    if row is not None:
        code, _, name, group, _ = row
    else:
        prefix, _, rest = key.partition(":")
        group = {"bill": "direct_cost", "overhead": "running_cost", "income": "income"}.get(prefix)
        if group is None:
            raise KeyError(f"No ledger account for {key}")
        code, name = _free_code(db, tenant.id, {"bill": 5900, "overhead": 6900, "income": 4900}[prefix]), rest.title()
    taken = db.query(LedgerAccount).filter(LedgerAccount.tenant_id == tenant.id, LedgerAccount.code == code).first()
    if taken is not None:
        code = _free_code(db, tenant.id, int(code))
    acct = LedgerAccount(
        tenant_id=tenant.id,
        code=code,
        name=name.format(**_words(tenant)),
        kind=GROUPS[group][0],
        group_key=group,
        system_key=key,
    )
    db.add(acct)
    db.flush()
    cache[key] = acct
    return acct


def _free_code(db: Session, tenant_id: str, start: int) -> str:
    used = {c for (c,) in db.query(LedgerAccount.code).filter(LedgerAccount.tenant_id == tenant_id)}
    n = start
    while str(n) in used:
        n += 1
    return str(n)


def journal(db: Session, tenant_id: str, code: str) -> LedgerJournal:
    j = db.query(LedgerJournal).filter(LedgerJournal.tenant_id == tenant_id, LedgerJournal.code == code).first()
    if j is None:
        j = LedgerJournal(tenant_id=tenant_id, code=code, name=dict(JOURNALS).get(code, code))
        db.add(j)
        db.flush()
    return j
