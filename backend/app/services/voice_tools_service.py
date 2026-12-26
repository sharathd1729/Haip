"""Dograh live mid-call tools: availability + grounded quote, floor-enforced negotiation, idempotent hold + payment link.
No LLM, no migrations. Errors: ValueError -> 422, LookupError -> 404, ConflictError -> 409, UpstreamError -> 502.
Every call audits ``voice_tool.*`` (no phone or email in payloads). Prices are never returned when price_mode is "handoff"."""
from __future__ import annotations

import logging
import re
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.audit_event import AuditEvent
from app.models.guest import Guest
from app.models.property import Property, Stay
from app.models.task import Task
from app.models.tenant import Tenant
from app.services import phone_identity
from app.services import (
    booking_agenda_service, booking_hold_service, booking_service, identity_service, payment_link_service,
    price_policy, quote_calc_catalog, vehicle_pool, wa_booking_messages, website_pricing,
)
from app.services.learning import limits

log = logging.getLogger(__name__)
HANDOFF_MESSAGE = "Exact pricing will be confirmed by our team on WhatsApp."
_CENT = Decimal("0.01")


class ConflictError(Exception):
    pass


class UpstreamError(Exception):
    pass


def _audit(db: Session, tenant_id: str, action: str, target_type: str, target_id: Optional[str], payload: dict) -> None:
    append_audit(db, tenant_id=tenant_id, actor_user_id=None, action=f"voice_tool.{action}", target_type=target_type,
                 target_id=target_id, payload=payload)


def _dec(v) -> Decimal:
    return Decimal(str(v))


def _property(db: Session, tenant: Tenant, property_id: str) -> Property:
    prop = db.query(Property).filter_by(id=property_id, tenant_id=tenant.id).first()
    if prop is None:
        raise LookupError("Property not found")
    return prop


_DIGIT_WORDS = {
    "zero": "0", "shunya": "0", "o": "0", "oh": "0", "one": "1", "ek": "1", "two": "2", "do": "2", "three": "3", "teen": "3", "four": "4", "char": "4",
    "chaar": "4", "five": "5", "paanch": "5", "panch": "5", "six": "6", "chhe": "6", "chhah": "6", "cheh": "6", "seven": "7",
    "saat": "7", "sat": "7", "eight": "8", "aath": "8", "nine": "9", "nau": "9",
}
_REPEATERS = {"double": 2, "triple": 3, "dabal": 2}


def spoken_phone_to_e164(raw: Optional[str]) -> Optional[str]:
    """A phone number as it comes off a call ('98450 12345', '+91-98450-12345', 'nine eight four five double one two...') as E.164,
    or None. Without an explicit '+', only the shapes an Indian caller really says are accepted (10 digits starting 6-9, 0 + 10,
    91 + 10, 091 + 10, 0091 + 10): an extra or misheard digit must never turn into a number in another country."""
    if not raw:
        return None
    text = str(raw).strip().lower()
    tokens, out, repeat = re.split(r"[\s,.\-–()]+", text), [], 1
    for tok in tokens:
        if tok in _REPEATERS:
            repeat = _REPEATERS[tok]
            continue
        piece = _DIGIT_WORDS.get(tok, re.sub(r"[^\d+]", "", tok))
        if piece:
            out.append(piece * repeat if piece in _DIGIT_WORDS.values() and len(piece) == 1 else piece)
        repeat = 1
    digits = re.sub(r"\D", "", "".join(out))
    if not digits:
        return None
    if text.startswith("+"):
        return phone_identity.normalize("+" + digits)
    if digits.startswith("00") and len(digits) == 14:
        digits = digits[2:]
    if len(digits) == 13 and digits.startswith("091"):
        digits = digits[1:]
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10 and digits[0] in "6789":
        digits = "91" + digits
    if not (len(digits) == 12 and digits.startswith("91") and digits[2] in "6789"):
        return None
    return phone_identity.normalize("+" + digits)


def guest_number_on_call(from_number: str, to_number: str, did_number: Optional[str]) -> Optional[str]:
    """The guest's number: the one end of the call that is not the workspace's own line (From on an inbound call, To on an outbound
    one). Fails closed: unknown own line, or not exactly one other end, means None and the caller is asked."""
    own = re.sub(r"\D", "", did_number or "")[-10:]
    if not own:
        return None
    others = [n for n in (from_number, to_number) if n and re.sub(r"\D", "", n)[-10:] != own]
    if len(others) != 1:
        return None
    indian = spoken_phone_to_e164(others[0])                  # bare 10 digits / 0 + 10 / 91 + 10
    if indian:
        return indian
    digits = re.sub(r"\D", "", others[0])
    return phone_identity.normalize("+" + digits) if digits else None   # an international number sent without its "+"


def roll_dates_forward(check_in: date, check_out: date, today: date) -> tuple[date, date, bool]:
    """A callers' "Jan 1 to 2" reaches the tool with a past year when the model guesses it. Move the stay to the next future
    occurrence of the same month/day (same length). Returns (check_in, check_out, moved)."""
    if check_out <= check_in or check_in >= today:
        return check_in, check_out, False
    span = check_out - check_in
    year = today.year
    while True:
        try:
            moved = check_in.replace(year=year)
        except ValueError:                       # 29 Feb in a non-leap year
            moved = check_in.replace(year=year, day=28)
        if moved >= today:
            return moved, moved + span, True
        year += 1


