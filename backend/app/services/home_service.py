"""Home (owner, 22 Dec 2026, canvas boards "Home", "HomeAgent", "HomePhone"): the day in one read. GET /dashboard/home.

Everything comes from the shared definitions, so Home cannot disagree with the reports: leads / valid / attended / sources /
each day from lead_source_daily (the Leads report), what to do first from the ONE work queue (work_queue_service), bookings
from kpi_metrics.booked_value. A salesperson (no reports.scope.all) sees their own leads, queue, quotes and bookings.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.models.call import Call
from app.models.conversation import Conversation, Message, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import Inquiry, InquiryStage
from app.models.inquiry_360 import InquiryQuote
from app.models.property import Stay
from app.models.user import User
from app.services import kpi_metrics, lead_source_daily, work_queue_service
from app.services.contact_types import real_lead_sql
from app.services.date_presets import ist_range_to_utc
from app.services.lead_task_closer import stage_sets

FIRST = 4
QUOTE_DAYS = 60  # older unanswered quotes are dead, not waiting
REPLY_TARGET_MINUTES = work_queue_service.SLA_MINUTES["new_lead"][0]


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _closed(db: Session, tenant_id: str) -> set[str]:
    won, closed = stage_sets(db, tenant_id)
    return won | closed


def _open_leads(db: Session, tenant_id: str, owner: str | None) -> set[str]:
    """People (usable phone) with an enquiry that is not Sold, Lost, Unsuitable or marketing."""
    lead_ids = select(Guest.id).where(
        Guest.tenant_id == tenant_id, Guest.lead_identified_at.isnot(None), Guest.is_deleted.is_(False)
    )
    q = db.query(Inquiry.guest_id).filter(
        Inquiry.tenant_id == tenant_id,
        *real_lead_sql(tenant_id),
        Inquiry.guest_id.in_(lead_ids),
        Inquiry.folded_into_id.is_(None),
        or_(
            Inquiry.stage_id.notin_(_closed(db, tenant_id)),
            and_(  # an older enquiry still on the legacy stage
                Inquiry.stage_id.is_(None),
                or_(
                    Inquiry.stage.is_(None),
                    Inquiry.stage.notin_([InquiryStage.LOST, InquiryStage.GHOSTED, InquiryStage.BOOKED]),
                ),
            ),
        ),
    )
    if owner:
        q = q.filter(Inquiry.assigned_to == owner)
    return {g for (g,) in q.distinct()}


def quotes_waiting(db: Session, tenant_id: str, open_guests: set[str], now: datetime) -> dict:
    """Open leads sent a quote they have not answered (no message or answered call from them since), and the middle wait."""
    from app.services.call_lead_check import answered

    if not open_guests:
        return {"count": 0, "median_days": None}
    since = now - timedelta(days=QUOTE_DAYS)
    latest: dict[str, datetime] = {}
    for guest_id, at in (
        db.query(Inquiry.guest_id, InquiryQuote.shared_at)
        .join(InquiryQuote, InquiryQuote.inquiry_id == Inquiry.id)
        .filter(InquiryQuote.tenant_id == tenant_id, Inquiry.tenant_id == tenant_id, InquiryQuote.shared_at >= since)
    ):
        if guest_id in open_guests and (guest_id not in latest or _aware(at) > latest[guest_id]):
            latest[guest_id] = _aware(at)
    if not latest:
        return {"count": 0, "median_days": None}
    ids = list(latest)
    replied = {
        g
        for g, at in db.query(Conversation.guest_id, func.max(Message.created_at))
        .join(Message, Message.conversation_id == Conversation.id)
        .filter(
            Conversation.tenant_id == tenant_id,
            Message.tenant_id == tenant_id,
            Conversation.guest_id.in_(ids),
            Message.direction == MessageDirection.INBOUND,
        )
        .group_by(Conversation.guest_id)
        if at is not None and _aware(at) > latest[g]
    }
    for c in db.query(Call).filter(Call.tenant_id == tenant_id, Call.guest_id.in_(ids), Call.created_at >= since):
        if _aware(c.created_at) > latest[c.guest_id] and answered(c):
            replied.add(c.guest_id)
    waits = sorted((now - at).days for g, at in latest.items() if g not in replied)
    return {"count": len(waits), "median_days": waits[len(waits) // 2] if waits else None}


def _booked(db: Session, tenant_id: str, d_from: date, d_to: date, owner: str | None, money: bool) -> dict:
    """Bookings made in the period (stays.booked_value, D-24); a salesperson's = bookings from their enquiries."""
    start, end, _, _ = ist_range_to_utc(d_from.isoformat(), d_to.isoformat())
    extra = (
        [Stay.inquiry_id.in_(select(Inquiry.id).where(Inquiry.tenant_id == tenant_id, Inquiry.assigned_to == owner))]
        if owner
        else []
    )
    rows = kpi_metrics.booked_value_rows(db, tenant_id, start, end, extra_filters=extra)
    return {"count": len(rows), "value": round(sum(r["rental"] + r["add_ons"] for r in rows), 2) if money else None}


