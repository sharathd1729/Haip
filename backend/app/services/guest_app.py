"""The guest app, one private link per stay (/r/app/<token>): everything the guest sees. Read here, written by guest_addons
(extras), guest_checkin (IDs, indemnity) and ops_requests (help). Prices are the business's published add-on prices.

``open_link`` is the only way in: it finds the stay from the token (guest_addons.by_token), checks the business uses the app,
and, when the business asks for it, that this phone has passed the WhatsApp code.
"""

from __future__ import annotations

import hmac
import re
from datetime import UTC, datetime, timedelta

import structlog
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.tenant_tz import get_tz
from app.models.gps import GpsDevice
from app.models.guest_addons import GuestAddonLink, GuestAddonOrder
from app.models.invoice import Invoice
from app.models.ops import OpsItem, StaffProfile
from app.models.ops_files import OpsFile
from app.models.property import Property, Stay
from app.models.stay_finance import StayDeposit, StayPaymentLink
from app.models.tenant import Tenant
from app.schemas.guest_app import EMERGENCY, GuestAppConfig, RatingIn
from app.services import booking_service as bsvc
from app.services import guest_addons, guest_app_config, guest_checkin, media_storage, ops_requests
from app.services import ops_escalation_service as esc
from app.services import ops_money as money
from app.services import ops_pack_catalog as packs
from app.services.booking_agenda_service import tenant_today, trips_for

log = structlog.get_logger()

ROAD_KMH, ROAD_FACTOR = 40, 1.3  # shortcut: a rough "about 5:40 pm", replace with a routing service when one is added
FRESH_FIX = timedelta(minutes=20)  # an older tracker position is not shown as "here now"


def open_link(db: Session, token: str, device_key: str | None) -> tuple[GuestAddonLink, Stay, Tenant, GuestAppConfig]:
    from app.services import guest_login

    link, stay = guest_addons.by_token(db, token)
    tenant = db.get(Tenant, stay.tenant_id)
    cfg = guest_app_config.get(tenant)
    if tenant is None or not tenant.is_active or not cfg.enabled:
        raise HTTPException(status_code=404, detail="This link is not valid.")
    if stay.check_out < tenant_today(db, stay.tenant_id) - timedelta(days=60):
        raise HTTPException(status_code=410, detail="This trip is over and its page is closed. Please message us.")
    if cfg.code_on_new_phone and not hmac.compare_digest(guest_login.device_key(link), device_key or ""):
        raise HTTPException(status_code=401, detail={"code": "sign_in", "slug": tenant.slug})
    return link, stay, tenant, cfg


# ── Small pieces ────────────────────────────────────────────────────────────


def dates(stay: Stay) -> str:
    return f"{stay.check_in.day} {stay.check_in:%B} to {stay.check_out.day} {stay.check_out:%B}"


def _file(db: Session, stay: Stay) -> OpsFile | None:
    return db.query(OpsFile).filter_by(tenant_id=stay.tenant_id, stay_id=stay.id).first()


def _word(tenant: Tenant) -> dict:
    pack = packs.pack_for_business_type(tenant.business_type)
    p = packs.get(pack) if pack else {"unit_word": "property", "file_word": "stay"}
    unit = "caravan" if p["unit_word"] == "vehicle" else p["unit_word"]
    return {"booking": p["file_word"], "unit": unit, "is_trip": p["file_word"] == "trip"}


def _place(route: str) -> str:
    """ "Bengaluru - Coorg - Bengaluru" or "Bengaluru to Coorg" -> "Coorg": the first stop that is not where they start."""
    parts = [x.strip() for x in re.split(r"→|–|-|\bto\b", route) if x.strip()]
    others = [x for x in parts[1:] if x.lower() != parts[0].lower()] if len(parts) > 1 else []
    return others[0] if others else (parts[0] if parts else route)


def title_for(db: Session, stay: Stay) -> str:
    """Where they are going, else the unit's own name. Never invented."""
    f = _file(db, stay)
    route = (f.details or {}).get("route") if f is not None else None
    route = route or trips_for(db, stay.tenant_id, [stay]).get(stay.id)
    if route:
        return _place(route)[:60]
    return db.query(Property.name).filter_by(id=stay.property_id, tenant_id=stay.tenant_id).scalar() or "Your booking"


