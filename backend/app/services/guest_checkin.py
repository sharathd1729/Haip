"""Check-in inside the guest app: each traveller's ID is saved as it is added, the main guest signs the indemnity, then the
details go in as the usual guest form (ops_guest_form), so the ops file, Form C and the office see one form, not two.

Until the form is sent the travellers sit in ``ops_guest_forms.data["draft"]``, each one Fernet-encrypted (ID numbers).
The guest sees back only the name, the kind of ID and its last 4 characters.
"""

from __future__ import annotations

from datetime import UTC, datetime

import structlog
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.encryption import decrypt_credentials, encrypt_credentials
from app.models.guest_addons import GuestAddonLink
from app.models.ops_fleet import OpsGuestForm
from app.models.property import Stay
from app.models.tenant import Tenant
from app.schemas.guest_app import FinishIn, GuestAppConfig, SignIn
from app.schemas.ops_fleet import ID_TYPES, GuestEntryIn, GuestFormIn
from app.services import guest_app_config, ops_guest_form

log = structlog.get_logger()


def form_for(db: Session, stay: Stay) -> OpsGuestForm | None:
    """The stay's guest form, made on first use; None for a business type with no ops file."""
    from app.services.ops_trip_service import ensure_file

    if stay.status == "cancelled":
        return None
    f = ensure_file(db, stay.tenant_id, stay)
    return ops_guest_form.ensure_form(db, f) if f is not None else None


def party(stay: Stay) -> int:
    return ops_guest_form.party_count(stay.adults, stay.children)


def _draft(form: OpsGuestForm) -> dict[str, str]:
    return dict((form.data or {}).get("draft") or {})


def _entry(token: str) -> dict:
    return decrypt_credentials(token.encode())


def people(form: OpsGuestForm | None, stay: Stay) -> list[dict]:
    """One row per traveller: {n, name, id_label, ending, done}. After the form is sent: from the form itself."""
    main = stay.guest.name if stay.guest else None
    if form is not None and form.submitted_at:
        return [
            {
                "n": i,
                "name": g.get("name") or "Guest",
                "id_label": "Passport" if ops_guest_form.is_foreign(g) else ID_TYPES.get(g.get("id_type") or "", "ID"),
                "ending": str(g.get("id_number") or "")[-4:],
                "done": True,
            }
            for i, g in enumerate((form.data or {}).get("guests") or [])
        ]
    draft, out = _draft(form) if form is not None else {}, []
    for i in range(party(stay)):
        raw = draft.get(str(i))
        if raw is None:
            out.append({"n": i, "name": main if i == 0 else None, "id_label": None, "ending": None, "done": False})
            continue
        e = _entry(raw)
        abroad = (e.get("nationality") or "IN") != "IN"
        number = e.get("passport_number") if abroad else e.get("id_number")
        label = "Passport" if abroad else ID_TYPES.get(e.get("id_type") or "", "ID")
        out.append({"n": i, "name": e.get("name"), "id_label": label, "ending": str(number or "")[-4:], "done": True})
    return out


def save_person(db: Session, stay: Stay, n: int, entry: GuestEntryIn) -> OpsGuestForm:
    """Checks this one person the way the full form does, so a problem shows here and not at the end."""
    form = form_for(db, stay)
    if form is None:
        raise HTTPException(status_code=409, detail="Check-in is not open for this booking. Please message us.")
    ops_guest_form._open_file(db, form)
    if not 0 <= n < party(stay):
        raise HTTPException(status_code=404, detail="This traveller is not on the booking.")
    from app.services import guest_form_config
    from app.services.booking_agenda_service import tenant_today

    cfg = guest_form_config.get(db.get(Tenant, stay.tenant_id))
    data = dict(form.data or {})
    # The rest of the form is asked later: only this person's own problems matter now.
    only = cfg.model_copy(update={"emergency": "off", "food": "off", "requests": "off", "questions": []})
    body = GuestFormIn(guests=[entry], agreed=True, signed_name="x")
    try:
        ops_guest_form.build(body, dict(data.get("uploads") or {}), tenant_today(db, stay.tenant_id), only)
    except HTTPException as exc:
        raise HTTPException(status_code=422, detail=str(exc.detail).replace("Guest 1: ", "")) from None
    draft = _draft(form)
    draft[str(n)] = encrypt_credentials(entry.model_dump()).decode()
    data["draft"] = draft
    form.data = data
    db.flush()
    return form


