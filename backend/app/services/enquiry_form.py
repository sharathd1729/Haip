"""A website's "Enquire on WhatsApp" button sends the trip as labelled lines (Name:, Travel date:, Guests:, Occasion:).

They are read straight into the lead, with no AI, so the date is there the moment the message is. A personal WhatsApp chat
is read by no AI unless the owner switches it on, so these dates were simply missing (22 Dec 2026). A message that also
carries a name or phone line is the website's form, so a lead known only as a WhatsApp chat is marked as from the Website.
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta, timezone

import structlog
from sqlalchemy.orm import Session

from app.models.inquiry import Inquiry, InquirySource

log = structlog.get_logger()

_LINE = re.compile(r"^[ \t*•-]*([A-Za-z][A-Za-z .\-]{1,28}?)[ \t*]*:[ \t*]*(\S.*)$", re.MULTILINE)
_LABELS = {
    **dict.fromkeys(("travel date", "travel dates", "date", "dates", "check-in", "check in", "check-in date"), "start"),
    **dict.fromkeys(("check-out", "check out", "check-out date"), "end"),
    **dict.fromkeys(("guests", "number of guests", "no. of guests", "adults", "people", "pax", "travellers"), "guests"),
    "occasion": "occasion",
}
_WHO = ("name", "phone", "mobile")  # a form asks these; nobody types them about themselves in a chat
_IST = timezone(timedelta(hours=5, minutes=30))


def _dates(value: str, sent: date) -> list[date]:
    """ "25 Dec 2026", "Dec 25", "2026-12-25", "25/12/2026" (day first, as written in India). Anything else: nothing."""
    from app.services.ical_event_details import _month
    from app.services.meta_lead_forms_service import _MONTH_WORD, _day_dates

    numeric = [(y, m, d) for y, m, d in re.findall(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", value)]
    numeric += [(y, m, d) for d, m, y in re.findall(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b", value)]
    if numeric:
        out = []
        for y, m, d in numeric:
            try:
                out.append(date(int(y), int(m), int(d)))
            except ValueError:
                pass
        return out
    if any(_month(w) for w in _MONTH_WORD.findall(value)):
        return _day_dates(value, sent)
    return []


def read(text: str | None, sent: date) -> dict:
    """{check_in, check_out, adults, occasion, website: bool} from a form message, or {} when it is not one (fewer than
    two of the trip lines: a single "Date: ..." inside a chat proves nothing)."""
    lines = {}
    who = False
    for label, value in _LINE.findall(text or ""):
        label = " ".join(label.lower().split())
        who = who or label in _WHO
        if label in _LABELS:
            lines.setdefault(_LABELS[label], value.strip())
    if len(lines) < 2:
        return {}
    out: dict = {}
    days = _dates(lines.get("start", ""), sent)
    if days:
        out["check_in"] = days[0].isoformat()
    end = _dates(lines.get("end", ""), sent) or days[1:]
    if end:
        out["check_out"] = end[0].isoformat()
    count = re.match(r"\s*(\d{1,3})\b", lines.get("guests", ""))
    if count:
        out["adults"] = int(count.group(1))
    occasion = lines.get("occasion", "")
    if occasion and not any(c.isdigit() for c in occasion):
        out["occasion"] = occasion[:100]
    if out:
        out["website"] = who
    return out


def apply(
    db: Session, inquiry: Inquiry, text: str | None, sent: datetime | None, *, only_empty: bool = False
) -> list[str]:
    """Write what the form says onto the enquiry; returns the fields written. A field a person typed is never touched
    (_apply_extracted_fields, the same writer the AI reads use). ``only_empty``: an old message never replaces anything."""
    from app.core.audit import append_audit
    from app.workers.tasks.generate_ai_summary import _apply_extracted_fields

    when = sent or datetime.now(UTC)
    if when.tzinfo is None:
        when = when.replace(tzinfo=UTC)
    facts = read(text, when.astimezone(_IST).date())
    if not facts:
        return []
    website = facts.pop("website", False)
    if only_empty:
        facts = {k: v for k, v in facts.items() if getattr(inquiry, k) in (None, "")}
    written = _apply_extracted_fields(inquiry, facts) if facts else []
    if website and inquiry.source == InquirySource.WA_DIRECT:  # an ad or any other known source stays
        inquiry.source = InquirySource.WEBSITE
        written.append("source")
        append_audit(
            db,
            tenant_id=inquiry.tenant_id,
            action="lead.website_form",
            target_type="inquiry",
            target_id=inquiry.id,
            payload={"actor": "system", "source_changed": True},
        )
    return written


def apply_quietly(db: Session, tenant_id: str, inquiry_id: str | None, text: str | None, sent: datetime | None) -> None:
    """apply() for a message that just arrived, in a savepoint: a failure never loses the message."""
    if not inquiry_id or not read(text, date.today()):  # most messages are not a form: no query for them
        return
    try:
        with db.begin_nested():
            inquiry = db.query(Inquiry).filter_by(id=inquiry_id, tenant_id=tenant_id).first()
            if inquiry is not None:
                apply(db, inquiry, text, sent)
            db.flush()
    except Exception as exc:  # noqa: BLE001
        log.warning("enquiry_form_read_failed", inquiry_id=inquiry_id, error=type(exc).__name__)