def availability_quote(db: Session, tenant: Tenant, *, check_in: date, check_out: date, adults: int = 2, children: int = 0,
                       property_id: Optional[str] = None, call_id: Optional[str] = None) -> dict:
    today = booking_agenda_service.tenant_today(db, tenant.id)
    asked = (check_in, check_out)
    check_in, check_out, moved = roll_dates_forward(check_in, check_out, today)
    if check_out <= check_in or check_in < today:
        raise ValueError("Check-out must be after check-in.")
    if property_id:
        props = [_property(db, tenant, property_id)]
    else:
        props = db.query(Property).filter(Property.tenant_id == tenant.id, Property.is_active.is_(True)).order_by(Property.name).all()
    props = [p for p in props if not vehicle_pool.is_placeholder_name(p.name)]
    mode = price_policy.price_mode(tenant)
    cfg = quote_calc_catalog.settings(db, tenant, today)
    rows = []
    for p in props:
        free = not booking_service.find_conflicts(db, tenant.id, p.id, check_in, check_out)
        row = {"property_id": p.id, "name": p.name, "available": free, "quote": None}
        if free and mode != "handoff":
            try:
                q = website_pricing.quote(
                    db, p, check_in=check_in, check_out=check_out, adults=adults, children=children, extras=[], today=today,
                    inclusive=bool(cfg["prices_include_gst"]), gst_registered=True, mode="deposit",
                    deposit_percent=int(cfg["advance_percent"]), balance_due_days=0)
                row["quote"] = {"total": float(q.total), "stay_net": float(q.stay_net), "gst": float(q.gst),
                                "deposit_amount": float(q.pay_now), "currency": "INR", "nights": len(q.nights)}
            except website_pricing.QuoteRefused as exc:
                row["quote_refused"] = exc.message
        rows.append(row)
    out = {"available": any(r["available"] for r in rows), "price_disclosure": mode, "properties": rows,
           "dates_used": {"check_in": check_in.isoformat(), "check_out": check_out.isoformat()}}
    if moved:
        out["dates_note"] = (f"The dates asked ({asked[0].isoformat()} to {asked[1].isoformat()}) had already passed, so these are the "
                             f"next upcoming dates: {check_in.isoformat()} to {check_out.isoformat()}. Do not ask the caller for the year.")
    if mode == "handoff":
        out["handoff_message"] = HANDOFF_MESSAGE
    _audit(db, tenant.id, "availability_quote", "tenant", tenant.id,
           {"check_in": check_in.isoformat(), "check_out": check_out.isoformat(), "available": out["available"],
            "price_disclosure": mode, "call_id": call_id})
    db.commit()
    return out


def _callback_task(db: Session, tenant: Tenant, title: str, call_id: Optional[str]) -> Task:
    t = Task(tenant_id=tenant.id, title=title[:255], priority="high", kind="call")
    db.add(t)
    db.flush()
    return t


def negotiate(db: Session, tenant: Tenant, *, property_id: str, check_in: date, check_out: date, base_total, requested_total,
              call_id: Optional[str] = None, guest_phone: Optional[str] = None) -> dict:
    base, req = _dec(base_total), _dec(requested_total)
    if base <= 0 or req <= 0 or req > base * 2:
        raise ValueError("Amounts are out of range.")
    if check_out <= check_in:
        raise ValueError("Check-out must be after check-in.")
    _property(db, tenant, property_id)
    today = booking_agenda_service.tenant_today(db, tenant.id)
    check_in, check_out, _ = roll_dates_forward(check_in, check_out, today)
    max_pct = _dec(quote_calc_catalog.settings(db, tenant, today)["max_discount_percent"])
    floor = (base * (Decimal("100") - max_pct) / Decimal("100")).quantize(_CENT)
    req_pct = float(((base - req) / base * 100).quantize(_CENT)) if req < base else 0.0
    task_id, reason = None, None
    if limits.is_peak(tenant, check_in, check_out):
        decision, reason = "escalate", "peak_dates"
        task_id = _callback_task(db, tenant, "Peak-date discount request from live call", call_id).id
        out = {"decision": decision, "reason": reason, "approved_total": float(base), "floor_total": float(base),
               "discount_percent": 0.0, "task_id": task_id}
    elif req >= base:
        out = {"decision": "accepted", "approved_total": float(base), "floor_total": float(floor), "discount_percent": 0.0}
        decision = "accepted"
    elif req >= floor:
        decision = "accepted"
        out = {"decision": decision, "approved_total": float(req), "floor_total": float(floor), "discount_percent": req_pct}
    else:
        decision, reason = "counter", "below_floor"
        task_id = _callback_task(db, tenant, "Below-floor discount request from live call", call_id).id
        out = {"decision": decision, "reason": reason, "approved_total": float(floor), "floor_total": float(floor),
               "discount_percent": float(max_pct), "task_id": task_id}
    _audit(db, tenant.id, "negotiate", "tenant", tenant.id,
           {"decision": decision, "reason": reason, "max_discount_percent": float(max_pct), "requested_pct": req_pct,
            "task_id": task_id, "call_id": call_id})
    db.commit()
    return out