def _my_month(db: Session, tenant_id: str, people: list[dict]) -> dict:
    """A salesperson's leads this month: unsuitable, invalid, valid (of which lost, still open, converted)."""
    from app.models.pipeline_stage import PipelineStage

    stages = {s.id: s for s in db.query(PipelineStage).filter(PipelineStage.tenant_id == tenant_id)}
    out = {"leads": len(people), "unsuitable": 0, "invalid": 0, "valid": 0, "lost": 0, "open": 0, "converted": 0}
    ids = [r["card"].id for r in people if r["card"] is not None]
    stage_of = (
        dict(db.query(Inquiry.id, Inquiry.stage_id).filter(Inquiry.tenant_id == tenant_id, Inquiry.id.in_(ids)))
        if ids
        else {}
    )
    for r in people:
        s = stages.get(stage_of.get(r["card"].id)) if r["card"] is not None else None
        if s is not None and s.key == "unsuitable":
            out["unsuitable"] += 1
        elif not r["valid"]:
            out["invalid"] += 1
        else:
            out["valid"] += 1
            out[
                "converted"
                if s is not None and s.is_closed_won
                else "lost"
                if s is not None and s.is_closed_lost
                else "open"
            ] += 1
    return out


def build(db: Session, tenant, user: User, d_from: date, d_to: date, today: date, *, wide: bool, money: bool) -> dict:
    owner = None if wide else user.id
    summary = lead_source_daily.summary(db, tenant, d_from, d_to, only_owner=owner)
    queue = work_queue_service.build(db, tenant, owner, with_touch=False)
    open_guests = _open_leads(db, tenant.id, owner)
    now = datetime.now(UTC)
    quotes = quotes_waiting(db, tenant.id, open_guests, now)
    month = today.replace(day=1)
    month_booked = _booked(db, tenant.id, month, today, owner, money)
    new_waiting = queue["counts"].get("new_lead", 0)
    names = dict(db.query(User.id, User.name).filter(User.tenant_id == tenant.id))
    seen: set = set()  # one row a person: someone who wrote on two channels is listed once
    first = [i for i in queue["items"] if not (i["guest_id"] in seen or (i["guest_id"] and seen.add(i["guest_id"])))]
    out = {
        "scope": "workspace" if wide else "own",
        "name": (user.name or "").split(" ")[0],
        "summary": summary,
        "first": first[:FIRST],
        "first_total": queue["people_waiting"],
        "missed_calls": queue["counts"].get("callback", 0),
        "quotes": quotes,
        "booked": _booked(db, tenant.id, d_from, d_to, owner, money),
        "reply_target_minutes": REPLY_TARGET_MINUTES,
        "attending": [
            {"name": names.get(o["owner_id"]) or "Nobody owns these", "leads": o["leads"], "attended": o["attended"]}
            for o in summary["by_owner"]
        ]
        if wide
        else [],
        "stages": {
            "new": new_waiting,
            "talks": max(0, len(open_guests) - new_waiting - quotes["count"]),
            "quoted": quotes["count"],
            "booked": month_booked["count"],
        },
        "month_booked": month_booked,
        "ads": [],
        "my_month": None,
    }
    if wide:
        out["ads"] = lead_source_daily.build(db, tenant, month, today)["by_ad"][:3]
    else:
        start = month
        mine = [
            r
            for r in lead_source_daily.rows(db, tenant, start, today)
            if r["card"] is not None and r["card"].assigned_to == user.id
        ]
        out["my_month"] = {**_my_month(db, tenant.id, mine), "days": today.day}
        _, _, a, b = ist_range_to_utc(month.isoformat(), today.isoformat())
        out["quotes_sent_month"] = (
            db.query(func.count(InquiryQuote.id))
            .join(Inquiry, Inquiry.id == InquiryQuote.inquiry_id)
            .filter(
                InquiryQuote.tenant_id == tenant.id,
                Inquiry.assigned_to == user.id,
                InquiryQuote.shared_at >= a,
                InquiryQuote.shared_at <= b,
            )
            .scalar()
        ) or 0
    return out
