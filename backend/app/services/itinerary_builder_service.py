"""Core multi-tenant service for the Self-Service Itinerary & Structured Quotation Builder.

Neutral defaults only — client-specific themes, caravans, rates, and circuits live exclusively in
each tenant's `itinerary_tenant_configs` and `itinerary_templates` rows.
"""

from __future__ import annotations

import secrets
import uuid
from copy import deepcopy
from datetime import UTC, date, datetime, timedelta
from typing import Any

import structlog
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import append_audit
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.models.itinerary_builder import (
    ItineraryQuote,
    ItineraryTemplate,
    ItineraryTenantConfig,
)
from app.models.tenant import Tenant
from app.schemas.itinerary_builder import (
    DayPlan,
    ItineraryConfigPayload,
    PromptEditPatch,
    TemplatePayload,
)
from app.services import itinerary_pricing as pricing_svc
from app.services import route_distance_service as route_svc

log = structlog.get_logger()


def _now() -> datetime:
    return datetime.now(UTC)


def default_config_dict(tenant: Tenant | None = None) -> dict[str, Any]:
    """Neutral multi-tenant defaults (never client-specific copy)."""
    bc = (tenant.brand_config or {}) if tenant else {}
    brand_name = (tenant.brand_name or tenant.name) if tenant else "Your Retreat"
    return ItineraryConfigPayload(
        origin_name="Bengaluru",
        origin_lat=12.9716,
        origin_lng=77.5946,
        theme={
            "brand_name": brand_name,
            "tagline": "Private Journeys & Custom Quotations",
            "logo_url": str(bc.get("logo_url") or ""),
            "primary_color": str(bc.get("primary_color") or "#1A1A1A"),
            "accent_color": str(bc.get("accent") or "#8A6D3B"),
            "background_color": "#FAF9F6",
            "surface_color": "#FFFFFF",
            "text_color": "#1A1A1A",
            "muted_text_color": "#66625A",
            "border_color": "#E5DFD3",
            "heading_font": "Cormorant Garamond",
            "body_font": "Inter",
        },
        pricing_rules={
            "currency": "INR",
            "base_daily_rate": 25000,
            "included_km_per_day": 250,
            "extra_km_rate": 100,
            "base_guests": 4,
            "extra_guest_rate_per_day": 2500,
            "second_driver_rate_per_day": 5000,
            "gst_percent": 18.0,
            "advance_percent": 50.0,
            "km_mode": "pooled",
            "default_validity_days": 7,
            "kits": [],
        },
        inclusions={
            "vehicle": ["Private chauffeur-driven vehicle as selected"],
            "crew_and_fuel": ["Licensed driver and fuel up to the included daily distance"],
            "refreshments": ["Chilled drinking water and welcome refreshments"],
            "exclusions": ["Tolls, state permits, meals, and third-party activities at actuals"],
        },
        terms={
            "booking_confirmation": [
                "Advance payment confirms the selected dates.",
                "Balance is payable prior to departure.",
            ],
            "cancellation_policy": [
                "Please refer to your reservation confirmation for applicable cancellation terms.",
            ],
            "stay_policies": {
                "jlr": "Third-party wildlife lodge tariffs, safaris, and meals are billed directly at actuals.",
                "partner_estate": "Overnight stays are coordinated at partner properties with dedicated parking.",
                "guest_arranged": "Guest confirms safe parking clearance and access permissions at private venues.",
                "custom": "Overnight stops will be finalized with the operations team prior to departure.",
            },
            "interstate_note": "Inter-state border permits, entry taxes, and tolls are payable at actuals.",
            "jlr_note": "Wildlife sanctuary / lodge charges and safaris are billed separately at actuals.",
            "negotiable_note": "Indicative quotation — final itinerary and terms are flexible upon confirmation.",
            "general_disclaimer": "Distances are estimated round-trip from origin; extra distance is billed per odometer reading.",
        },
        caravans=[],
        contact_footer={
            "company_legal_name": brand_name,
            "phone": "",
            "whatsapp": "",
            "email": "",
            "website": "",
            "address": "",
            "cta_label": "Reserve Your Journey",
            "cta_subtext": "Confirm your dates or speak with our reservations desk.",
        },
    ).model_dump()


def serialize_config(cfg: ItineraryTenantConfig | None, tenant: Tenant | None = None) -> dict[str, Any]:
    if cfg is None:
        return default_config_dict(tenant)
    return {
        "origin_name": cfg.origin_name,
        "origin_lat": float(cfg.origin_lat),
        "origin_lng": float(cfg.origin_lng),
        "theme": cfg.theme_json or {},
        "pricing_rules": cfg.pricing_rules_json or {},
        "inclusions": cfg.inclusions_json or {},
        "terms": cfg.terms_json or {},
        "caravans": cfg.caravans_json or [],
        "contact_footer": cfg.contact_footer_json or {},
    }


