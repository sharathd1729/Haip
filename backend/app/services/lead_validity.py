"""The valid-lead rule (sales meetings 22-23 Oct 2026, KPI catalogue D-28; made the ONE definition 13 Dec 2026, D-46).

A lead is a person with a phone number. Whether a lead is VALID is the client's choice, never fixed in code (owner, 13 Dec
2026): Settings > Lead rules picks what else a valid lead needs (a name, a check-in date, a known or allowed location).
Every report that says "valid" or "qualified" counts with this rule (valid_inquiry_ids / valid_guest_ids): Home, the
business overview, the owner email, the daily reports, Ask HAIP, the analyst, the marketing funnel and the Meta
QualifiedLead event. A person's review on the lead still wins; an enquiry marked spam is never valid.

``brand_config.lead_validity`` = {
    enabled:           True once the client has saved their own choice. Until then the DEFAULTS apply (a phone and a
                       check-in date: the "qualified" Home has shown since D-22). The rule itself always applies.
    require_name:      a real name (not a placeholder, not a phone number; guest_names.real_name). Default off.
    require_phone:     always on: a phone number is what makes someone a lead. A stored False is ignored.
    require_check_in:  a readable check-in date. Default on. Off = a missing date is a NOTE ("No check-in date yet", a
                       follow-up hint), never an invalid reason
    allowed_locations: e.g. ["Bengaluru", "Bangalore"]; compared case/space/punctuation-insensitively. Empty = no check.
    require_location:  when True an UNKNOWN location is invalid ("No location"); default False = a note. A KNOWN location
                       outside the list is always invalid ("Location: Hyderabad (not Bengaluru)").
    location_field:    where the guest's starting city lives: ``guest_location`` (DEFAULT; inquiries.guest_location,
                       migration 171: the origin of a chat-extracted "A to B" route fills it when empty, the lead page edits
                       it) | ``pickup`` (inquiries.custom_fields["pickup"], the pickup point typed on the lead page) |
                       ``guest_city`` (guests.city, a person-level field). Chosen default: guest_location, because pickup is
                       a street-level point ("Whitefield") and guests.city is never filled from chats.
}

evaluate(...)  -> {auto_valid True|False, reasons [...], notes [...], location}
effective(...) -> the ONE validity everything shows and counts: spam is never valid; a PERSON's review (lead_review_service,
                  migration 169) wins; else the rule. B2B / partner enquiries are never valid guest leads, whatever the
                  review says.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Optional

from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.services import lead_types
from app.services.guest_names import real_name

KEY = "lead_validity"
LOCATION_FIELDS = ("guest_location", "pickup", "guest_city")
DEFAULTS = {"enabled": False, "require_name": False, "require_phone": True, "require_check_in": True,
            "require_location": False, "allowed_locations": [], "location_field": "guest_location"}
SPAM = "unqualified"    # inquiries.qualification_status a person set for spam (kpi_metrics.UNQUALIFIED)
VALUES = ("valid", "invalid", "not_reviewed")
NOTE_NO_DATE = "No check-in date yet"
NOTE_NO_LOCATION = "Location not known yet"


def settings_of(tenant) -> dict:
    """The rule in force. ``chosen`` = the client saved their own choice (stored enabled True); until then the DEFAULTS,
    whatever else was stored. ``enabled`` is always True for callers: the rule always applies."""
    raw = ((getattr(tenant, "brand_config", None) or {}).get(KEY) or {})
    chosen = bool(raw.get("enabled"))
    out = {**DEFAULTS, **({k: v for k, v in raw.items() if k in DEFAULTS} if chosen else {})}
    out["allowed_locations"] = [str(x).strip() for x in (out.get("allowed_locations") or []) if str(x).strip()][:20]
    if out["location_field"] not in LOCATION_FIELDS:
        out["location_field"] = "guest_location"
    for k in ("require_name", "require_check_in", "require_location"):
        out[k] = bool(out[k])
    out["enabled"] = True
    out["require_phone"] = True
    out["chosen"] = chosen
    return out


def canon(value: Optional[str]) -> str:
    return re.sub(r"[^a-z0-9]+", "", (value or "").casefold())


def location_of(inquiry, guest, field: str) -> Optional[str]:
    if field == "pickup":
        v = (inquiry.custom_fields or {}).get("pickup") if isinstance(inquiry.custom_fields, dict) else None
    elif field == "guest_city":
        v = getattr(guest, "city", None) if guest is not None else None
    else:
        v = inquiry.guest_location
    v = (str(v).strip() if v else "") or None
    return v[:100] if v else None


def _date(value) -> Optional[date]:
    try:
        return date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


def _has_phone(guest) -> bool:
    if guest is None:
        return False
    phone = (guest.phone or "").strip()
    return bool(guest.lead_identified_at) or (bool(phone) and not phone.startswith("DELETED_") and
                                             sum(ch.isdigit() for ch in phone) >= 10)


def evaluate(inquiry, guest, cfg: dict, said: Optional[str] = None) -> dict:
    """The rule on one enquiry. Pure (reads the rows it is given). ``said`` = a rough travel time in the guest's words
    (travel_said), which counts as a travel date."""
    location = location_of(inquiry, guest, cfg["location_field"])
    if not cfg["enabled"]:
        return {"auto_valid": None, "reasons": [], "notes": [], "location": location}
    reasons, notes = [], []
    if not lead_types.is_guest(inquiry.lead_type):
        reasons.append(f"{lead_types.LABELS.get(inquiry.lead_type, 'Not a guest')} enquiry, not a guest lead")
    if cfg["require_name"] and not real_name(guest.name if guest else None):
        reasons.append("No name")
    if cfg["require_phone"] and not _has_phone(guest):
        reasons.append("No phone")
    if _date(inquiry.check_in) is None and said:
        notes.append(f"Travel: {said}")
    elif _date(inquiry.check_in) is None:
        (reasons if cfg["require_check_in"] else notes).append("No check-in date" if cfg["require_check_in"] else NOTE_NO_DATE)
    allowed = cfg["allowed_locations"]
    if allowed:
        if location is None:
            (reasons if cfg["require_location"] else notes).append("No location" if cfg["require_location"] else NOTE_NO_LOCATION)
        elif canon(location) not in {canon(a) for a in allowed}:
            reasons.append(f"Location: {location} (not {allowed[0]})")
    return {"auto_valid": not reasons, "reasons": reasons, "notes": notes, "location": location}


def effective(inquiry, auto: dict) -> dict:
    """{status valid|invalid|None, source type|spam|person|rule|None}. The person's review wins; B2B/partner and spam are never
    valid."""
    if not lead_types.is_guest(inquiry.lead_type):
        return {"status": "invalid", "source": "type"}
    if getattr(inquiry, "qualification_status", None) == SPAM:
        return {"status": "invalid", "source": "spam"}
    if inquiry.validation_status in ("valid", "invalid"):
        return {"status": inquiry.validation_status, "source": "person"}
    if auto.get("auto_valid") is None:
        return {"status": None, "source": None}
    return {"status": "valid" if auto["auto_valid"] else "invalid", "source": "rule"}


def view(inquiry, guest, cfg: dict, said: Optional[str] = None) -> dict:
    """What the lead page / list card shows: the rule's answer and the effective one."""
    auto = evaluate(inquiry, guest, cfg, said)
    eff = effective(inquiry, auto)
    return {"enabled": cfg["enabled"], "chosen": cfg.get("chosen", False), "auto_valid": auto["auto_valid"], "reasons": auto["reasons"], "notes": auto["notes"],
            "location": auto["location"], "location_field": cfg["location_field"], "status": eff["status"], "source": eff["source"],
            "travel_said": said}


