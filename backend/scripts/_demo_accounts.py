"""Accounts demo data for a LOCAL demo workspace: six months of bookings with add-ons (food, experiences, transfers,
extra distance), payments, tax invoices, bills on each trip/stay file, monthly overheads, Meta ad spend and the
accounting choices (channel fees, gateway fee). Every row it makes is marked so a re-run replaces exactly those rows:
stays.internal_notes = MARK, account_expenses.note / property_addons.description start with MARK, ad_metrics.ad_id = AD_ID.

Called by seed_local_demo.py; for a workspace that is already seeded run scripts/seed_accounts_demo.py.
Numbers are made up. Works for any business type: caravans get trips and extra distance, everything else stays.
"""
import random
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

MARK = "Demo accounts"
AD_ID = "demo-acct-ad"
FIRST_NAMES = ["Ananya", "Kabir", "Meera", "Rohan", "Sneha", "Vikram", "Divya", "Farhan", "Ishita", "Arjun", "Tara",
               "Nikhil", "Pooja", "Siddharth", "Lavanya", "Aditya", "Rhea", "Karthik", "Naina", "Varun", "Zoya", "Manish"]
SURNAMES = ["R.", "S.", "K.", "P.", "N.", "A.", "M.", "D.", "G.", "T."]
# bookings checking in per month, oldest first (the last one is the current month, part future)
PER_MONTH = (8, 9, 8, 10, 12, 14, 10)
CHANNELS = ["direct"] * 5 + ["website"] * 3 + ["instagram", "referral", "makemytrip", "makemytrip"]


def _clear(db, tid):
    from sqlalchemy import text
    ids = [r[0] for r in db.execute(text("SELECT id FROM stays WHERE tenant_id=:t AND internal_notes=:m"), {"t": tid, "m": MARK})]
    if ids:
        p = {"t": tid, "ids": tuple(ids)}
        guests = [r[0] for r in db.execute(text("SELECT DISTINCT guest_id FROM stays WHERE tenant_id=:t AND id IN :ids"), p)]
        files = [r[0] for r in db.execute(text("SELECT id FROM ops_files WHERE tenant_id=:t AND stay_id IN :ids"), p)]
        if files:
            db.execute(text("DELETE FROM ops_expenses WHERE tenant_id=:t AND file_id IN :f"), {"t": tid, "f": tuple(files)})
            db.execute(text("DELETE FROM ops_file_events WHERE tenant_id=:t AND file_id IN :f"), {"t": tid, "f": tuple(files)})
            db.execute(text("DELETE FROM ops_files WHERE tenant_id=:t AND id IN :f"), {"t": tid, "f": tuple(files)})
        for table in ("invoices", "stay_addons", "stay_payments", "stay_deposits", "stay_instalments"):
            db.execute(text(f"DELETE FROM {table} WHERE tenant_id=:t AND stay_id IN :ids"), p)
        db.execute(text("DELETE FROM stays WHERE tenant_id=:t AND id IN :ids"), p)
        if guests:
            db.execute(text("DELETE FROM guests WHERE tenant_id=:t AND id IN :g AND id NOT IN (SELECT guest_id FROM stays WHERE tenant_id=:t)"),
                       {"t": tid, "g": tuple(guests)})
    db.execute(text("DELETE FROM account_expenses WHERE tenant_id=:t AND note LIKE :m"), {"t": tid, "m": MARK + "%"})
    db.execute(text("DELETE FROM ad_metrics WHERE tenant_id=:t AND ad_id=:a"), {"t": tid, "a": AD_ID})
    db.flush()