def cover(cfg: GuestAppConfig, prop: Property | None) -> str | None:
    if cfg.cover_key:
        return media_storage.get_presigned_media_url(cfg.cover_key)
    for p in prop.photos if prop is not None and isinstance(prop.photos, list) else []:
        url = p.get("url") if isinstance(p, dict) else p
        if isinstance(url, str) and url.startswith("https://"):
            return url
    return None


def logo(tenant: Tenant, cfg: GuestAppConfig) -> str | None:
    if cfg.logo_key:
        return media_storage.get_presigned_media_url(cfg.logo_key)
    url = ((tenant.brand_config or {}).get("branding_theme") or {}).get("logoUrl")
    return url if isinstance(url, str) and url.startswith(("https://", "data:image/")) else None


def look(tenant: Tenant, cfg: GuestAppConfig) -> dict:
    return {
        "name": tenant.brand_name or tenant.name,
        "slug": tenant.slug,
        "logo": logo(tenant, cfg),
        "theme": cfg.theme,
        "font": cfg.font,
        "phone": cfg.phone or None,
        "timezone": str(get_tz(tenant)),
        **_word(tenant),
    }


def phase(db: Session, stay: Stay, f: OpsFile | None) -> str:
    today = tenant_today(db, stay.tenant_id)
    if stay.status == "cancelled":
        return "cancelled"
    if today > stay.check_out or stay.status == "checked_out" or (f is not None and f.returned_at is not None):
        return "after"
    if f is not None and f.dispatched_at is not None:
        return "now"
    return "now" if stay.check_in <= today and stay.status == "checked_in" else "before"


def crew(db: Session, f: OpsFile | None) -> dict | None:
    """The person the guest meets: the driver on a trip, the caretaker at a stay. First name only."""
    if f is None:
        return None
    d = money.details(f)
    sid, role = getattr(d, "driver_staff_id", None), "driver"
    if sid is None:
        sid, role = getattr(d, "caretaker_staff_id", None), "caretaker"
    s = db.query(StaffProfile).filter_by(id=sid, tenant_id=f.tenant_id).first() if sid else None
    return {"name": ops_requests.first(s.name), "role": role} if s else None


def money_line(db: Session, stay: Stay) -> dict:
    fin = bsvc.financials_for(db, stay.tenant_id, [stay])[stay.id]
    return {"total": fin["total"], "paid": fin["paid"], "owed": fin["outstanding"]}


def _requests(db: Session, stay: Stay) -> list[OpsItem]:
    return (
        db.query(OpsItem)
        .filter(
            OpsItem.tenant_id == stay.tenant_id,
            OpsItem.stay_id == stay.id,
            OpsItem.source.in_(("guest_app", "guest_chat")),
        )
        .order_by(OpsItem.created_at.desc())
        .limit(60)
        .all()
    )


# ── Home ────────────────────────────────────────────────────────────────────


def home(db: Session, link: GuestAddonLink, stay: Stay, tenant: Tenant, cfg: GuestAppConfig) -> dict:
    from app.services.guest_names import best_first_name

    prop = db.get(Property, stay.property_id)
    f = _file(db, stay)
    step = phase(db, stay, f)
    fin = money_line(db, stay)
    form = guest_checkin.form_for(db, stay) if cfg.features.checkin and step != "cancelled" else None
    items = _requests(db, stay)
    # Several at once: show the one that needs the guest or is furthest along ("Is it fixed?", then on the way).
    order = ("check", "on_way", "accepted", "received")
    open_ = [i for i in items if i.status in ops_requests.LIVE]
    live = min(
        open_, key=lambda i: order.index(ops_requests.stage(i)) if ops_requests.stage(i) in order else 9, default=None
    )
    today = tenant_today(db, stay.tenant_id)
    out = {
        "business": look(tenant, cfg),
        "features": {
            **cfg.features.model_dump(),
            "extras": cfg.features.extras and step in ("before", "now"),
            "route": cfg.features.route and _word(tenant)["is_trip"] and step in ("before", "now"),
            "requests": cfg.features.requests and step != "cancelled",
            "scan_ids": cfg.scan_ids,
        },
        "phase": step,
        "trip": {
            "id": stay.id,
            "title": title_for(db, stay),
            "first_name": best_first_name(db, stay.tenant_id, stay.guest),
            "unit": prop.name if prop else None,
            "cover": cover(cfg, prop),
            "check_in": stay.check_in.isoformat(),
            "check_out": stay.check_out.isoformat(),
            "check_in_time": stay.check_in_time,
            "check_out_time": stay.check_out_time,
            "nights": (stay.check_out - stay.check_in).days,
            "guests": guest_checkin.party(stay),
            "days_to_go": (stay.check_in - today).days,
            "tonight": today.isoformat(),
        },
        "crew": crew(db, f),
        "money": fin,
        "checkin": guest_checkin.progress(db, link, stay, cfg, fin["owed"], form),
        "invoice": _invoice(db, stay) is not None,
        "live_request": ops_requests.guest_view(db, live, cfg) if live else None,
        "request_types": [{"key": t.key, "label": t.label, "icon": t.icon} for t in cfg.request_types if t.on]
        if step != "cancelled"
        else [],
        "emergency_phone": cfg.emergency_phone or cfg.phone or None,
    }
    if step == "after":
        out["after"] = after(db, link, stay, cfg, f)
    if link.opened_at is None:
        link.opened_at = datetime.now(UTC)
    return out


