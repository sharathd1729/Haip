"""OTA payouts (plan Phase 4): what Airbnb / Booking.com / MakeMyTrip / Agoda actually paid out, with the commission, the
GST on it, TDS (194-O) and TCS each OTA took. Typed in, or read from the OTA's payout CSV / Excel with a column map.

Each payout line names a booking (picked, or matched by the OTA's booking reference in the booking's notes / channel
reference, else by guest name + check-in); a line HAIP cannot tie to a booking is refused, so the books never hold a
commission without its booking. Posting (ledger_posting.ota_payouts) and the real commission replacing the estimated
channel % (accounts_pnl.real_commission) read these rows. A payout is matched to its bank line like any record
(bank_matching, kind ``ota_payout``). Void = left out of both.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.accounts_more import OtaPayout, OtaPayoutLine
from app.models.ledger import LedgerAccount
from app.models.property import Stay
from app.models.tenant import Tenant
from app.services.accounts_pnl import channel_key
from app.services.ledger_service import money

D0 = Decimal(0)


def _stay_ok(db: Session, tenant_id: str, stay_id: str) -> Stay:
    s = db.query(Stay).filter(Stay.id == stay_id, Stay.tenant_id == tenant_id).first()
    if s is None:
        raise HTTPException(status_code=422, detail="One of the bookings is not part of this business.")
    return s


def add(db: Session, tenant: Tenant, actor: str | None, body, today: date, *, source: str = "typed",
        filename: str | None = None) -> OtaPayout:
    if body.payout_date > today:
        raise HTTPException(status_code=422, detail="A payout cannot be dated in the future.")
    if body.account_id:
        led = db.query(LedgerAccount).filter(LedgerAccount.id == body.account_id, LedgerAccount.tenant_id == tenant.id).first()
        if led is None or led.group_key != "bank":
            raise HTTPException(status_code=422, detail="Pick the bank account it was paid into.")
    stays = [ln.stay_id for ln in body.lines]
    if any(not s for s in stays):
        raise HTTPException(status_code=422, detail="Every line needs its booking.")
    if len(set(stays)) != len(stays):
        raise HTTPException(status_code=422, detail="A booking appears twice in this payout.")
    for sid in stays:
        _stay_ok(db, tenant.id, sid)
    already = {
        sid for (sid,) in db.query(OtaPayoutLine.stay_id)
        .join(OtaPayout, OtaPayout.id == OtaPayoutLine.payout_id)
        .filter(OtaPayoutLine.tenant_id == tenant.id, OtaPayout.status == "posted", OtaPayoutLine.stay_id.in_(stays))
    }
    if already:
        raise HTTPException(status_code=409, detail=f"{len(already)} of these bookings are in another payout already.")

    def t(k):
        return sum((money(getattr(ln, k)) for ln in body.lines), D0)

    o = OtaPayout(
        tenant_id=tenant.id, channel=channel_key(body.channel), payout_date=body.payout_date, reference=body.reference,
        gross=t("gross"), commission=t("commission"), commission_gst=t("commission_gst"), tds=t("tds"), tcs=t("tcs"),
        other=money(body.other), net=money(body.net), account_id=body.account_id, source=source, filename=filename,
        note=body.note, created_by=actor,
    )
    db.add(o)
    db.flush()
    for ln in body.lines:
        db.add(OtaPayoutLine(
            tenant_id=tenant.id, payout_id=o.id, stay_id=ln.stay_id, booking_ref=ln.booking_ref, guest=ln.guest,
            gross=money(ln.gross), commission=money(ln.commission), commission_gst=money(ln.commission_gst),
            tds=money(ln.tds), tcs=money(ln.tcs),
        ))
    db.flush()
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.ota_payout_added", target_type="ota_payout",
        target_id=o.id, payload={"channel": o.channel, "net": str(o.net), "lines": len(body.lines), "source": source},
    )
    return o


def get(db: Session, tenant_id: str, payout_id: str) -> OtaPayout:
    o = db.query(OtaPayout).filter(OtaPayout.id == payout_id, OtaPayout.tenant_id == tenant_id).first()
    if o is None:
        raise HTTPException(status_code=404, detail="Payout not found")
    return o


def void(db: Session, tenant: Tenant, actor: str | None, o: OtaPayout, reason: str) -> None:
    from app.services.bank_matching import _taken

    if o.status != "posted":
        raise HTTPException(status_code=409, detail="This payout is void already.")
    if ("ota_payout", o.id) in _taken(db, tenant.id, ("ota_payout",)):
        raise HTTPException(status_code=409, detail="It is matched to a bank line. Undo that match first.")
    o.status = "void"
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.ota_payout_voided", target_type="ota_payout",
        target_id=o.id, payload={"reason": reason[:200]},
    )


def out(db: Session, o: OtaPayout, with_lines: bool = False) -> dict:
    from app.services.bank_matching import _taken

    d = {
        "id": o.id, "channel": o.channel, "payout_date": o.payout_date.isoformat(), "reference": o.reference,
        "gross": float(money(o.gross)), "commission": float(money(o.commission)), "commission_gst": float(money(o.commission_gst)),
        "tds": float(money(o.tds)), "tcs": float(money(o.tcs)), "other": float(money(o.other)), "net": float(money(o.net)),
        "status": o.status, "source": o.source, "filename": o.filename, "note": o.note,
        "lines_count": db.query(OtaPayoutLine).filter(OtaPayoutLine.payout_id == o.id).count(),
        "banked": ("ota_payout", o.id) in _taken(db, o.tenant_id, ("ota_payout",)),
    }
    if with_lines:
        d["lines"] = [
            {"stay_id": ln.stay_id, "booking_ref": ln.booking_ref, "guest": ln.guest, "gross": float(money(ln.gross)),
             "commission": float(money(ln.commission)), "commission_gst": float(money(ln.commission_gst)),
             "tds": float(money(ln.tds)), "tcs": float(money(ln.tcs))}
            for ln in db.query(OtaPayoutLine).filter(OtaPayoutLine.payout_id == o.id)
        ]
    return d


def open_bookings(db: Session, tenant: Tenant, channel: str, around: date) -> list[dict]:
    """Bookings of this channel near the payout (check-in 90 days back to 30 ahead) not in a payout yet: the picker."""
    from datetime import timedelta

    from app.models.guest import Guest

    key = channel_key(channel)
    paid = {
        sid for (sid,) in db.query(OtaPayoutLine.stay_id).join(OtaPayout, OtaPayout.id == OtaPayoutLine.payout_id)
        .filter(OtaPayoutLine.tenant_id == tenant.id, OtaPayout.status == "posted")
    }
    rows = (
        db.query(Stay, Guest.name)
        .outerjoin(Guest, Guest.id == Stay.guest_id)
        .filter(Stay.tenant_id == tenant.id, Stay.status != "cancelled",
                Stay.check_in.between(around - timedelta(days=90), around + timedelta(days=30)))
        .order_by(Stay.check_in.desc())
        .limit(300)
        .all()
    )
    return [
        {"stay_id": s.id, "guest": name, "check_in": s.check_in.isoformat(), "total": float(money(s.total_amount or 0)),
         "channel": channel_key(s.channel_source)}
        for s, name in rows
        if s.id not in paid and channel_key(s.channel_source) == key
    ]


_GUESS = {  # words in an OTA payout file's headings, checked in this order (the first heading that fits wins)
    "booking_ref": ("confirmation", "reservation", "booking id", "booking number", "booking ref", "reference"),
    "guest": ("guest", "name"),
    "check_in": ("check-in", "check in", "checkin", "arrival", "start date"),
    "commission_gst": ("gst on commission", "commission gst", "gst on fee", "igst", "tax on commission", "gst"),
    "commission": ("commission", "host fee", "service fee", "fee"),
    "tds": ("tds", "194-o", "194o"),
    "tcs": ("tcs",),
    "gross": ("gross", "booking amount", "total amount", "amount", "total", "earnings"),
}


def guess_columns(header: list[str]) -> dict:
    out, used = {}, set()
    for key, words in _GUESS.items():
        for w in words:
            h = next((h for h in header if h not in used and w in h.lower()), None)
            if h:
                out[key] = h
                used.add(h)
                break
    return out


def read_file(db: Session, tenant: Tenant, raw: bytes, filename: str, columns, channel: str, around: date) -> dict:
    """The OTA's payout file -> lines with the booking each one ties to (by booking reference in the booking's notes,
    else guest name + check-in), for the person to check before saving."""
    from app.services.bank_import import _day, _money, _rows

    rows = _rows(raw, filename)
    if not rows:
        raise HTTPException(status_code=422, detail="That file is empty.")
    header = [str(h).strip() for h in rows[0]]
    if not columns.gross:  # first look at the file: its headings and HAIP's guess of which is which
        return {"headers": header, "guess": guess_columns(header), "lines": [], "unmatched": 0, "bookings": []}
    want = columns.model_dump()
    idx = {}
    for k, h in want.items():
        if h:
            if h not in header:
                raise HTTPException(status_code=422, detail=f"The file has no column “{h}”.")
            idx[k] = header.index(h)
    cands = open_bookings(db, tenant, channel, around)
    notes = {  # the OTA's booking reference is in the booking's staff notes (calendar import) or its PMS id
        sid: f"{n or ''} {h or ''}".lower()
        for sid, n, h in db.query(Stay.id, Stay.internal_notes, Stay.hostaway_booking_id)
        .filter(Stay.tenant_id == tenant.id, Stay.id.in_([c["stay_id"] for c in cands] or [""]))
    }
    lines, unmatched = [], 0

    def cell(r, k):
        i = idx.get(k)
        return str(r[i]).strip() if i is not None and i < len(r) else ""

    for r in rows[1:]:
        gross = _money(cell(r, "gross"))
        if not gross:
            continue
        ref, guest = cell(r, "booking_ref"), cell(r, "guest")
        ci = _day(cell(r, "check_in")) if "check_in" in idx else None
        hit = None
        if ref:
            hit = next((c for c in cands if ref.lower() in notes.get(c["stay_id"], "")), None)
        if hit is None and guest:
            g = guest.lower().split()[0] if guest.split() else ""
            hit = next((c for c in cands if g and (c["guest"] or "").lower().startswith(g)
                        and (ci is None or c["check_in"] == ci.isoformat())), None)
        unmatched += hit is None
        lines.append({
            "stay_id": hit["stay_id"] if hit else None, "booking_ref": ref or None, "guest": guest or None,
            "check_in": ci.isoformat() if ci else None, "gross": float(abs(gross)),
            **{k: float(abs(_money(cell(r, k)) or 0)) for k in ("commission", "commission_gst", "tds", "tcs")},
        })
    if not lines:
        raise HTTPException(status_code=422, detail="No payout lines were found in that file.")
    return {"headers": header, "lines": lines[:300], "unmatched": unmatched, "bookings": cands}