def _catalog(db, tenant, props, caravan):
    """One add-on catalogue per unit (made once, kept on re-runs)."""
    from app.models.property import PropertyAddOn
    items = [("Breakfast and dinner", "meal", 2200, "per_night"), ("Bonfire and barbecue", "experience", 3000, "per_stay"),
             ("Birthday decoration", "experience", 4500, "per_stay"),
             ("Airport pickup" if not caravan else "Home pickup", "transfer", 2500, "per_stay"),
             ("Late check-out" if not caravan else "Extra hours", "stay", 3500, "per_stay")]
    out = {}
    for p in props:
        have = {a.name: a for a in db.query(PropertyAddOn).filter_by(tenant_id=tenant.id, property_id=p.id)}
        for name, cat, price, kind in items:
            a = have.get(name)
            if a is None:
                a = PropertyAddOn(tenant_id=tenant.id, property_id=p.id, name=name, category=cat, price=price,
                                  price_type=kind, description=f"{MARK}: sample add-on", is_active=True)
                db.add(a)
                db.flush()
            out[(p.id, name)] = a
    return out, items


def seed(db, tenant, owner, today=None):
    from app.core.tenant_tz import get_tenant_now
    from app.models.account_expense import AccountExpense
    from app.models.ad_metrics import AdMetric
    from app.models.guest import Guest
    from app.models.invoice import Invoice
    from app.models.ops_files import OpsExpense, OpsFile
    from app.models.property import Property, Stay
    from app.models.stay_finance import StayAddOn, StayDeposit, StayPayment
    from app.schemas.accounts import AccountsSettings
    from app.services import invoice_service, ops_pack_catalog, vehicle_pool

    rnd = random.Random(1729)
    tid = tenant.id
    today = today or get_tenant_now(tenant).date()
    _clear(db, tid)
    props = [p for p in db.query(Property).filter_by(tenant_id=tid, is_active=True).order_by(Property.name)
             if not vehicle_pool.is_placeholder_name(p.name)]
    if not props:
        return {"bookings": 0, "reason": "no units"}
    pack = ops_pack_catalog.pack_for_business_type(tenant.business_type)
    caravan = pack is not None and ops_pack_catalog.get(pack)["file_word"] == "trip"
    gst_rate = 12 if caravan else 18
    catalog, items = _catalog(db, tenant, props, caravan)

    month0 = today.replace(day=1)
    months = []
    m = month0
    for _ in range(len(PER_MONTH) - 1):
        m = (m - timedelta(days=1)).replace(day=1)
    for _ in PER_MONTH:
        months.append(m)
        m = (m.replace(day=28) + timedelta(days=4)).replace(day=1)

    stays = invoices = bills = 0
    seq = 1
    for month, count in zip(months, PER_MONTH):
        days_in = ((month.replace(day=28) + timedelta(days=4)).replace(day=1) - month).days
        for k in range(count):
            nights = rnd.choice([1, 2, 2, 2, 3, 3, 4])
            day = min(days_in, 1 + int((k + 0.5) * days_in / count))
            ci = month.replace(day=day)
            co = ci + timedelta(days=nights)
            prop = props[(seq + k) % len(props)]
            per_night = rnd.choice([18000, 21000, 24000, 28000]) if caravan else rnd.choice([14000, 18500, 22000, 26000])
            total = Decimal(per_night * nights + rnd.choice([0, 2000, 4000]))
            status = "checked_out" if co <= today else ("checked_in" if ci <= today else "confirmed")
            channel = rnd.choice(CHANNELS if caravan else CHANNELS + ["airbnb", "bookingcom"])
            g = Guest(tenant_id=tid, name=f"{rnd.choice(FIRST_NAMES)} {rnd.choice(SURNAMES)}", phone="")
            db.add(g)
            db.flush()
            s = Stay(tenant_id=tid, guest_id=g.id, property_id=prop.id, check_in=ci, check_out=co,
                     adults=rnd.choice([2, 2, 3, 4]), status=status, total_amount=total, channel_source=channel,
                     gst_percent=gst_rate, internal_notes=MARK)
            db.add(s)
            db.flush()
            stays += 1
            seq += 1
            # add-ons: food on most, an experience on some, a transfer/stay change now and then, extra km on trips
            lines = []
            if rnd.random() < 0.65:
                lines.append((catalog[(prop.id, "Breakfast and dinner")], nights, Decimal(2200)))
            if rnd.random() < 0.4:
                name = rnd.choice(["Bonfire and barbecue", "Birthday decoration"])
                a = catalog[(prop.id, name)]
                lines.append((a, 1, Decimal(str(a.price))))
            if rnd.random() < 0.2:
                name = items[3][0] if rnd.random() < 0.5 else items[4][0]
                a = catalog[(prop.id, name)]
                lines.append((a, 1, Decimal(str(a.price))))
            for a, qty, price in lines:
                db.add(StayAddOn(tenant_id=tid, stay_id=s.id, addon_id=a.id, name=a.name, quantity=qty, unit_price=price))
            extra_km = 0
            if caravan and status == "checked_out" and rnd.random() < 0.35:
                extra_km = rnd.choice([60, 90, 120, 180])
                db.add(StayAddOn(tenant_id=tid, stay_id=s.id, name="Extra distance", quantity=1,
                                 unit_price=Decimal(extra_km * 28), notes=f"{extra_km} km over the allowance"))
            gross = total + sum((price * qty for _, qty, price in lines), Decimal(0)) + Decimal(extra_km * 28)
            # money: past and current = paid in full; future = 50% advance
            paid_on = min(ci - timedelta(days=rnd.choice([3, 7, 12])), today)
            method = rnd.choice(["razorpay", "razorpay", "upi", "bank_transfer"])
            if status == "confirmed":
                db.add(StayPayment(tenant_id=tid, stay_id=s.id, amount=(gross / 2).quantize(Decimal("1")), method=method,
                                   reference=f"DEMO-ACC-{seq:04d}", paid_on=paid_on, created_by=owner.id))
            else:
                adv = (gross * Decimal("0.5")).quantize(Decimal("1"))
                db.add(StayPayment(tenant_id=tid, stay_id=s.id, amount=adv, method=method, reference=f"DEMO-ACC-{seq:04d}",
                                   paid_on=paid_on, created_by=owner.id))
                db.add(StayPayment(tenant_id=tid, stay_id=s.id, amount=gross - adv, method="upi", reference=f"DEMO-ACC-{seq:04d}B",
                                   paid_on=min(ci, today), created_by=owner.id))
            if rnd.random() < 0.3:
                held = status != "checked_out"
                db.add(StayDeposit(tenant_id=tid, stay_id=s.id, amount=10000, status="held" if held else "released",
                                   method="upi", collected_on=ci, resolved_on=None if held else co))
            db.flush()
            # tax invoice on the first payment (the real flow issues it from the payment follow-up)
            fy = invoice_service.financial_year(paid_on)
            inv_lines = invoice_service.stay_lines(db, tid, s)
            calc = invoice_service.compute(inv_lines, gst_rate, "29", None)
            db.add(Invoice(tenant_id=tid, stay_id=s.id, kind="invoice",
                           number=invoice_service.next_number(db, tid, fy, "INV"), financial_year=fy, status="issued",
                           gst_rate=gst_rate, taxable_value=calc["taxable_value"], cgst=calc["cgst"], sgst=calc["sgst"],
                           igst=calc["igst"], total=calc["total"], amount_received=calc["total"], balance_due=0,
                           place_of_supply="29", lines=calc["lines"],
                           seller={"legal_name": tenant.brand_name or tenant.name}, buyer={"name": g.name},
                           booking_ref=invoice_service.booking_ref(s), created_by=owner.id,
                           issued_at=datetime.combine(paid_on, time(11, 0), tzinfo=UTC)))
            invoices += 1
            # bills on the file: every trip/stay that has started, except a few left without bills (shown as such)
            if status == "confirmed" or (month == months[-2] and k in (3, 9)):
                continue
            f = OpsFile(tenant_id=tid, stay_id=s.id, pack=pack or "villa", state="closed" if status == "checked_out" else "staying",
                        details={})
            db.add(f)
            db.flush()
            net = gross / (1 + Decimal(gst_rate) / 100)
            if caravan:
                spec = [("fuel", 0.16, None), ("driver", 0.07, None), ("toll", 0.025, None), ("parking", 0.008, None),
                        ("consumables", 0.012, 0.18)]
                if rnd.random() < 0.25:
                    spec.append(("repair", 0.03, 0.18))
            else:
                spec = [("helper", 0.06, None), ("consumables", 0.03, 0.18), ("other", 0.02, 0.18)]
                if rnd.random() < 0.2:
                    spec.append(("repair", 0.025, 0.18))
            if lines and lines[0][0].category == "meal":
                spec.append(("groceries", 0.35 * float(lines[0][2] * lines[0][1]) / float(net), 0.05))
            for cat, share, gst in spec:
                amt = (net * Decimal(str(share)) * Decimal(str(rnd.uniform(0.85, 1.15)))).quantize(Decimal("1"))
                if amt <= 0:
                    continue
                db.add(OpsExpense(tenant_id=tid, file_id=f.id, property_id=prop.id, category=cat, amount=amt,
                                  gst_amount=(amt * Decimal(str(gst)) / (1 + Decimal(str(gst)))).quantize(Decimal("0.01"))
                                  if gst and rnd.random() < 0.8 else None,
                                  vendor={"fuel": "HP Petrol Pump", "toll": "FASTag", "groceries": "Nilgiris"}.get(cat),
                                  bill_date=min(ci + timedelta(days=rnd.randint(0, max(0, nights - 1))), today),
                                  source=rnd.choice(["photo", "manual"]), created_by=owner.id))
                bills += 1

    # overheads: monthly from the first month, plus one-offs
    start = months[0]
    unit2 = props[-1]
    monthly = [("Staff salaries", "salaries", 150000 if caravan else 180000, None),
               ("Parking yard rent" if caravan else "Office rent", "rent", 35000, 5339),
               ("Vehicle insurance (1/12)" if caravan else "Property insurance (1/12)", "insurance", 22000, 3356),
               ("Phones and software", "software_phone", 8400, 1281), ("Electricity and water", "utilities", 6000, None)]
    for label, cat, amount, gst in monthly:
        db.add(AccountExpense(tenant_id=tid, label=label, category=cat, amount=amount, gst_amount=gst, spent_on=start,
                              repeats="monthly", note=f"{MARK}: sample", created_by=owner.id))
    one_offs = [(months[2], "Tyre replacement" if caravan else "Pool pump repair", "maintenance", 48000, 7322, unit2),
                (months[3], "Printed flyers and banners", "marketing", 7500, 1144, None),
                (months[4], "Annual service" if caravan else "Deep cleaning", "maintenance", 26000, 3966, unit2),
                (months[1], "Accountant fee", "other", 12000, 1831, None)]
    for when, label, cat, amount, gst, unit in one_offs:
        db.add(AccountExpense(tenant_id=tid, label=label, category=cat, amount=amount, gst_amount=gst,
                              spent_on=when.replace(day=12), property_id=unit.id if unit else None,
                              note=f"{MARK}: sample", created_by=owner.id))

    # Meta ad spend for the months the main seed has none (it writes the last 30 days)
    have = {d for (d,) in db.query(AdMetric.date).filter(AdMetric.tenant_id == tid)}
    d = months[0]
    while d < today:
        if d not in have:
            spend = Decimal(rnd.randint(1100, 1900))
            imp = int(spend * 9)
            db.add(AdMetric(tenant_id=tid, ad_account_id="act_000000000000001", date=d, campaign_id="2383000000000001",
                            campaign_name="Weekend escapes - CTWA", adset_id="23840000000001", adset_name="Bengaluru 25-45",
                            ad_id=AD_ID, ad_name="Weekend escapes - CTWA / ad 0", spend=spend, impressions=imp,
                            reach=int(imp * 0.7), clicks=imp // 60, conversations_started=rnd.randint(1, 5)))
        d += timedelta(days=1)

    cfg = dict(tenant.brand_config or {})
    cfg["accounts"] = AccountsSettings(basis="check_in", claims_itc=False,
                                       channel_fees={"makemytrip": Decimal(18), "airbnb": Decimal(15), "bookingcom": Decimal(18)},
                                       gateway_fee_percent=Decimal("2.36"), overhead_share=True).model_dump(mode="json")
    tenant.brand_config = cfg
    db.commit()
    return {"bookings": stays, "invoices": invoices, "bills": bills, "months": [m.strftime("%Y-%m") for m in months]}