# ── Check-in ────────────────────────────────────────────────────────────────


def checkin(db: Session, link: GuestAddonLink, stay: Stay, cfg: GuestAppConfig) -> dict:
    form = guest_checkin.form_for(db, stay)
    fin = money_line(db, stay)
    from app.services import ops_guest_form

    dep = db.query(StayDeposit).filter_by(tenant_id=stay.tenant_id, stay_id=stay.id).first()
    signed = link.indemnity if link.signed_at else None
    return {
        **guest_checkin.progress(db, link, stay, cfg, fin["owed"], form),
        "people": guest_checkin.people(form, stay),
        "form": {**ops_guest_form.public_view(db, form), "token": ops_guest_form.token_for(form)} if form else None,
        "money": fin,
        "deposit": float(dep.amount) if dep and dep.status in ("pending", "held") else None,
        "indemnity": {
            "title": (signed or {}).get("title") or cfg.indemnity_title,
            "clauses": (signed or {}).get("clauses") or [c.model_dump() for c in cfg.indemnity],
            "sign_with": cfg.sign_with,
            "sha": guest_app_config.indemnity_sha(cfg),
            "signed_at": link.signed_at.isoformat() if link.signed_at else None,
            "signed_name": (signed or {}).get("name"),
            "signature": (signed or {}).get("signature"),
        }
        if cfg.features.indemnity or signed
        else None,
    }


def pay_balance(db: Session, stay: Stay) -> str:
    """A Razorpay link for what is owed now; the same open link is reused. Commits."""
    from app.services import guest_login
    from app.services.payment_link_service import PaymentLinkError, create_booking_link

    owed = money_line(db, stay)["owed"]
    if stay.status == "cancelled" or owed <= 0:
        raise HTTPException(status_code=409, detail="There is nothing to pay on this booking.")
    now = datetime.now(UTC)
    addon_links = {
        i for (i,) in db.query(GuestAddonOrder.payment_link_id).filter_by(tenant_id=stay.tenant_id, stay_id=stay.id)
    }
    for x in (
        db.query(StayPaymentLink)
        .filter_by(tenant_id=stay.tenant_id, stay_id=stay.id, status="created")
        .order_by(StayPaymentLink.created_at.desc())
    ):
        if x.id not in addon_links and float(x.amount) == owed and x.expires_at and esc._aware(x.expires_at) > now:
            return x.short_url
    try:
        back = f"{guest_login.link_for(db, stay)}/checkin?paid=1"
        link = create_booking_link(db, stay.tenant_id, stay, owed, reason="guest_app", callback_url=back)
    except PaymentLinkError as exc:
        db.rollback()
        log.warning("guest_app_balance_link_failed", tenant_id=stay.tenant_id, stay_id=stay.id, error=str(exc))
        raise HTTPException(status_code=409, detail="Online payment isn't working right now. Please call us.") from None
    db.commit()
    return link.short_url


# ── Extras ──────────────────────────────────────────────────────────────────


def order_view(db: Session, order: GuestAddonOrder) -> dict:
    """One extra the guest bought: the timeline Paid -> preparing -> on its way -> ready, and who is on it."""
    out = guest_addons._order_out(db, order)
    item = (
        db.query(OpsItem).filter_by(tenant_id=order.tenant_id, source_ref=f"gao-paid:{order.id}").first()
        if order.status == "paid"
        else None
    )
    who = ops_requests.holder(db, item) if item else None
    seen = order.progress or ("preparing" if item is not None and item.status == "acknowledged" else None)
    if item is not None and item.status == "resolved" and order.progress != "delivered":
        seen = "delivered"
    out["items"] = [
        {
            **{k: x.get(k) for k in ("name", "quantity", "line_total", "wanted_on", "ready_time", "category")},
            "photo": media_storage.get_presigned_media_url(x["photo_key"]) if x.get("photo_key") else None,
        }
        for x in order.items
    ]
    out |= {
        "progress": seen,
        "helper": who["first"] if who else None,
        "accepted_at": ops_requests._iso(item.acknowledged_at) if item else None,
        "delivered_at": ops_requests._iso(item.resolved_at) if item and seen == "delivered" else None,
    }
    return out