def serialize_template(tpl: ItineraryTemplate) -> dict[str, Any]:
    return {
        "id": tpl.id,
        "slug": tpl.slug,
        "name": tpl.name,
        "subtitle": tpl.subtitle or "",
        "category": tpl.category,
        "stops": tpl.stops_json or [],
        "default_days": tpl.default_days,
        "days": tpl.days_json or [],
        "stay_type": tpl.stay_type,
        "default_parking_per_night": tpl.default_parking_per_night,
        "interstate": bool(tpl.interstate),
        "default_permits_note": tpl.default_permits_note or "",
        "hero_image_url": tpl.hero_image_url or "",
        "is_active": bool(tpl.is_active),
        "sort_order": tpl.sort_order,
    }


def serialize_quote(q: ItineraryQuote) -> dict[str, Any]:
    return {
        "id": q.id,
        "tenant_id": q.tenant_id,
        "inquiry_id": q.inquiry_id,
        "booking_id": q.booking_id,
        "template_id": q.template_id,
        "quote_ref": q.quote_ref,
        "share_token": q.share_token,
        "valid_until": q.valid_until,
        "guest_name": q.guest_name,
        "guest_phone": q.guest_phone,
        "guest_email": q.guest_email,
        "title": q.title,
        "subtitle": q.subtitle,
        "route_label": q.route_label,
        "departure_date": q.departure_date,
        "duration_days": q.duration_days,
        "guest_count": q.guest_count,
        "caravan_key": q.caravan_key,
        "caravan_name": q.caravan_name,
        "stops": q.stops_json or [],
        "route_geometry": q.route_geometry_json,
        "config_snapshot": q.config_snapshot_json or {},
        "days": q.days_json or [],
        "selected_kits": q.selected_kits or [],
        "pricing_overrides": q.pricing_overrides_json or {},
        "computed_quote": q.computed_quote_json or {},
        "custom_notes": q.custom_notes_json or {},
        "edit_history": q.edit_history_json or [],
        "status": q.status,
        "origin": q.origin,
        "created_at": q.created_at.isoformat() if q.created_at else None,
        "updated_at": q.updated_at.isoformat() if q.updated_at else None,
    }


def get_config_row(db: Session, tenant_id: str) -> ItineraryTenantConfig | None:
    return db.query(ItineraryTenantConfig).filter_by(tenant_id=tenant_id).first()


def get_full_config(db: Session, tenant: Tenant, *, active_templates_only: bool = False) -> dict[str, Any]:
    cfg = get_config_row(db, tenant.id)
    q = db.query(ItineraryTemplate).filter_by(tenant_id=tenant.id)
    if active_templates_only:
        q = q.filter(ItineraryTemplate.is_active.is_(True))
    templates = q.order_by(ItineraryTemplate.sort_order.asc(), ItineraryTemplate.name.asc()).all()
    data = serialize_config(cfg, tenant)
    data["tenant_slug"] = tenant.slug
    data["templates"] = [serialize_template(t) for t in templates]
    return data


def upsert_config(db: Session, tenant: Tenant, payload: ItineraryConfigPayload, actor_id: str | None) -> dict[str, Any]:
    cfg = get_config_row(db, tenant.id)
    if cfg is None:
        cfg = ItineraryTenantConfig(id=str(uuid.uuid4()), tenant_id=tenant.id)
        db.add(cfg)
    cfg.origin_name = payload.origin_name
    cfg.origin_lat = str(payload.origin_lat)
    cfg.origin_lng = str(payload.origin_lng)
    cfg.theme_json = payload.theme.model_dump()
    cfg.pricing_rules_json = payload.pricing_rules.model_dump()
    cfg.inclusions_json = payload.inclusions.model_dump()
    cfg.terms_json = payload.terms.model_dump()
    cfg.caravans_json = [c.model_dump() for c in payload.caravans]
    cfg.contact_footer_json = payload.contact_footer.model_dump()
    db.flush()
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_id,
        action="itinerary.config_updated",
        target_type="itinerary_tenant_config",
        target_id=cfg.id,
        payload={"origin_name": cfg.origin_name, "caravans": len(cfg.caravans_json or [])},
    )
    return get_full_config(db, tenant)