def classify_many(db: Session, tenant_id: str, inquiries: list, cfg: Optional[dict] = None) -> dict:
    """inquiry id -> view(), guests fetched in one query."""
    from app.models.guest import Guest
    from app.models.tenant import Tenant
    if cfg is None:
        cfg = settings_of(db.query(Tenant).filter_by(id=tenant_id).first())
    ids = list({i.guest_id for i in inquiries if i.guest_id})
    from sqlalchemy.orm import load_only
    guests: dict = {}
    for n in range(0, len(ids), 900):
        chunk = ids[n:n + 900]
        guests.update({g.id: g for g in db.query(Guest).options(load_only(
            Guest.id, Guest.name, Guest.phone, Guest.lead_identified_at, Guest.city)).filter(
            Guest.tenant_id == tenant_id, Guest.id.in_(chunk)).all()})
    from app.services import travel_said
    undated = [i for i in inquiries if _date(i.check_in) is None]   # only these need the guest's words
    said = travel_said.for_inquiries(db, tenant_id, undated) if cfg["enabled"] and undated else {}
    return {i.id: view(i, guests.get(i.guest_id), cfg, said.get(i.id)) for i in inquiries}


def _light(db: Session):
    """Enquiries with only the columns the rule reads (reports read many; never the AI summaries or transcripts)."""
    from sqlalchemy.orm import load_only
    from app.models.inquiry import Inquiry
    return db.query(Inquiry).options(load_only(
        Inquiry.id, Inquiry.guest_id, Inquiry.lead_type, Inquiry.validation_status, Inquiry.qualification_status,
        Inquiry.check_in, Inquiry.guest_location, Inquiry.custom_fields, Inquiry.created_at))