def extras(db: Session, stay: Stay) -> dict:
    return {
        "offers": guest_addons.offers(db, stay),
        "orders": [order_view(db, o) for o in reversed(guest_addons._orders(db, stay))],
    }


# ── The road ────────────────────────────────────────────────────────────────


def route(db: Session, stay: Stay, tenant: Tenant, cfg: GuestAppConfig) -> dict:
    """The planned stops, where the vehicle is (only while they are travelling and only a fresh fix) and a rough arrival."""
    from app.services.gps_geo import haversine_km

    f = _file(db, stay)
    step = phase(db, stay, f)
    plan = (f.gps_route or {}) if f is not None else {}
    points = [p for p in plan.get("points") or [] if p.get("lat") is not None]
    names = (f.details or {}).get("stops") or [] if f is not None else []
    stops = [
        {"name": p.get("name"), "lat": p["lat"], "lng": p["lng"], "time": p.get("time")}
        for p in points
        if p.get("stop")
    ] or [{"name": n, "lat": None, "lng": None, "time": None} for n in names]
    out = {
        "phase": step,
        "title": title_for(db, stay),
        "crew": crew(db, f),
        "line": [[p["lat"], p["lng"]] for p in points],
        "stops": stops,
        "position": None,
        "arrival": None,
        "next_stop": None,
    }
    if step != "now" or f is None:
        return out
    dev = (
        db.query(GpsDevice)
        .filter_by(tenant_id=stay.tenant_id, property_id=stay.property_id, active=True)
        .order_by(GpsDevice.last_seen_at.desc())
        .first()
    )
    seen = esc._aware(dev.last_seen_at) if dev is not None else None
    if seen is None or dev.last_lat is None or datetime.now(UTC) - seen > FRESH_FIX:
        return out
    out["position"] = {"lat": dev.last_lat, "lng": dev.last_lng, "at": seen.isoformat()}
    mapped = [s for s in stops if s["lat"] is not None]
    if len(points) >= 2 and mapped:
        here = (dev.last_lat, dev.last_lng)
        near = min(range(len(points)), key=lambda i: haversine_km(here, (points[i]["lat"], points[i]["lng"])))
        ahead = [i for i, p in enumerate(points) if p.get("stop") and i >= near]
        for s in stops:
            s["passed"] = s["lat"] is not None and not any(
                points[i]["lat"] == s["lat"] and points[i]["lng"] == s["lng"] for i in ahead
            )
        if ahead:
            path, prev, last = 0.0, here, ahead[-1]
            for i in range(near, last + 1):
                at = (points[i]["lat"], points[i]["lng"])
                path, prev = path + haversine_km(prev, at), at
            out["next_stop"] = points[ahead[0]].get("name")
            eta = datetime.now(UTC) + timedelta(hours=path * ROAD_FACTOR / ROAD_KMH)
            out["arrival"] = {"name": points[last].get("name"), "at": eta.isoformat(), "km": round(path * ROAD_FACTOR)}
    return out


# ── The guide ───────────────────────────────────────────────────────────────


def guide(db: Session, stay: Stay, cfg: GuestAppConfig) -> dict:
    prop = db.get(Property, stay.property_id)
    g = guest_app_config.guide_for(cfg, stay.property_id)
    faqs = [
        {"icon": "book", "title": str(q.get("question"))[:80], "hint": "", "body": str(q.get("answer"))}
        for q in (prop.faqs if prop is not None and isinstance(prop.faqs, list) else [])
        if isinstance(q, dict) and q.get("question") and q.get("answer")
    ]
    return {
        "unit": prop.name if prop else None,
        "cover": cover(cfg.model_copy(update={"cover_key": None}), prop) or cover(cfg, prop),
        "wifi": {"name": g.wifi_name, "password": g.wifi_password} if g.wifi_name else None,
        "card": g.card.model_dump() if g.card else None,
        "pages": [p.model_dump() for p in g.pages] or faqs,
    }


