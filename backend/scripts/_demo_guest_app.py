"""Guest app, staff phones and the operations screens for a LOCAL demo workspace: four staff on shift, extras with days and
photos, one trip on the road (with live requests and paid extras), one arriving in five days, one just over. Made-up people.
Called by seed_local_demo.py; the private links are printed there. DEMO_PHOTOS=<folder> uses your own pictures, by name
(cover, unit, bonfire, cinema, table, tent, kitchen .jpg); without it the photos are the seed's plain colour cards."""

import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

NOTE = "Demo guest app"
STAFF = [
    ("Suresh Kumar", "+919900000201", ["driver"]),
    ("Ravi Gowda", "+919900000202", ["maintenance"]),
    ("Manju Swamy", "+919900000203", ["housekeeping"]),
    ("Lakshmi Devi", "+919900000204", ["fnb"]),
]
EXTRAS = [
    ("Cinema under the stars", "experience", 2500, "cinema", "Screen, sound and popcorn", "Evenings", "19:30", True, False,
     "The crew sets up a big screen beside your caravan. You choose the film.",
     ["Projector, 120 inch screen, speakers", "Popcorn and hot chocolate for 4"]),
    ("Bonfire night", "experience", 1500, "bonfire", "Wood and setup", "Evenings", "19:30", True, False,
     "A safe fire pit beside the caravan, lit and watched by the crew.", ["Dry wood for 3 hours", "Chairs and blankets", "Marshmallows"]),
    ("Set table", "meal", 3200, "table", "Dinner for 4", "Food", "20:00", True, False,
     "A laid table outside with a home-cooked dinner.", ["Dinner for 4", "Table, lights and linen"]),
    ("Extra tent", "stay", 1800, "tent", "Sleeps 4", "Comfort", "17:00", False, True, "A four-person tent with bedding.", ["Tent", "Mattresses", "Lamp"]),
    ("Stocked kitchen", "meal", 900, "kitchen", "Milk, eggs, tea", "Food", "12:00", False, False, "The fridge is full when you arrive.",
     ["Milk, eggs, bread", "Tea, coffee, sugar"]),
]
ROAD = [("Bengaluru", 12.97, 77.59, "12:00", True), ("", 12.72, 77.28, None, False), ("Mandya, tea stop", 12.52, 76.9, "13:30", True),
        ("Mysuru", 12.31, 76.65, "15:10", True), ("", 12.35, 76.3, None, False), ("Kushalnagar, monastery", 12.46, 75.96, "16:30", True),
        ("Madikeri, lakeside camp", 12.42, 75.74, "17:40", True)]