def finish(db: Session, stay: Stay, body: FinishIn) -> tuple[OpsGuestForm, list[str]]:
    """Every traveller is in: send the form. Returns the form and the storage keys of unused photos (deleted by the caller
    after the commit)."""
    form = form_for(db, stay)
    if form is None:
        raise HTTPException(status_code=409, detail="Check-in is not open for this booking. Please message us.")
    draft = _draft(form)
    missing = [i for i in range(party(stay)) if str(i) not in draft]
    if missing:
        word = "traveller" if len(missing) == 1 else "travellers"
        raise HTTPException(status_code=422, detail=f"{len(missing)} {word} still need an ID.")
    guests = [GuestEntryIn.model_validate(_entry(draft[str(i)])) for i in range(party(stay))]
    data = dict(form.data or {})
    data.pop("draft", None)
    form.data = data
    keys = ops_guest_form.submit(db, form, GuestFormIn(guests=guests, **body.model_dump()))
    return form, keys


# ── The indemnity ───────────────────────────────────────────────────────────


def booking_facts(db: Session, stay: Stay) -> list[list[str]]:
    """What the paper is about, frozen with the signature: a later change of dates never rewrites a signed paper."""
    from app.models.property import Property

    unit = db.query(Property.name).filter_by(tenant_id=stay.tenant_id, id=stay.property_id).scalar()
    day = "%d %B %Y"
    return [
        ["Place", unit or "To be confirmed"],
        ["From", stay.check_in.strftime(day).lstrip("0")],
        ["To", stay.check_out.strftime(day).lstrip("0")],
        ["Guests", str(party(stay))],
    ]


def sign(db: Session, link: GuestAddonLink, stay: Stay, cfg: GuestAppConfig, body: SignIn) -> None:
    if not cfg.features.indemnity:
        raise HTTPException(status_code=409, detail="There is nothing to sign.")
    if link.signed_at is not None:
        raise HTTPException(status_code=409, detail="You have already signed. Thank you.")
    if body.sha != guest_app_config.indemnity_sha(cfg):
        raise HTTPException(status_code=409, detail="The words have changed. Please read them again and sign.")
    if not body.agreed:
        raise HTTPException(status_code=422, detail="Please tick the box to agree.")
    if cfg.sign_with == "draw" and not body.signature:
        raise HTTPException(status_code=422, detail="Please sign with your finger.")
    link.signed_at = datetime.now(UTC)
    link.indemnity = {
        "name": body.name.strip(),
        "title": cfg.indemnity_title,
        "booking": booking_facts(db, stay),
        "clauses": [c.model_dump() for c in cfg.indemnity],
        "sha": body.sha,
        "signature": body.signature if cfg.sign_with == "draw" else None,
        "covers": party(stay),
    }
    append_audit(
        db,
        tenant_id=stay.tenant_id,
        actor_user_id=None,
        action="guest_app.indemnity_signed",
        target_type="booking",
        target_id=stay.id,
        payload={"actor": "guest", "sha": body.sha, "covers": party(stay)},
    )
    db.flush()


# ── What is still missing ───────────────────────────────────────────────────


def progress(db: Session, link: GuestAddonLink, stay: Stay, cfg: GuestAppConfig, owed: float, form=None) -> dict:
    """The steps this business asks for: {steps: [{key, done}], done, total}. ``owed`` = the balance on the booking."""
    steps = []
    if cfg.features.checkin:
        rows = people(form, stay)
        ids = sum(1 for p in rows if p["done"])
        steps.append({"key": "ids", "done": ids == len(rows), "count": ids, "of": len(rows)})
    if cfg.features.indemnity:
        steps.append({"key": "sign", "done": link.signed_at is not None})
    if cfg.features.checkin:
        steps.append({"key": "details", "done": bool(form is not None and form.submitted_at)})
    steps.append({"key": "balance", "done": owed <= 0})
    return {"steps": steps, "done": sum(1 for s in steps if s["done"]), "total": len(steps)}


def missing_words(p: dict) -> list[str]:
    """For the reminder and the Arrivals page: "2 IDs", "the indemnity", "the balance"."""
    out = []
    for s in p["steps"]:
        if s["done"]:
            continue
        left = s.get("of", 0) - s.get("count", 0)
        out.append(
            {
                "ids": f"{left} ID" + ("s" if left != 1 else ""),
                "sign": "the indemnity",
                "details": "the guest details",
                "balance": "the balance",
            }[s["key"]]
        )
    # The details are sent right after the last ID: do not name both.
    return [x for x in out if x != "the guest details"] if any(x.endswith(("ID", "IDs")) for x in out) else out