def valid_inquiry_ids(db: Session, tenant_id: str, inquiry_ids) -> set:
    """Of these enquiries, the VALID ones by the workspace's rule (effective(): spam / type / a person's review / the rule).
    THE count behind every "valid" and "qualified" number."""
    from app.models.inquiry import Inquiry
    from app.models.tenant import Tenant
    ids = list({i for i in inquiry_ids if i})
    if not ids:
        return set()
    cfg = settings_of(db.query(Tenant).filter_by(id=tenant_id).first())
    rows = []
    for n in range(0, len(ids), 900):
        rows += _light(db).filter(Inquiry.tenant_id == tenant_id, Inquiry.id.in_(ids[n:n + 900])).all()
    views = classify_many(db, tenant_id, rows, cfg)
    return {i for i, v in views.items() if v["status"] == "valid"}


def valid_guest_ids(db: Session, tenant_id: str, guest_ids) -> set:
    """Of these people, the ones with at least one valid enquiry (any time). For person-level counts (new leads -> valid)."""
    from app.models.inquiry import Inquiry
    from app.models.tenant import Tenant
    gids = list({g for g in guest_ids if g})
    if not gids:
        return set()
    cfg = settings_of(db.query(Tenant).filter_by(id=tenant_id).first())
    rows = []
    for n in range(0, len(gids), 900):
        rows += _light(db).filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id.in_(gids[n:n + 900])).all()
    views = classify_many(db, tenant_id, rows, cfg)
    return {i.guest_id for i in rows if views[i.id]["status"] == "valid"}


def ids_matching(db: Session, tenant_id: str, value: str) -> set:
    """Enquiry ids whose EFFECTIVE validity is ``value`` (valid | invalid), or with no person's review (not_reviewed).
    The rule is evaluated in Python (the name test is not portable SQL), over the light columns of every enquiry."""
    from app.models.inquiry import Inquiry
    if value not in VALUES:
        raise ValueError("validity must be valid, invalid or not_reviewed")
    if value == "not_reviewed":
        return {i for (i,) in db.query(Inquiry.id).filter(Inquiry.tenant_id == tenant_id, Inquiry.validation_status.is_(None))}
    rows = _light(db).filter(Inquiry.tenant_id == tenant_id).all()
    views = classify_many(db, tenant_id, rows)
    return {i for i, v in views.items() if v["status"] == value}


def check_value(value: Optional[str]) -> Optional[str]:
    if value and value not in VALUES:
        raise ValueError("validity must be valid, invalid or not_reviewed")
    return value or None


def put_settings(db: Session, tenant, user, body: dict, actor: Optional[str] = None) -> dict:
    """Owner/manager (or a script: user None + ``actor``). Audited ``lead_validity.settings_changed`` with before/after.
    Flushes; caller commits."""
    from app.core.audit import append_audit
    before = settings_of(tenant)
    stored = {k: v for k, v in before.items() if k in DEFAULTS}
    merged = {**stored, **{k: v for k, v in body.items() if k in DEFAULTS and v is not None}, "enabled": True,
              "require_phone": True}   # saving = the client's own choice; a phone is always needed
    cfg = dict(tenant.brand_config or {})
    cfg[KEY] = merged
    tenant.brand_config = cfg
    flag_modified(tenant, "brand_config")
    after = settings_of(tenant)
    payload = {"before": before, "after": after, **({"actor": actor} if actor else {})}
    append_audit(db, tenant_id=tenant.id, action="lead_validity.settings_changed", actor_user_id=getattr(user, "id", None),
                 target_type="tenant", target_id=tenant.id, payload=payload)
    return after


def origin_of_route(route: Optional[str]) -> Optional[str]:
    """'Bangalore to Coorg' -> 'Bangalore'; 'from Bengaluru to Mysuru' -> 'Bengaluru'; anything else -> None."""
    text = (route or "").strip()
    m = re.match(r"^(?:from\s+)?(?P<origin>[A-Za-z][A-Za-z .'-]{1,60}?)\s+(?:to|->|-|–)\s+\S", text, re.I)
    if not m:
        return None
    origin = m.group("origin").strip(" .-")
    return origin[:100] if origin and len(origin) >= 3 else None
