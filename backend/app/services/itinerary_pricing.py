"""Deterministic Quotation Engine for the Self-Service Itinerary Builder.

Pure Python arithmetic using Decimal — NEVER trusts any LLM-computed totals or taxes.
Supports:
  * Flat daily rate vs. per-day / festive rate overrides
  * Pooled KM (included_km_per_day * duration_days) vs. per-day KM (> included_km_per_day per day)
  * Extra guests (> base_guests * extra_guest_rate_per_day * duration_days)
  * Top-up kits (billing = "per_trip" | "per_day")
  * Optional 2nd driver (second_driver_rate_per_day * duration_days)
  * Optional JLR / partner property parking estimate
  * Optional explicit discount amount
  * GST % (default from tenant pricing rules, e.g. 18%)
  * Advance % (default from tenant pricing rules, e.g. 50%)
  * Dynamic footnotes (JLR, Inter-State Permit, Negotiable, Parking policy)
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Any


def _d(val: Any, default: str = "0") -> Decimal:
    if val is None or val == "":
        return Decimal(default)
    try:
        return Decimal(str(val))
    except Exception:
        return Decimal(default)


def _inr_int(val: Decimal) -> int:
    return int(val.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def format_inr(amount: int | float | Decimal) -> str:
    """Indian numbering format without decimals, e.g. 125000 -> '₹1,25,000'."""
    n = _inr_int(_d(amount))
    sign = "-" if n < 0 else ""
    s = str(abs(n))
    if len(s) <= 3:
        return f"{sign}₹{s}"
    last3 = s[-3:]
    rest = s[:-3]
    groups = []
    while len(rest) > 2:
        groups.append(rest[-2:])
        rest = rest[:-2]
    if rest:
        groups.append(rest)
    return f"{sign}₹{','.join(reversed(groups))},{last3}"


def compute_quote(
    *,
    pricing_rules: dict[str, Any],
    duration_days: int,
    guest_count: int,
    days: list[dict[str, Any]],
    selected_kits: list[str] | None = None,
    pricing_overrides: dict[str, Any] | None = None,
    custom_notes: dict[str, Any] | None = None,
    terms: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Return a complete, mathematically verified quotation breakdown dictionary."""
    rules = pricing_rules or {}
    ov = pricing_overrides or {}
    notes = custom_notes or {}
    terms_cfg = terms or {}

    dur = max(1, int(duration_days or len(days) or 1))
    guests = max(1, int(guest_count or 1))

    currency = str(rules.get("currency") or "INR")
    base_daily_rate = _d(
        ov.get("base_daily_rate") if ov.get("base_daily_rate") is not None else rules.get("base_daily_rate", 25000)
    )
    included_km_per_day = _d(
        ov.get("included_km_per_day")
        if ov.get("included_km_per_day") is not None
        else rules.get("included_km_per_day", 250)
    )
    extra_km_rate = _d(
        ov.get("extra_km_rate") if ov.get("extra_km_rate") is not None else rules.get("extra_km_rate", 100)
    )
    base_guests = max(
        1, int(ov.get("base_guests") if ov.get("base_guests") is not None else rules.get("base_guests", 4))
    )
    extra_guest_rate = _d(
        ov.get("extra_guest_rate_per_day")
        if ov.get("extra_guest_rate_per_day") is not None
        else rules.get("extra_guest_rate_per_day", 0)
    )
    child_rate = _d(
        ov.get("child_rate_per_day") if ov.get("child_rate_per_day") is not None else rules.get("child_rate_per_day", 0)
    )
    pet_fee = _d(
        ov.get("pet_fee_per_trip") if ov.get("pet_fee_per_trip") is not None else rules.get("pet_fee_per_trip", 0)
    )
    children_count = max(0, int(ov.get("children_count") or 0))
    pet_count = max(0, int(ov.get("pet_count") or 0))
    waive_extra_guest = bool(ov.get("waive_extra_guest_fee", False))
    second_driver_rate = _d(
        ov.get("second_driver_rate_per_day")
        if ov.get("second_driver_rate_per_day") is not None
        else rules.get("second_driver_rate_per_day", 0)
    )
    gst_percent = _d(ov.get("gst_percent") if ov.get("gst_percent") is not None else rules.get("gst_percent", 18))
    gst_mode = str(ov.get("gst_mode") or "exclusive")
    if gst_mode not in ("exclusive", "inclusive"):
        gst_mode = "exclusive"
    pricing_mode = str(ov.get("pricing_mode") or "itemized")
    if pricing_mode not in ("itemized", "lump_sum"):
        pricing_mode = "itemized"
    lump_sum_amount_raw = ov.get("lump_sum_amount")
    lump_sum_label = str(ov.get("lump_sum_label") or "").strip()
    advance_percent = _d(
        ov.get("advance_percent") if ov.get("advance_percent") is not None else rules.get("advance_percent", 50)
    )
    km_mode = str(ov.get("km_mode") or rules.get("km_mode") or "pooled")
    if km_mode not in ("pooled", "per_day"):
        km_mode = "pooled"

    include_second_driver = bool(ov.get("include_second_driver", False))
    include_parking = bool(ov.get("include_parking_estimate", False))
    parking_override = ov.get("parking_per_night_override")
    day_rates_map: dict[str, Any] = ov.get("day_rates") if isinstance(ov.get("day_rates"), dict) else {}

    # ── 1. Base / per-day festive tariff ─────────────────────────────────────
    by_day_num: dict[int, dict[str, Any]] = {}
    for d in days or []:
        try:
            dn = int(d.get("day_number") or 0)
        except Exception:
            continue
        if dn >= 1:
            by_day_num[dn] = d

    day_rate_breakdown: list[dict[str, Any]] = []
    base_total_dec = Decimal("0")
    has_festive_override = False
    for dn in range(1, dur + 1):
        day_obj = by_day_num.get(dn, {})
        override_val = day_obj.get("rate_override")
        if override_val is None and str(dn) in day_rates_map:
            override_val = day_rates_map[str(dn)]
        if override_val is not None:
            rate = max(Decimal("0"), _d(override_val))
            is_override = rate != base_daily_rate
            if is_override:
                has_festive_override = True
        else:
            rate = max(Decimal("0"), base_daily_rate)
            is_override = False
        base_total_dec += rate
        day_rate_breakdown.append(
            {
                "day_number": dn,
                "rate": _inr_int(rate),
                "is_custom": is_override,
                "km": float(_d(day_obj.get("km", 0))),
            }
        )

    # ── 2. Distance (pooled vs. per-day extra KM) ────────────────────────────
    total_km_dec = sum((_d(d.get("km", 0)) for d in by_day_num.values()), Decimal("0"))
    included_km_total_dec = included_km_per_day * Decimal(dur)

    if km_mode == "per_day":
        extra_km_dec = Decimal("0")
        for dn in range(1, dur + 1):
            day_km = max(Decimal("0"), _d(by_day_num.get(dn, {}).get("km", 0)))
            if day_km > included_km_per_day:
                extra_km_dec += day_km - included_km_per_day
            day_rate_breakdown[dn - 1]["included_km"] = float(included_km_per_day)
            day_rate_breakdown[dn - 1]["extra_km"] = float(max(Decimal("0"), day_km - included_km_per_day))
    else:
        extra_km_dec = max(Decimal("0"), total_km_dec - included_km_total_dec)
        for row in day_rate_breakdown:
            row["included_km"] = float(included_km_per_day)
            row["extra_km"] = 0.0

    extra_km_amount_dec = extra_km_dec * max(Decimal("0"), extra_km_rate)

    # ── 3. Extra adults, children & pets ─────────────────────────────────────
    extra_guests = 0 if waive_extra_guest else max(0, guests - base_guests)
    extra_guest_amount_dec = Decimal(extra_guests) * max(Decimal("0"), extra_guest_rate) * Decimal(dur)
    child_amount_dec = Decimal(children_count) * max(Decimal("0"), child_rate) * Decimal(dur)
    pet_amount_dec = Decimal(pet_count) * max(Decimal("0"), pet_fee)

    # ── 4. Top-up kits ───────────────────────────────────────────────────────
    catalog_kits = {str(k.get("key")): k for k in (rules.get("kits") or []) if isinstance(k, dict) and k.get("key")}
    seen_kits: list[str] = []
    kit_lines: list[dict[str, Any]] = []
    kits_total_dec = Decimal("0")
    for kkey in selected_kits or []:
        key_str = str(kkey)
        if key_str in seen_kits or key_str not in catalog_kits:
            continue
        seen_kits.append(key_str)
        kdef = catalog_kits[key_str]
        unit_price = max(Decimal("0"), _d(kdef.get("price", 0)))
        billing = str(kdef.get("billing") or "per_trip")
        qty = dur if billing == "per_day" else 1
        line_amount = unit_price * Decimal(qty)
        kits_total_dec += line_amount
        kit_lines.append(
            {
                "key": key_str,
                "name": str(kdef.get("name") or key_str),
                "billing": billing,
                "unit_price": _inr_int(unit_price),
                "qty": qty,
                "amount": _inr_int(line_amount),
            }
        )

    # ── 4b. Custom ad-hoc add-ons ────────────────────────────────────────────
    custom_addon_lines: list[dict[str, Any]] = []
    custom_addons_total_dec = Decimal("0")
    for ca in ov.get("custom_addons") or []:
        if not isinstance(ca, dict) or not str(ca.get("name") or "").strip():
            continue
        unit_amt = max(Decimal("0"), _d(ca.get("amount", 0)))
        billing = str(ca.get("billing") or "per_trip")
        qty = dur if billing == "per_day" else 1
        line_amt = unit_amt * Decimal(qty)
        custom_addons_total_dec += line_amt
        custom_addon_lines.append(
            {
                "key": str(ca.get("key") or f"addon_{len(custom_addon_lines) + 1}"),
                "name": str(ca.get("name")).strip(),
                "billing": billing,
                "unit_price": _inr_int(unit_amt),
                "qty": qty,
                "amount": _inr_int(line_amt),
                "note": str(ca.get("note") or ""),
            }
        )

    # ── 5. Optional 2nd driver ───────────────────────────────────────────────
    second_driver_amount_dec = (
        max(Decimal("0"), second_driver_rate) * Decimal(dur)
        if include_second_driver and second_driver_rate > 0
        else Decimal("0")
    )

    # ── 6. Optional parking / stay estimate ──────────────────────────────────
    nights_raw = ov.get("nights_override")
    nights = max(0, int(nights_raw)) if nights_raw is not None else max(0, dur - 1)
    parking_amount_dec = Decimal("0")
    if include_parking:
        if parking_override is not None:
            parking_amount_dec = max(Decimal("0"), _d(parking_override)) * Decimal(nights or 1)
        else:
            parking_amount_dec = sum(
                (max(Decimal("0"), _d(d.get("parking_cost", 0))) for d in by_day_num.values()),
                Decimal("0"),
            )

    # ── 7. Discount, Subtotal, GST (exclusive vs inclusive), Total, Advance ──
    discount_amount_dec = max(Decimal("0"), _d(ov.get("discount_amount", 0)))
    if pricing_mode == "lump_sum" and lump_sum_amount_raw is not None:
        gross_dec = max(Decimal("0"), _d(lump_sum_amount_raw)) + custom_addons_total_dec
    else:
        gross_dec = (
            base_total_dec
            + extra_guest_amount_dec
            + child_amount_dec
            + pet_amount_dec
            + extra_km_amount_dec
            + kits_total_dec
            + custom_addons_total_dec
            + second_driver_amount_dec
            + parking_amount_dec
        )
    discount_applied_dec = min(discount_amount_dec, gross_dec)
    after_discount_dec = gross_dec - discount_applied_dec
    safe_gst_pct = max(Decimal("0"), gst_percent)

    if gst_mode == "inclusive":
        total_dec = after_discount_dec
        subtotal_dec = total_dec / (Decimal("1") + (safe_gst_pct / Decimal("100")))
        gst_amount_dec = total_dec - subtotal_dec
        subtotal = _inr_int(subtotal_dec)
        total_incl_gst = _inr_int(total_dec)
        gst_amount = total_incl_gst - subtotal
    else:
        subtotal_dec = after_discount_dec
        gst_amount_dec = (subtotal_dec * safe_gst_pct) / Decimal("100")
        subtotal = _inr_int(subtotal_dec)
        gst_amount = _inr_int(gst_amount_dec)
        total_incl_gst = subtotal + gst_amount

    base_total = _inr_int(base_total_dec)
    extra_guest_amount = _inr_int(extra_guest_amount_dec)
    child_amount = _inr_int(child_amount_dec)
    pet_amount = _inr_int(pet_amount_dec)
    extra_km_amount = _inr_int(extra_km_amount_dec)
    kits_total = _inr_int(kits_total_dec)
    custom_addons_total = _inr_int(custom_addons_total_dec)
    second_driver_amount = _inr_int(second_driver_amount_dec)
    parking_amount = _inr_int(parking_amount_dec)
    discount_applied = _inr_int(discount_applied_dec)
    advance_amount = _inr_int(
        Decimal(total_incl_gst) * max(Decimal("0"), min(Decimal("100"), advance_percent)) / Decimal("100")
    )
    balance_amount = total_incl_gst - advance_amount

    # ── 8. Itemized line items for Page 1 quotation table ────────────────────
    line_items: list[dict[str, Any]] = []
    if pricing_mode == "lump_sum" and lump_sum_amount_raw is not None:
        line_items.append(
            {
                "key": "lump_sum_package",
                "label": lump_sum_label or f"Custom Package ({dur} {'day' if dur == 1 else 'days'})",
                "detail": f"Agreed package total ({'incl. GST' if gst_mode == 'inclusive' else '+ GST'})",
                "amount": _inr_int(max(Decimal("0"), _d(lump_sum_amount_raw))),
            }
        )
        for cal in custom_addon_lines:
            detail = (
                f"{format_inr(cal['unit_price'])} × {cal['qty']} days"
                if cal["billing"] == "per_day"
                else (cal["note"] or "Custom add-on")
            )
            line_items.append(
                {
                    "key": f"custom_addon_{cal['key']}",
                    "label": cal["name"],
                    "detail": detail,
                    "amount": cal["amount"],
                }
            )
    elif has_festive_override:
        for row in day_rate_breakdown:
            tag = " (Custom / Festive Rate)" if row["is_custom"] else ""
            line_items.append(
                {
                    "key": f"day_{row['day_number']}",
                    "label": f"Day {row['day_number']} Charter{tag}",
                    "detail": f"Includes {int(included_km_per_day)} km & up to {base_guests} guests",
                    "amount": row["rate"],
                }
            )
    else:
        line_items.append(
            {
                "key": "base_charter",
                "label": f"Base Caravan Charter ({dur} {'day' if dur == 1 else 'days'} × {format_inr(base_daily_rate)})",
                "detail": f"Includes {int(included_km_per_day)} km/day & up to {base_guests} guests",
                "amount": base_total,
            }
        )

    if pricing_mode != "lump_sum" and extra_guests > 0 and extra_guest_amount > 0:
        line_items.append(
            {
                "key": "extra_guests",
                "label": f"Extra Adults ({extra_guests} × {format_inr(extra_guest_rate)}/day × {dur} {'day' if dur == 1 else 'days'})",
                "detail": f"Beyond {base_guests} included adults",
                "amount": extra_guest_amount,
            }
        )
    if pricing_mode != "lump_sum" and children_count > 0 and child_amount > 0:
        line_items.append(
            {
                "key": "children",
                "label": f"Children ({children_count} × {format_inr(child_rate)}/day × {dur} {'day' if dur == 1 else 'days'})",
                "detail": "Kids travelling on board",
                "amount": child_amount,
            }
        )
    if pricing_mode != "lump_sum" and pet_count > 0 and pet_amount > 0:
        line_items.append(
            {
                "key": "pets",
                "label": f"Pet Fee ({pet_count} × {format_inr(pet_fee)})",
                "detail": "Extra deep-cleaning & pet comfort prep",
                "amount": pet_amount,
            }
        )

    km_mode_label = "pooled across trip" if km_mode == "pooled" else "calculated per day"
    extra_km_num = float(extra_km_dec.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))
    if pricing_mode != "lump_sum" and extra_km_amount > 0:
        line_items.append(
            {
                "key": "extra_km",
                "label": f"Extra Distance ({int(round(extra_km_num))} km × {format_inr(extra_km_rate)}/km)",
                "detail": f"Est. {int(round(float(total_km_dec)))} km vs {int(round(float(included_km_total_dec)))} km included ({km_mode_label})",
                "amount": extra_km_amount,
            }
        )

    if pricing_mode != "lump_sum":
        for kl in kit_lines:
            detail = (
                f"{format_inr(kl['unit_price'])} × {kl['qty']} days" if kl["billing"] == "per_day" else "Flat per trip"
            )
            line_items.append(
                {
                    "key": f"kit_{kl['key']}",
                    "label": f"Top-Up Kit: {kl['name']}",
                    "detail": detail,
                    "amount": kl["amount"],
                }
            )
        for cal in custom_addon_lines:
            detail = (
                f"{format_inr(cal['unit_price'])} × {cal['qty']} days"
                if cal["billing"] == "per_day"
                else (cal["note"] or "Custom add-on")
            )
            line_items.append(
                {
                    "key": f"custom_addon_{cal['key']}",
                    "label": cal["name"],
                    "detail": detail,
                    "amount": cal["amount"],
                }
            )

    if pricing_mode != "lump_sum" and second_driver_amount > 0:
        line_items.append(
            {
                "key": "second_driver",
                "label": f"Optional 2nd Driver ({dur} {'day' if dur == 1 else 'days'} × {format_inr(second_driver_rate)})",
                "detail": "Recommended for long-haul or night stretches",
                "amount": second_driver_amount,
            }
        )

    if pricing_mode != "lump_sum" and parking_amount > 0:
        line_items.append(
            {
                "key": "parking_estimate",
                "label": "Estimated Caravan Parking / Stay Access",
                "detail": "Estimated partner/property overnight parking",
                "amount": parking_amount,
            }
        )

    if discount_applied > 0:
        line_items.append(
            {
                "key": "discount",
                "label": str(ov.get("discount_label") or "Special Adjustment"),
                "detail": "Applied before GST",
                "amount": -discount_applied,
            }
        )

    # ── 9. Dynamic footnotes ─────────────────────────────────────────────────
    footnotes: list[dict[str, str]] = []
    if notes.get("jlr_applicable"):
        txt = str(
            notes.get("jlr_note")
            or terms_cfg.get("jlr_note")
            or "Jungle Lodges & Resorts (JLR) safari, meals, and stay tariffs are billed directly at actuals by JLR."
        ).strip()
        if txt:
            footnotes.append({"key": "jlr", "label": "JLR / Wildlife", "text": txt})
    if notes.get("interstate_permit"):
        txt = str(
            notes.get("interstate_note")
            or terms_cfg.get("interstate_note")
            or "Inter-state border permits, entry taxes, and highway tolls outside the home state are payable at actuals."
        ).strip()
        if txt:
            footnotes.append({"key": "interstate", "label": "Inter-State Permit", "text": txt})
    if notes.get("show_negotiable"):
        txt = str(
            notes.get("negotiable_note")
            or terms_cfg.get("negotiable_note")
            or "Indicative quotation — customisations and final terms are negotiable upon confirmation."
        ).strip()
        if txt:
            footnotes.append({"key": "negotiable", "label": "Flexible Terms", "text": txt})

    return {
        "currency": currency,
        "duration_days": dur,
        "nights": nights,
        "guest_count": guests,
        "children_count": children_count,
        "pet_count": pet_count,
        "waive_extra_guest_fee": waive_extra_guest,
        "base_guests": base_guests,
        "extra_guests": extra_guests,
        "km_mode": km_mode,
        "estimated_total_km": int(round(float(total_km_dec))),
        "included_km_per_day": int(round(float(included_km_per_day))),
        "included_km_total": int(round(float(included_km_total_dec))),
        "extra_km": int(round(extra_km_num)),
        "base_daily_rate": _inr_int(base_daily_rate),
        "extra_km_rate": _inr_int(extra_km_rate),
        "extra_guest_rate_per_day": _inr_int(extra_guest_rate),
        "second_driver_rate_per_day": _inr_int(second_driver_rate),
        "has_festive_override": has_festive_override,
        "base_total": base_total,
        "extra_guest_amount": extra_guest_amount,
        "child_amount": child_amount,
        "pet_amount": pet_amount,
        "extra_km_amount": extra_km_amount,
        "kits_total": kits_total,
        "kit_lines": kit_lines,
        "custom_addons_total": custom_addons_total,
        "custom_addon_lines": custom_addon_lines,
        "pricing_mode": pricing_mode,
        "gst_mode": gst_mode,
        "second_driver_amount": second_driver_amount,
        "parking_amount": parking_amount,
        "discount_amount": discount_applied,
        "subtotal": subtotal,
        "gst_percent": float(gst_percent),
        "gst_amount": gst_amount,
        "total_incl_gst": total_incl_gst,
        "advance_percent": float(advance_percent),
        "advance_amount": advance_amount,
        "balance_amount": balance_amount,
        "line_items": line_items,
        "day_breakdown": day_rate_breakdown,
        "footnotes": footnotes,
        "formatted": {
            "base_total": format_inr(base_total),
            "extra_guest_amount": format_inr(extra_guest_amount),
            "extra_km_amount": format_inr(extra_km_amount),
            "kits_total": format_inr(kits_total),
            "second_driver_amount": format_inr(second_driver_amount),
            "parking_amount": format_inr(parking_amount),
            "subtotal": format_inr(subtotal),
            "gst_amount": format_inr(gst_amount),
            "total_incl_gst": format_inr(total_incl_gst),
            "advance_amount": format_inr(advance_amount),
            "balance_amount": format_inr(balance_amount),
        },
    }