# ── After ───────────────────────────────────────────────────────────────────


def _invoice(db: Session, stay: Stay) -> Invoice | None:
    return (
        db.query(Invoice)
        .filter(
            Invoice.tenant_id == stay.tenant_id,
            Invoice.stay_id == stay.id,
            Invoice.kind == "invoice",
            Invoice.status == "issued",
            Invoice.pdf_media_key.isnot(None),
        )
        .order_by(Invoice.issued_at.desc())
        .first()
    )


def invoice_url(db: Session, stay: Stay) -> str:
    inv = _invoice(db, stay)
    if inv is None:
        raise HTTPException(status_code=404, detail="Your invoice is not ready yet.")
    return media_storage.get_presigned_download_url(inv.pdf_media_key, f"Invoice {inv.number.replace('/', '-')}.pdf")


def after(db: Session, link: GuestAddonLink, stay: Stay, cfg: GuestAppConfig, f: OpsFile | None) -> dict:
    from app.services import ops_review_request

    dep = db.query(StayDeposit).filter_by(tenant_id=stay.tenant_id, stay_id=stay.id).first()
    deposit = None
    if dep is not None and dep.status != "pending":
        kept = float(dep.deducted or 0) if dep.status != "forfeited" else float(dep.amount)
        deposit = {
            "amount": float(dep.amount),
            "status": dep.status,
            "kept": kept,
            "reason": ((f.details or {}).get("deposit_reason") if f is not None else None) if kept else None,
            "returned_on": dep.resolved_on.isoformat() if dep.resolved_on else None,
        }
    return {
        "deposit": deposit,
        "rating": link.rating,
        "review_url": ops_review_request.review_link(db, stay.tenant_id),
        "offer": cfg.next_offer or None,
    }


def rate(db: Session, link: GuestAddonLink, stay: Stay, body: RatingIn) -> list[str]:
    """The guest's stars. 1-3 also alerts the team. Everyone is shown the same Google link (no review gating)."""
    first_time = link.rating is None
    link.rating = {"stars": body.stars, "words": body.words.strip()}
    link.rated_at = datetime.now(UTC)
    guest = stay.guest
    if guest is not None:
        guest.preferences = {**(guest.preferences or {}), "stay_rating": body.stars}
    db.flush()
    if not first_time or body.stars > 3:
        return []
    from sqlalchemy.exc import IntegrityError

    try:
        with db.begin_nested():
            item, sends = esc.create_item(
                db,
                stay.tenant_id,
                title=f"{ops_requests.unit_name(db, stay.tenant_id, stay.property_id)}: Complaint or praise",
                summary=f"Rated it {body.stars} out of 5. {body.words.strip()}"[:500],
                severity="high",
                duty="ops_manager",
                category="complaint",
                property_id=stay.property_id,
                stay_id=stay.id,
                guest_id=stay.guest_id,
                source="guest_app",
                source_ref=f"gapp-rating:{stay.id}",
                request_type="complaint",
            )
            ops_requests.add_message(db, item, "guest", guest.name if guest else "Guest", item.summary)
            return sends
    except IntegrityError:
        return []


def all_requests(db: Session, stay: Stay, cfg: GuestAppConfig) -> dict:
    """ "Your requests": what is going on now, the extras, and what is done."""
    items = [ops_requests.guest_view(db, i, cfg) for i in _requests(db, stay)]
    orders = [order_view(db, o) for o in reversed(guest_addons._orders(db, stay)) if o.status != "cancelled"]
    return {
        "now": [i for i in items if i["stage"] != "done"],
        "extras": orders,
        "done": [i for i in items if i["stage"] == "done"],
    }


def request_of(db: Session, stay: Stay, item_id: str) -> OpsItem:
    """Only a request of THIS stay: a link never opens another guest's."""
    item = db.query(OpsItem).filter_by(id=item_id, tenant_id=stay.tenant_id, stay_id=stay.id).first()
    if item is None or item.source not in ("guest_app", "guest_chat"):
        raise HTTPException(status_code=404, detail="We could not find this request.")
    return item


def request_detail(db: Session, stay: Stay, item: OpsItem, cfg: GuestAppConfig) -> dict:
    out = ops_requests.guest_view(db, item, cfg, detail=True)
    if item.request_type == EMERGENCY:
        out["emergency_phone"] = cfg.emergency_phone or cfg.phone or None
    return out
