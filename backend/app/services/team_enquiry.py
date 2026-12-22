"""An enquiry a teammate posts in a marked group, or forwards to the paired phone, becomes a lead for the number in it.

No AI: number, name, guests and dates are read by rule, and the post itself is kept on the lead for whatever the rules miss.
A group counts only when a person marked it (chat label "Enquiries"); the teammate who posted never becomes the lead.
"""

import re
from datetime import UTC, date, datetime, timedelta

import structlog
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.database import set_tenant_context
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquirySource, InquiryStage
from app.services import enquiry_form, identity_service, lead_check, phone_identity, team_numbers

log = structlog.get_logger()
LABEL = "enquiries"
_ENQUIRY = re.compile(r"enquir|inquir|\bpax\b|\bguests?\b|\badults?\b|travel date", re.I)
_MENTION = re.compile(r"@\d+")
_NUMBER = r"\+?\d[\d \-]{8,}\d"
_NAMES = (
    re.compile(r"(?im)^\W*name\b\W*?[ \t]+([^\n]{2,40}?)\W*$"),  # a forwarded website form
    re.compile(rf"[—–-][ \t]*([^\n(,—–]{{2,40}}?)[ \t]*\([ \t]*{_NUMBER}"),  # "— Asha (98…)"
    re.compile(
        rf"{_NUMBER}[ \t]*[,\-—–]?[ \t]*([^\W\d_][^\d,/\n(|]{{1,30}}?)[ \t]*(?=[,/\n(|]|$)", re.M
    ),  # "98… Asha, 2 pax"
)
_NOT_NAMES = re.compile(r"customer|enquir|inquir|caravan|villa|room|please|\bpax\b|guest|booking", re.I)
_PAX = re.compile(r"(\d{1,3})(?:[ \t]*(?:to|-)[ \t]*(\d{1,3}))?[ \t]*(?:pax|guests?|adults?|people|members)\b", re.I)
_MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
_DAY = r"(\d{1,2})(?:[ \t]*(?:st|nd|rd|th))?"
_DATE = re.compile(
    rf"\b{_DAY}(?:[ \t]*(?:-|–|to|&|and)[ \t]*{_DAY})?[ \t]*(?:of[ \t]+)?({'|'.join(_MONTHS)})[a-z]*(?:[ \t,]*(20\d\d))?",
    re.I,
)
_WEEKDAYS = ["mon", "tues", "wednes", "thurs", "fri", "satur", "sun"]
_WD = f"({'|'.join(_WEEKDAYS)})day"
_THIS = re.compile(rf"\bthis[ \t]+{_WD}(?:[ \t]*(?:to|-|–)[ \t]*{_WD})?", re.I)


def marked(labels: list | None) -> bool:
    return any(str(x).strip().lower() == LABEL for x in labels or [])


def _dates(text: str, sent: date) -> tuple[date | None, date | None]:
    """ "26th-28th dec", "5 Dec 2026", "this friday to sunday". Anything vaguer stays only in the note."""
    m = _DATE.search(text)
    if m:
        first, last, month, year = m.groups()
        month_no = _MONTHS.index(month.lower()) + 1

        def on(day: str | None) -> date | None:
            if not day:
                return None
            try:
                d = date(int(year or sent.year), month_no, int(day))
                return d if year or d >= sent else d.replace(year=d.year + 1)
            except ValueError:
                return None

        return on(first), on(last)
    m = _THIS.search(text)
    if m:
        start = sent + timedelta(days=(_WEEKDAYS.index(m.group(1).lower()) - sent.weekday()) % 7)
        if not m.group(2):
            return start, None
        return start, start + timedelta(days=(_WEEKDAYS.index(m.group(2).lower()) - start.weekday()) % 7)
    return None, None