def upsert_template(
    db: Session,
    tenant_id: str,
    payload: TemplatePayload,
    *,
    template_id: str | None = None,
    actor_id: str | None = None,
) -> ItineraryTemplate:
    tpl = None
    if template_id:
        tpl = db.query(ItineraryTemplate).filter_by(id=template_id, tenant_id=tenant_id).first()
    if tpl is None:
        tpl = db.query(ItineraryTemplate).filter_by(tenant_id=tenant_id, slug=payload.slug).first()
    if tpl is None:
        tpl = ItineraryTemplate(id=str(uuid.uuid4()), tenant_id=tenant_id, slug=payload.slug)
        db.add(tpl)
    tpl.slug = payload.slug
    tpl.name = payload.name
    tpl.subtitle = payload.subtitle
    tpl.category = payload.category
    tpl.stops_json = [s.model_dump() for s in payload.stops]
    tpl.default_days = payload.default_days
    tpl.days_json = [d.model_dump() for d in payload.days]
    tpl.stay_type = payload.stay_type
    tpl.default_parking_per_night = payload.default_parking_per_night
    tpl.interstate = payload.interstate
    tpl.default_permits_note = payload.default_permits_note
    tpl.hero_image_url = payload.hero_image_url
    tpl.is_active = payload.is_active
    tpl.sort_order = payload.sort_order
    db.flush()
    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=actor_id,
        action="itinerary.template_saved",
        target_type="itinerary_template",
        target_id=tpl.id,
        payload={"slug": tpl.slug, "name": tpl.name},
    )
    return tpl


def _generate_quote_ref(db: Session, tenant: Tenant) -> str:
    prefix = "".join(ch for ch in (tenant.slug or "QT").upper() if ch.isalnum())[:4] or "QT"
    year_short = date.today().strftime("%y%m")
    count = db.query(ItineraryQuote).filter_by(tenant_id=tenant.id).count() + 1
    suffix = secrets.token_hex(2).upper()
    return f"{prefix}-{year_short}-{count:03d}-{suffix}"


def _resolve_caravan_name(caravans: list[dict[str, Any]], key: str | None) -> tuple[str | None, str | None]:
    if not caravans:
        return key, None
    if key:
        for c in caravans:
            if c.get("key") == key:
                return key, str(c.get("name") or key)
    first = caravans[0]
    return str(first.get("key") or ""), str(first.get("name") or "")