def seed(db, tenant, owner, make_photo) -> list[tuple[str, str]]:
    from app.core.tenant_tz import get_tenant_now
    from app.models.guest import Guest
    from app.models.guest_addons import GuestAddonOrder
    from app.models.ops import ShiftPattern, StaffDuty, StaffProfile
    from app.models.gps import GpsDevice
    from app.models.property import Property, PropertyAddOn, Stay
    from app.models.stay_finance import StayDeposit, StayPayment, StayPaymentLink
    from app.schemas.guest_app import GuestAppConfig, RequestIn
    from app.schemas.ops_files import AcceptIn
    from app.services import guest_addons, guest_app_config, guest_login, identity_service, ops_requests, payment_events_service, staff_app
    from app.services import ops_trip_service as trips

    tid, now, today = tenant.id, datetime.now(UTC), get_tenant_now(tenant).date()
    folder = Path(os.environ["DEMO_PHOTOS"]) if os.environ.get("DEMO_PHOTOS") else None

    def photo(name: str, top=(74, 96, 72), low=(24, 38, 30)) -> str:
        own = folder / f"{name}.jpg" if folder else None
        raw = own.read_bytes() if own is not None and own.exists() else make_photo(name.title(), top, low)
        return ops_requests.store_photo(tid, "demo", raw, "image/jpeg")

    own_logo = folder / "logo.png" if folder else None
    logo = ops_requests.store_photo(tid, "demo", own_logo.read_bytes(), "image/png") if own_logo is not None and own_logo.exists() else None
    props = db.query(Property).filter_by(tenant_id=tid).order_by(Property.name).limit(2).all()
    staff = {}
    for name, phone, duties in STAFF:
        s = StaffProfile(tenant_id=tid, name=name, phone_e164=phone, active=True, whatsapp_opt_in_at=now)
        db.add(s)
        db.flush()
        staff[name.split()[0]] = s
        for d in duties:
            db.add(StaffDuty(tenant_id=tid, staff_id=s.id, duty=d))
            for day in range(7):
                db.add(ShiftPattern(tenant_id=tid, staff_id=s.id, duty=d, weekday=day, start_minute=0, end_minute=1440))
    db.flush()

    guide = {"wifi_name": "Wanderwheel Guest", "wifi_password": "made-up-pass",
             "card": {"icon": "droplets", "label": "Fresh water", "value": "Full, 300 L", "hint": "Lasts about 2 days"},
             "pages": [{"icon": i, "title": t, "hint": h, "body": b} for i, t, h, b in [
                 ("snowflake", "Air conditioning", "Works parked and moving", "Use the white remote by the sofa. 24 degrees is best at night."),
                 ("bed", "Making the beds", "Two fold-out, one lift bed", "Pull the grey strap on the sofa, then lay the mattress flat."),
                 ("flame", "Gas and cooking", "Open the blue valve first", "The valve is under the sink. Close it before the caravan moves."),
                 ("bath", "Washroom", "Keep water use short", "Hot water needs 10 minutes. Press the red switch by the door."),
                 ("plug", "Power and charging", "Sockets by every seat", "Do not use the kettle and the iron together.")]]}
    cfg = GuestAppConfig(enabled=True, theme="evergreen", font="warm", cover_key=photo("cover"), phone="+919000099999",
                         logo_key=logo, emergency_phone="+919000099998", scan_ids=True, next_offer="10% off for returning guests",
                         features={"indemnity": True},
                         indemnity=[{"icon": i, "title": t, "text": x} for i, t, x in [
                             ("shield", "Safety on the road", "Sample words. Seat belts while moving, the driver's word is final."),
                             ("wallet", "Damage and deposit", "Sample words. ₹10,000 held, returned within 48 hours."),
                             ("flame", "Fire and cooking", "Sample words. Only at places the crew agrees to."),
                             ("heart", "Medical help", "Sample words. We may call a doctor in an emergency.")]],
                         guides={"default": guide}, quick_replies=["On it now", "I am 5 minutes away", "Done, please check"])
    guest_app_config.update(db, tenant, owner.id, cfg)

    pics, extras = {}, {}
    for p in props:
        for name, cat, price, pic, tag, group, ready, pick, asks, text, inc in EXTRAS:
            pics.setdefault(pic, photo(pic))
            a = PropertyAddOn(tenant_id=tid, property_id=p.id, name=name, category=cat, price=price, price_type="per_stay", description=text,
                              is_active=True, needs_approval=asks,
                              details={"tagline": tag, "includes": inc, "group": group, "ready_time": ready, "pick_day": pick, "photo_key": pics[pic]})
            db.add(a)
            extras[(p.id, name)] = a
    db.flush()

    def book(name, phone, prop, start, nights, adults, status, paid_share):
        g = Guest(tenant_id=tid, name=name, phone=phone)
        db.add(g)
        db.flush()
        identity_service.add_signal(db, tid, g.id, "phone", phone, source="demo")
        s = Stay(tenant_id=tid, guest_id=g.id, property_id=prop.id, check_in=start, check_out=start + timedelta(days=nights), adults=adults,
                 children=1, status=status, total_amount=48000, channel_source="direct", internal_notes=NOTE, check_in_time="12:00", check_out_time="12:00")
        db.add(s)
        db.flush()
        db.add(StayPayment(tenant_id=tid, stay_id=s.id, amount=48000 * paid_share, method="upi", reference="DEMO-GA", paid_on=today, created_by=owner.id))
        db.add(StayDeposit(tenant_id=tid, stay_id=s.id, amount=10000, status="pending"))
        db.flush()
        f = trips.ensure_file(db, tid, s)
        trips.accept(db, f, AcceptIn(route="Bengaluru to Coorg", stops=[x[0] for x in ROAD if x[4]], allowance_km=600, extra_km_rate=60, rate_includes_gst=True), owner.id)
        f.details = {**f.details, "driver_staff_id": staff["Suresh"].id, "helper_staff_id": staff["Manju"].id}
        f.gps_route = {"points": [{"name": n, "lat": la, "lng": lo, "time": t, "stop": st} for n, la, lo, t, st in ROAD], "detours": []}
        return s, f

    live, f = book("Priya Nair", "+919900000301", props[0], today, 2, 3, "checked_in", 1)
    f.dispatched_at, f.state = now - timedelta(hours=3), "on_trip"
    soon, _ = book("Arun Mehta", "+919900000302", props[0], today + timedelta(days=5), 2, 3, "confirmed", 0.5)
    past, pf = book("Sana Iqbal", "+919900000303", props[1], today - timedelta(days=3), 2, 3, "checked_out", 1)
    pf.dispatched_at, pf.returned_at, pf.state = now - timedelta(days=3), now - timedelta(days=1), "returned"
    db.query(StayDeposit).filter_by(stay_id=past.id).update({"status": "released", "resolved_on": today})
    db.add(GpsDevice(tenant_id=tid, external_id="demo-tracker-1", label="Tracker 1", property_id=props[0].id, active=True, provider="webhook",
                     last_seen_at=now, last_lat=12.36, last_lng=76.45, last_speed_kmh=48, last_heading=290, last_ignition=True))
    db.commit()

    def ask(kind, text):
        item, _ = ops_requests.open_request(db, live, RequestIn(type=kind, text=text, client_id=uuid.uuid4().hex), None)
        return item

    keys = [t.key for t in guest_app_config.get(tenant).request_types]
    ac = ask(keys[0], "The AC is running but the air is warm.")
    ops_requests.accept(db, ac, staff_id=staff["Ravi"].id)
    ops_requests.team_wrote(db, ac, "Ravi Gowda", "Sorry about that, Priya. Switch it off for 5 minutes. I am leaving now.", None)
    ops_requests.guest_wrote(db, ac, "Still warm in the back bedroom.", None)
    ops_requests.on_way(db, ac, 25, staff_id=staff["Ravi"].id)
    ask(keys[1], "Two fresh towels please")
    db.commit()
    a = extras[(props[0].id, "Bonfire night")]
    try:
        guest_addons.place_order(db, live, [{"addon_id": a.id, "quantity": 1, "wanted_on": today}])
        order = db.query(GuestAddonOrder).filter_by(tenant_id=tid, stay_id=live.id).one()
        paid = {"id": f"pay_demo_{uuid.uuid4().hex[:10]}", "amount": 150000, "method": "upi"}
        payment_events_service.on_payment_link_paid(db, tenant, db.get(StayPaymentLink, order.payment_link_id), paid)
        db.refresh(order)
        staff_app.set_progress(db, order, "preparing", staff_id=staff["Manju"].id)
        guest_addons.place_order(db, live, [{"addon_id": extras[(props[0].id, "Extra tent")].id, "quantity": 1, "wanted_on": None}])
    except Exception as exc:  # noqa: BLE001 -- the demo still opens without a paid extra
        db.rollback()
        print("Demo extra not ordered:", exc)
    out = [("Guest on the road", guest_login.link_for(db, live)), ("Guest arriving in 5 days", guest_login.link_for(db, soon)),
           ("Guest after the trip", guest_login.link_for(db, past)), ("Staff phone (Ravi)", staff_app.url_for(db, staff["Ravi"])),
           ("Staff phone (Manju)", staff_app.url_for(db, staff["Manju"]))]
    db.commit()
    return out