def read(db: Session, tenant_id: str, text: str | None, sent: datetime) -> dict:
    """{phone, name, check_in, check_out, adults, website, note} or {} when the post is not one guest's enquiry."""
    body = _MENTION.sub("", text or "")
    if not _ENQUIRY.search(body):
        return {}
    region = phone_identity.region_for_tenant(db, tenant_id)
    numbers = [n for n in phone_identity.find_phones(body, region) if not team_numbers.match(db, tenant_id, n)]
    if len(numbers) != 1:  # none, or several and no way to tell which is the guest's
        return {}
    name = None
    for pattern in _NAMES:
        found = pattern.search(body)
        if found and not _NOT_NAMES.search(found.group(1)):
            name = found.group(1).strip(" *_.")[:120] or None
            break
    day = (sent if sent.tzinfo else sent.replace(tzinfo=UTC)).astimezone(enquiry_form._IST).date()
    form = enquiry_form.read(body, day)
    check_in, check_out = _dates(body, day)
    pax = _PAX.search(body)
    note = " / ".join(x.strip(" ,") for x in re.sub(_NUMBER, "", body).splitlines() if x.strip(" ,"))
    return {
        "phone": numbers[0],
        "name": name,
        "check_in": form.get("check_in") or (check_in.isoformat() if check_in else None),
        "check_out": form.get("check_out") or (check_out.isoformat() if check_out else None),
        "adults": form.get("adults") or (max(int(n) for n in pax.groups() if n) if pax else None),
        "website": bool(form.get("website")),
        "note": f"Team note: {note}"[:500],
    }


def known(db: Session, tenant_id: str, guest_id: str, sent: datetime) -> Inquiry | None:
    """The lead this post is about, if the person has one: an open one, or any made around or after the post."""
    closed = [InquiryStage.BOOKED, InquiryStage.LOST, InquiryStage.GHOSTED]
    return (
        db.query(Inquiry)
        .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == guest_id)
        .filter(~Inquiry.stage.in_(closed) | (Inquiry.created_at >= sent - timedelta(days=14)))
        .order_by(Inquiry.created_at.desc())
        .first()
    )


def apply(db: Session, tenant_id: str, text: str | None, sent: datetime | None) -> str | None:
    """ "added", "known" (nothing new made; empty fields are filled) or None when the post is no enquiry. No commit."""
    from app.services import inquiry_service

    sent = sent or datetime.now(UTC)
    facts = read(db, tenant_id, text, sent)
    if not facts:
        return None
    guest_id, _ = identity_service.resolve_person_by_phone(
        db, tenant_id, facts["phone"], name=facts["name"], source="team_enquiry"
    )
    db.flush()
    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
    if facts["name"] and (guest.name or "").strip() in ("", "Unknown", "Unknown Guest", facts["phone"]):
        guest.name = facts["name"]
    if guest.lead_hold:  # a teammate says they asked: that is a person's word, it counts at once
        lead_check.release(guest, sent, "team")
    inquiry = known(db, tenant_id, guest_id, sent)
    created = inquiry is None
    if created:
        inquiry = inquiry_service.create_lead_for_guest(
            db,
            tenant_id,
            guest_id,
            source=InquirySource.WEBSITE if facts["website"] else InquirySource.PHONE,
            has_phone=True,
            commit=False,
        )
        inquiry.created_at = sent  # dated when it was posted, so catching up on old posts raises no "new lead" flood
    for field, value in (
        ("check_in", facts["check_in"]),
        ("check_out", facts["check_out"]),
        ("adults", facts["adults"]),
        ("special_requests", facts["note"]),
    ):
        if value and getattr(inquiry, field) in (None, ""):
            setattr(inquiry, field, value)
    if created:
        append_audit(
            db,
            tenant_id=tenant_id,
            action="lead.team_enquiry",
            target_type="inquiry",
            target_id=inquiry.id,
            payload={"actor": "system"},
        )
    db.flush()
    return "added" if created else "known"


def apply_quietly(db: Session, tenant_id: str, text: str | None, sent: datetime | None) -> None:
    """apply() for a message that just arrived. Creating a person commits, so no savepoint can wrap it: the message is
    saved first and a failure undoes only what came after."""
    if not text or not _ENQUIRY.search(text):  # most messages are not one: no query for them
        return
    db.commit()
    set_tenant_context(db, tenant_id)
    try:
        apply(db, tenant_id, text, sent)
        db.commit()
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        log.warning("team_enquiry_failed", tenant_id=tenant_id, error=str(exc)[:200])