def _replay(db: Session, tenant_id: str, key: str) -> Optional[dict]:
    ev = (db.query(AuditEvent).filter_by(tenant_id=tenant_id, action="voice_tool.send_hold_link", target_id=key)
          .order_by(AuditEvent.created_at.desc()).first())
    if ev is None:
        return None
    p = ev.payload or {}
    return {"stay_id": p.get("stay_id"), "payment_link_url": p.get("payment_link_url"), "hold_until": p.get("hold_until"),
            "whatsapp_status": p.get("whatsapp_status"), "replayed": True}


def send_hold_link(db: Session, tenant: Tenant, *, idempotency_key: str, property_id: str, check_in: date, check_out: date,
                   guest_phone: str, guest_name: Optional[str] = None, amount, hold_hours: Optional[int] = None,
                   call_id: Optional[str] = None) -> dict:
    prior = _replay(db, tenant.id, idempotency_key)
    if prior:
        return prior
    marker = f"[dograh_hold:{idempotency_key}]"
    stay0 = db.query(Stay).filter(Stay.tenant_id == tenant.id, Stay.internal_notes.like(f"{marker}%")).first()
    if stay0:
        return {"stay_id": stay0.id, "payment_link_url": None, "hold_until": stay0.hold_until.isoformat() if stay0.hold_until else None,
                "whatsapp_status": None, "replayed": True}
    phone = spoken_phone_to_e164(guest_phone)
    if not phone:
        raise ValueError("That is not a usable phone number. Ask the caller to say their ten-digit number again.")
    guest_phone = phone
    amt = _dec(amount)
    if amt < 1:
        raise ValueError("Amount must be at least 1.")
    if check_out <= check_in:
        raise ValueError("Check-out must be after check-in.")
    if check_in < booking_agenda_service.tenant_today(db, tenant.id):       # money action: never guess a new year, make the model re-quote
        raise ValueError("Those dates have already passed. Run availability_quote again for the upcoming dates, then use those.")
    _property(db, tenant, property_id)
    db.query(Property).filter_by(id=property_id, tenant_id=tenant.id).with_for_update().first()   # serialise holds on this unit
    if booking_service.find_conflicts(db, tenant.id, property_id, check_in, check_out):
        _audit(db, tenant.id, "send_hold_link_conflict", "property", property_id,
               {"check_in": check_in.isoformat(), "check_out": check_out.isoformat(), "call_id": call_id})
        db.commit()
        raise ConflictError("Those dates are no longer available.")
    try:
        guest_id, _ = identity_service.resolve_person_by_phone(db, tenant.id, guest_phone, name=guest_name or "Guest", source="voice_ai")
    except ValueError:
        raise
    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant.id).first()
    stay = Stay(tenant_id=tenant.id, guest_id=guest_id, property_id=property_id, check_in=check_in, check_out=check_out,
                status="confirmed", total_amount=amt, channel_source="voice_ai",
                internal_notes=marker + (f" call:{call_id}" if call_id else ""))
    db.add(stay)
    db.flush()
    hours = hold_hours if hold_hours is not None else (booking_hold_service.default_hours(tenant) or 2)
    booking_hold_service.set_hold(db, stay, hours, None)
    db.flush()
    try:
        link = payment_link_service.create_booking_link(db, tenant.id, stay, float(amt), expires_at=stay.hold_until,
                                                        created_by=None, reason="dograh_hold")
    except payment_link_service.PaymentLinkError as exc:
        db.rollback()
        raise UpstreamError(str(exc)) from exc
    db.commit()                                              # the hold + link stand even if WhatsApp fails
    status = "skipped"
    try:
        wa = wa_booking_messages.send_guest_text(
            db, tenant.id, guest,
            f"Your dates ({check_in:%d %b}–{check_out:%d %b}) are held until {booking_hold_service.when(tenant, stay.hold_until)}. "
            f"Pay here to confirm: {link.short_url}",
            target=wa_booking_messages.Target("booking", stay.id, "bk:", {"source": "dograh_hold", "idempotency_key": idempotency_key}, "booking"),
            event=f"dghold:{idempotency_key[:16]}", sender_name="HAIP", autonomous=True)
        status = wa.get("status", "skipped")
    except Exception as exc:  # noqa: BLE001 -- never lose the hold over a message
        db.rollback()
        log.warning("voice_hold_wa_failed tenant=%s error=%s", tenant.id, str(exc)[:200])
        status = "failed"
    out = {"stay_id": stay.id, "payment_link_url": link.short_url,
           "hold_until": stay.hold_until.isoformat() if stay.hold_until else None, "whatsapp_status": status, "replayed": False}
    _audit(db, tenant.id, "send_hold_link", "booking", idempotency_key,
           {"stay_id": stay.id, "payment_link_id": link.id, "payment_link_url": link.short_url, "hold_until": out["hold_until"],
            "whatsapp_status": status})
    db.commit()
    return out