def _split_route_into_days(
    *,
    origin_name: str,
    stops: list[dict[str, Any]],
    total_km: int,
    duration_days: int,
    legs: list[dict[str, Any]],
    default_parking: int = 0,
) -> list[dict[str, Any]]:
    dur = max(1, int(duration_days))
    stop_names = [str(s.get("name") or "").strip() for s in stops if str(s.get("name") or "").strip()]
    if dur == 1:
        dest = " → ".join(stop_names) if stop_names else "Scenic Circuit"
        return [
            {
                "day_number": 1,
                "title": f"{origin_name} – {dest} Day Retreat",
                "route": f"{origin_name} → {dest} → {origin_name}" if stop_names else f"{origin_name} Local",
                "description": f"Full-day private journey departing {origin_name}, exploring {dest or 'curated scenic stops'}, and returning comfortably by evening.",
                "highlights": ["Private lounge & onboard amenities", "Flexible scenic halts"],
                "stay_location": f"Return Drop, {origin_name}",
                "km": float(total_km),
                "drive_hours": round(total_km / 52.0, 1) if total_km else 2.0,
                "rate_override": None,
                "parking_cost": 0,
                "meals_note": "Onboard welcome refreshments",
            }
        ]

    days: list[dict[str, Any]] = []
    # Distribute total_km cleanly so sum(day.km) == total_km
    base_km = int(total_km // dur) if total_km > 0 else 0
    rem = int(total_km - base_km * dur) if total_km > 0 else 0
    if len(legs) == dur:
        km_alloc = [float(leg.get("km", 0)) for leg in legs]
    else:
        km_alloc = [float(base_km + (1 if i < rem else 0)) for i in range(dur)]

    for dn in range(1, dur + 1):
        idx = dn - 1
        if dn == 1:
            dest = stop_names[0] if stop_names else "Destination"
            title = f"{origin_name} to {dest}"
            route = f"{origin_name} → {dest}"
            desc = f"Morning departure from {origin_name} toward {dest}. Unwind onboard and settle into your overnight caravan park-up."
            stay_loc = dest
            parking = default_parking
        elif dn == dur:
            prev = stop_names[-1] if stop_names else "Destination"
            title = f"{prev} to {origin_name}"
            route = f"{prev} → {origin_name}"
            desc = f"Relaxed morning coffee at {prev} followed by a smooth return drive to {origin_name}."
            stay_loc = f"Return Drop, {origin_name}"
            parking = 0
        else:
            pick = stop_names[min(idx, len(stop_names) - 1)] if stop_names else "Scenic Stop"
            title = f"Explore {pick}"
            route = f"{pick} Local & Scenic Circuit"
            desc = (
                f"Unhurried day experiencing {pick}, local attractions, and relaxed evening lounge time by the caravan."
            )
            stay_loc = pick
            parking = default_parking
        km_val = round(km_alloc[idx], 1)
        days.append(
            {
                "day_number": dn,
                "title": title,
                "route": route,
                "description": desc,
                "highlights": [],
                "stay_location": stay_loc,
                "km": km_val,
                "drive_hours": round(km_val / 52.0, 1) if km_val else 1.5,
                "rate_override": None,
                "parking_cost": parking,
                "meals_note": "",
            }
        )
    return days


def build_initial_draft(
    db: Session,
    tenant: Tenant,
    *,
    template_slug: str | None = None,
    title: str | None = None,
    stops: list[dict[str, Any]] | None = None,
    departure_date: str | None = None,
    duration_days: int | None = None,
    guest_count: int = 4,
    caravan_key: str | None = None,
    selected_kits: list[str] | None = None,
    km_mode: str | None = None,
    include_second_driver: bool = False,
    include_parking_estimate: bool = False,
    custom_total_km: float | None = None,
    allow_network: bool = True,
) -> dict[str, Any]:
    """Generate a complete, editable itinerary draft with deterministic pricing."""
    cfg_row = get_config_row(db, tenant.id)
    cfg = serialize_config(cfg_row, tenant)
    tpl = None
    if template_slug:
        tpl = db.query(ItineraryTemplate).filter_by(tenant_id=tenant.id, slug=template_slug, is_active=True).first()

    origin_name = cfg["origin_name"]
    origin_lat = float(cfg["origin_lat"])
    origin_lng = float(cfg["origin_lng"])

    raw_stops = stops if stops else (deepcopy(tpl.stops_json or []) if tpl else [])
    route_info = (
        route_svc.compute_route_distance(
            origin_name=origin_name,
            origin_lat=origin_lat,
            origin_lng=origin_lng,
            stops=raw_stops,
            round_trip=True,
            allow_network=allow_network,
        )
        if raw_stops
        else {
            "source": "empty",
            "total_km": int(round(custom_total_km or 0)),
            "legs": [],
            "resolved_stops": [],
            "geometry": None,
        }
    )

    dur = int(duration_days or (tpl.default_days if tpl else 2))
    dur = max(1, min(30, dur))
    total_km = int(round(custom_total_km)) if custom_total_km is not None else int(route_info.get("total_km") or 0)

    if tpl and tpl.days_json and len(tpl.days_json) == dur and custom_total_km is None and not stops:
        days = deepcopy(tpl.days_json)
    else:
        days = _split_route_into_days(
            origin_name=origin_name,
            stops=raw_stops,
            total_km=total_km,
            duration_days=dur,
            legs=route_info.get("legs") or [],
            default_parking=(tpl.default_parking_per_night if tpl else 0),
        )

    c_key, c_name = _resolve_caravan_name(cfg.get("caravans") or [], caravan_key)
    stop_names = [str(s.get("name") or "").strip() for s in raw_stops if str(s.get("name") or "").strip()]
    route_label = (
        f"{origin_name} → {' → '.join(stop_names)} → {origin_name}" if stop_names else f"{origin_name} Custom Retreat"
    )
    stay_type = tpl.stay_type if tpl else "partner_estate"
    stay_policies = (cfg.get("terms") or {}).get("stay_policies") or {}
    custom_notes = {
        "stay_type": stay_type,
        "stay_parking_note": str(stay_policies.get(stay_type) or ""),
        "interstate_permit": bool(tpl.interstate) if tpl else False,
        "interstate_note": (
            tpl.default_permits_note
            if tpl and tpl.default_permits_note
            else (cfg.get("terms") or {}).get("interstate_note") or ""
        ),
        "jlr_applicable": stay_type == "jlr",
        "jlr_note": str((cfg.get("terms") or {}).get("jlr_note") or ""),
        "show_negotiable": False,
        "negotiable_note": str((cfg.get("terms") or {}).get("negotiable_note") or ""),
        "prepared_by": "",
        "footer_note": "",
    }
    pricing_overrides = {
        "km_mode": km_mode or (cfg.get("pricing_rules") or {}).get("km_mode") or "pooled",
        "include_second_driver": bool(include_second_driver),
        "include_parking_estimate": bool(include_parking_estimate),
        "day_rates": {},
    }
    computed = pricing_svc.compute_quote(
        pricing_rules=cfg.get("pricing_rules") or {},
        duration_days=dur,
        guest_count=guest_count,
        days=days,
        selected_kits=selected_kits or [],
        pricing_overrides=pricing_overrides,
        custom_notes=custom_notes,
        terms=cfg.get("terms") or {},
    )
    validity_days = int((cfg.get("pricing_rules") or {}).get("default_validity_days") or 7)
    valid_until = (date.today() + timedelta(days=validity_days)).isoformat()

    return {
        "quote_ref": _generate_quote_ref(db, tenant),
        "template_id": tpl.id if tpl else None,
        "template_slug": tpl.slug if tpl else None,
        "title": title or (tpl.name if tpl else f"{stop_names[0] if stop_names else 'Custom'} Caravan Journey"),
        "subtitle": (tpl.subtitle if tpl else "Tailored private itinerary & transparent quotation"),
        "route_label": route_label,
        "departure_date": departure_date or "",
        "valid_until": valid_until,
        "duration_days": dur,
        "guest_count": guest_count,
        "caravan_key": c_key,
        "caravan_name": c_name,
        "stops": route_info.get("resolved_stops") or raw_stops,
        "route_geometry": route_info.get("geometry"),
        "route_source": route_info.get("source"),
        "days": days,
        "selected_kits": list(selected_kits or []),
        "pricing_overrides": pricing_overrides,
        "custom_notes": custom_notes,
        "computed_quote": computed,
        "config_snapshot": cfg,
    }


def apply_patch_and_recompute(
    itinerary: dict[str, Any],
    patch: PromptEditPatch,
    config_snapshot: dict[str, Any],
) -> dict[str, Any]:
    """Apply a validated PromptEditPatch to an itinerary dict and deterministically recompute pricing."""
    updated = deepcopy(itinerary)
    pricing_rules = (config_snapshot or {}).get("pricing_rules") or {}
    terms = (config_snapshot or {}).get("terms") or {}
    caravans = (config_snapshot or {}).get("caravans") or []
    valid_kit_keys = {str(k.get("key")) for k in (pricing_rules.get("kits") or []) if isinstance(k, dict)}

    if patch.title:
        updated["title"] = patch.title
    if patch.subtitle:
        updated["subtitle"] = patch.subtitle
    if patch.route_label:
        updated["route_label"] = patch.route_label
    if patch.guest_count is not None:
        updated["guest_count"] = patch.guest_count
    if patch.caravan_key:
        ck, cn = _resolve_caravan_name(caravans, patch.caravan_key)
        updated["caravan_key"] = ck
        if cn:
            updated["caravan_name"] = cn

    days: list[dict[str, Any]] = deepcopy(updated.get("days") or [])
    by_num = {int(d.get("day_number") or 0): d for d in days if int(d.get("day_number") or 0) >= 1}

    for rem_num in patch.remove_day_numbers or []:
        by_num.pop(int(rem_num), None)

    for dup in patch.day_updates or []:
        target = by_num.get(dup.day_number)
        if target is None:
            target = DayPlan(day_number=dup.day_number, title=dup.title or f"Day {dup.day_number}").model_dump()
            by_num[dup.day_number] = target
        for field_name in (
            "title",
            "route",
            "description",
            "highlights",
            "stay_location",
            "km",
            "drive_hours",
            "rate_override",
            "parking_cost",
            "meals_note",
        ):
            val = getattr(dup, field_name)
            if val is not None:
                target[field_name] = val

    for new_day in patch.add_days or []:
        by_num[new_day.day_number] = new_day.model_dump()

    new_days = [by_num[k] for k in sorted(by_num.keys())]
    # Re-number cleanly 1..N only if a day was removed
    if patch.remove_day_numbers:
        for i, d in enumerate(new_days, start=1):
            d["day_number"] = i
    updated["days"] = new_days

    if patch.duration_days is not None:
        updated["duration_days"] = max(1, int(patch.duration_days))
    elif new_days:
        updated["duration_days"] = len(new_days)

    kits: list[str] = list(updated.get("selected_kits") or [])
    for k in patch.add_kits or []:
        ks = str(k).strip().lower()
        if ks in valid_kit_keys and ks not in kits:
            kits.append(ks)
    for k in patch.remove_kits or []:
        ks = str(k).strip().lower()
        kits = [x for x in kits if x != ks]
    updated["selected_kits"] = kits

    ov = deepcopy(updated.get("pricing_overrides") or {})
    if patch.km_mode is not None:
        ov["km_mode"] = patch.km_mode
    if patch.include_second_driver is not None:
        ov["include_second_driver"] = patch.include_second_driver
    if patch.include_parking_estimate is not None:
        ov["include_parking_estimate"] = patch.include_parking_estimate
    updated["pricing_overrides"] = ov

    cn_dict = deepcopy(updated.get("custom_notes") or {})
    if patch.stay_type is not None:
        cn_dict["stay_type"] = patch.stay_type
        stay_policies = (terms or {}).get("stay_policies") or {}
        if not patch.stay_parking_note and patch.stay_type in stay_policies:
            cn_dict["stay_parking_note"] = stay_policies[patch.stay_type]
    if patch.stay_parking_note is not None:
        cn_dict["stay_parking_note"] = patch.stay_parking_note
    if patch.interstate_permit is not None:
        cn_dict["interstate_permit"] = patch.interstate_permit
    if patch.jlr_applicable is not None:
        cn_dict["jlr_applicable"] = patch.jlr_applicable
    if patch.show_negotiable is not None:
        cn_dict["show_negotiable"] = patch.show_negotiable
    if patch.negotiable_note is not None:
        cn_dict["negotiable_note"] = patch.negotiable_note
    updated["custom_notes"] = cn_dict

    updated["computed_quote"] = pricing_svc.compute_quote(
        pricing_rules=pricing_rules,
        duration_days=int(updated.get("duration_days") or len(new_days) or 1),
        guest_count=int(updated.get("guest_count") or 4),
        days=new_days,
        selected_kits=kits,
        pricing_overrides=ov,
        custom_notes=cn_dict,
        terms=terms,
    )
    return updated


def create_quote(
    db: Session,
    tenant: Tenant,
    data: dict[str, Any],
    *,
    actor_id: str | None = None,
    origin: str = "staff_desk",
) -> ItineraryQuote:
    cfg = data.get("config_snapshot") or serialize_config(get_config_row(db, tenant.id), tenant)
    caravans = cfg.get("caravans") or []
    ck, cn = _resolve_caravan_name(caravans, data.get("caravan_key"))
    days = data.get("days") or []
    dur = max(1, int(data.get("duration_days") or len(days) or 1))
    guest_count = max(1, int(data.get("guest_count") or 4))
    selected_kits = list(data.get("selected_kits") or [])
    pricing_overrides = data.get("pricing_overrides") or {}
    custom_notes = data.get("custom_notes") or {}

    computed = pricing_svc.compute_quote(
        pricing_rules=cfg.get("pricing_rules") or {},
        duration_days=dur,
        guest_count=guest_count,
        days=days,
        selected_kits=selected_kits,
        pricing_overrides=pricing_overrides,
        custom_notes=custom_notes,
        terms=cfg.get("terms") or {},
    )

    validity_days = int((cfg.get("pricing_rules") or {}).get("default_validity_days") or 7)
    valid_until = data.get("valid_until") or (date.today() + timedelta(days=validity_days)).isoformat()
    quote = ItineraryQuote(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        inquiry_id=data.get("inquiry_id"),
        booking_id=data.get("booking_id"),
        template_id=data.get("template_id"),
        created_by=actor_id,
        quote_ref=data.get("quote_ref") or _generate_quote_ref(db, tenant),
        share_token=secrets.token_urlsafe(18),
        valid_until=valid_until,
        guest_name=data.get("guest_name"),
        guest_phone=data.get("guest_phone"),
        guest_email=data.get("guest_email"),
        title=data.get("title") or "Custom Itinerary",
        subtitle=data.get("subtitle") or "",
        route_label=data.get("route_label") or "",
        departure_date=data.get("departure_date"),
        duration_days=dur,
        guest_count=guest_count,
        caravan_key=ck,
        caravan_name=data.get("caravan_name") or cn or "",
        stops_json=data.get("stops") or [],
        route_geometry_json=data.get("route_geometry"),
        config_snapshot_json=cfg,
        days_json=days,
        selected_kits=selected_kits,
        pricing_overrides_json=pricing_overrides,
        computed_quote_json=computed,
        custom_notes_json=custom_notes,
        edit_history_json=[
            {
                "at": _now().isoformat(),
                "actor": actor_id or origin,
                "summary": "Initial quotation created",
            }
        ],
        status=data.get("status") or "draft",
        origin=origin,
    )
    db.add(quote)
    db.flush()
    append_audit(
        db,
        tenant_id=tenant.id,
        actor_user_id=actor_id,
        action="itinerary.quote_created",
        target_type="itinerary_quote",
        target_id=quote.id,
        payload={"quote_ref": quote.quote_ref, "origin": origin, "total": computed["total_incl_gst"]},
    )
    return quote


def update_quote(
    db: Session,
    quote: ItineraryQuote,
    changes: dict[str, Any],
    *,
    actor_id: str | None = None,
    edit_note: str | None = None,
) -> ItineraryQuote:
    simple_fields = (
        "inquiry_id",
        "booking_id",
        "quote_ref",
        "valid_until",
        "guest_name",
        "guest_phone",
        "guest_email",
        "title",
        "subtitle",
        "route_label",
        "departure_date",
        "duration_days",
        "guest_count",
        "caravan_key",
        "caravan_name",
        "status",
    )
    for f in simple_fields:
        if f in changes and changes[f] is not None:
            setattr(quote, f, changes[f])

    if "stops" in changes and changes["stops"] is not None:
        quote.stops_json = changes["stops"]
        flag_modified(quote, "stops_json")
    if "route_geometry" in changes and changes["route_geometry"] is not None:
        quote.route_geometry_json = changes["route_geometry"]
        flag_modified(quote, "route_geometry_json")
    if "days" in changes and changes["days"] is not None:
        quote.days_json = changes["days"]
        flag_modified(quote, "days_json")
    if "selected_kits" in changes and changes["selected_kits"] is not None:
        quote.selected_kits = changes["selected_kits"]
        flag_modified(quote, "selected_kits")
    if "pricing_overrides" in changes and changes["pricing_overrides"] is not None:
        quote.pricing_overrides_json = changes["pricing_overrides"]
        flag_modified(quote, "pricing_overrides_json")
    if "custom_notes" in changes and changes["custom_notes"] is not None:
        quote.custom_notes_json = changes["custom_notes"]
        flag_modified(quote, "custom_notes_json")

    if "caravan_key" in changes and changes.get("caravan_key") and not changes.get("caravan_name"):
        caravans = (quote.config_snapshot_json or {}).get("caravans") or []
        _, cname = _resolve_caravan_name(caravans, changes["caravan_key"])
        if cname:
            quote.caravan_name = cname

    cfg = quote.config_snapshot_json or {}
    quote.computed_quote_json = pricing_svc.compute_quote(
        pricing_rules=cfg.get("pricing_rules") or {},
        duration_days=quote.duration_days,
        guest_count=quote.guest_count,
        days=quote.days_json or [],
        selected_kits=quote.selected_kits or [],
        pricing_overrides=quote.pricing_overrides_json or {},
        custom_notes=quote.custom_notes_json or {},
        terms=cfg.get("terms") or {},
    )
    flag_modified(quote, "computed_quote_json")

    history = list(quote.edit_history_json or [])
    history.append(
        {
            "at": _now().isoformat(),
            "actor": actor_id or "staff",
            "summary": edit_note or "Inline quotation update",
        }
    )
    quote.edit_history_json = history[-50:]
    flag_modified(quote, "edit_history_json")
    db.flush()
    return quote


def submit_public_itinerary(
    db: Session,
    tenant: Tenant,
    *,
    guest_name: str,
    guest_phone: str,
    guest_email: str | None,
    notes: str | None,
    itinerary: dict[str, Any],
) -> tuple[ItineraryQuote, str | None]:
    """Persist public traveler quotation, create/merge HAIP Lead with origin='website_itinerary',
    apply structured auto-tags, dispatch lifecycle automation & team push alert."""
    from app.services import identity_service, inquiry_service, push_service
    from app.services.lead_auto_create import resolve_entry_stage_id
    from app.services.phone_identity import normalize, region_for_tenant

    cfg = serialize_config(get_config_row(db, tenant.id), tenant)
    clean_phone = normalize(guest_phone, region_for_tenant(db, tenant.id)) or guest_phone.strip()

    guest_id: str | None = None
    inquiry_id: str | None = None
    try:
        guest_id, _created = identity_service.resolve_gid(
            db,
            tenant.id,
            signal_type="phone",
            value=clean_phone,
            source="website_itinerary",
            guest_fields={"name": guest_name.strip()[:120]},
        )
        if guest_email:
            identity_service.add_signal(
                db,
                tenant_id=tenant.id,
                guest_id=guest_id,
                signal_type="email",
                value=guest_email.strip().lower(),
                source="website_itinerary",
            )
    except Exception as exc:  # noqa: BLE001 -- keep quote capture resilient
        log.warning("itinerary_guest_resolve_failed", tenant_id=tenant.id, error=type(exc).__name__)

    quote_data = dict(itinerary or {})
    quote_data["guest_name"] = guest_name.strip()
    quote_data["guest_phone"] = clean_phone
    quote_data["guest_email"] = guest_email.strip() if guest_email else None
    quote_data["config_snapshot"] = cfg
    quote_data["status"] = "requested"

    quote = create_quote(db, tenant, quote_data, actor_id=None, origin="website_itinerary")
    cq = quote.computed_quote_json or {}

    if guest_id:
        summary_lines = [
            f"Self-Service Itinerary Request ({quote.quote_ref})",
            f"Route: {quote.route_label or quote.title}",
            f"Duration: {quote.duration_days} days | Guests: {quote.guest_count}",
            f"Indicative Total (incl. GST): {pricing_svc.format_inr(cq.get('total_incl_gst', 0))}",
        ]
        if quote.caravan_name:
            summary_lines.append(f"Vehicle: {quote.caravan_name}")
        if notes:
            summary_lines.append(f"Guest note: {notes.strip()}")
        auto_tags = {
            "dates": [quote.departure_date] if quote.departure_date else [],
            "guest_count": f"{quote.guest_count} guests",
            "property_interest": [quote.caravan_name] if quote.caravan_name else [],
            "channel_intent": ["website_itinerary"],
            "intent_level": "high_intent",
        }
        existing_inq = (
            db.query(Inquiry)
            .filter(
                Inquiry.tenant_id == tenant.id,
                Inquiry.guest_id == guest_id,
                Inquiry.source == InquirySource.WEBSITE,
                Inquiry.created_at >= _now() - timedelta(days=30),
            )
            .order_by(Inquiry.created_at.desc())
            .first()
        )
        if existing_inq is not None:
            cf = dict(existing_inq.custom_fields or {})
            cf.update(
                {
                    "origin": "website_itinerary",
                    "latest_itinerary_quote_id": quote.id,
                    "latest_itinerary_quote_ref": quote.quote_ref,
                    "auto_tags": auto_tags,
                }
            )
            existing_inq.custom_fields = cf
            flag_modified(existing_inq, "custom_fields")
            existing_inq.special_requests = (
                (existing_inq.special_requests or "") + "\n\n" + "\n".join(summary_lines)
            ).strip()[:8000]
            if quote.departure_date:
                existing_inq.check_in = quote.departure_date
            existing_inq.adults = quote.guest_count
            inquiry_id = existing_inq.id
        else:
            stage_id = resolve_entry_stage_id(db, tenant.id, is_collab=False, has_phone=True)
            inq = Inquiry(
                id=str(uuid.uuid4()),
                tenant_id=tenant.id,
                guest_id=guest_id,
                stage=InquiryStage.NEW,
                stage_id=stage_id or inquiry_service._stage_id_for(db, tenant.id, InquiryStage.NEW),
                source=InquirySource.WEBSITE,
                check_in=quote.departure_date or None,
                adults=quote.guest_count,
                special_requests="\n".join(summary_lines)[:8000],
                custom_fields={
                    "origin": "website_itinerary",
                    "latest_itinerary_quote_id": quote.id,
                    "latest_itinerary_quote_ref": quote.quote_ref,
                    "auto_tags": auto_tags,
                },
            )
            db.add(inq)
            db.flush()
            try:
                from app.services.lead_assignment_service import assign_new_lead

                assign_new_lead(db, inq)
            except Exception:
                pass
            inquiry_id = inq.id

        quote.inquiry_id = inquiry_id
        db.flush()

        # Best-effort async lifecycle automation + team alert (never block/fail submission)
        try:
            from app.workers.tasks.lead_lifecycle import dispatch_lifecycle_event

            dispatch_lifecycle_event(tenant.id, inquiry_id, "quote_sent", actor="website_itinerary")
        except Exception:
            pass
        try:
            push_service.push_to_tenant(
                db,
                tenant.id,
                title=f"New Itinerary Quote: {guest_name.strip()}",
                body=f"{quote.title} · {pricing_svc.format_inr(cq.get('total_incl_gst', 0))}",
                url=f"/dashboard/itineraries?quote={quote.id}",
            )
        except Exception:
            pass

    return quote, inquiry_id


def format_whatsapp_quote_message(quote: ItineraryQuote, pdf_url: str) -> str:
    cq = quote.computed_quote_json or {}
    theme = (quote.config_snapshot_json or {}).get("theme") or {}
    brand = theme.get("brand_name") or "Our Team"
    lines = [
        f"Hello {quote.guest_name or 'there'}!",
        f"Here is your personalized *{brand}* quotation (*{quote.quote_ref}*):",
        "",
        f"*{quote.title}*",
    ]
    if quote.route_label:
        lines.append(f"Route: {quote.route_label}")
    if quote.caravan_name:
        lines.append(f"Vehicle: {quote.caravan_name}")
    lines.extend(
        [
            f"Duration: {quote.duration_days} {'day' if quote.duration_days == 1 else 'days'} · Guests: {quote.guest_count}",
            f"Est. Distance: {cq.get('estimated_total_km', 0)} km (incl. {cq.get('included_km_total', 0)} km)",
            "",
            f"Subtotal: {pricing_svc.format_inr(cq.get('subtotal', 0))}",
            f"GST ({int(round(cq.get('gst_percent', 18)))}%): {pricing_svc.format_inr(cq.get('gst_amount', 0))}",
            f"*Total incl. GST: {pricing_svc.format_inr(cq.get('total_incl_gst', 0))}*",
            f"Advance to Confirm ({int(round(cq.get('advance_percent', 50)))}%): {pricing_svc.format_inr(cq.get('advance_amount', 0))}",
            "",
            f"View & Download 2-page PDF Quotation:\n{pdf_url}",
        ]
    )
    return "\n".join(lines)
