"""Daily "checked out, still owes" sweep (beat ``payments.checked_out_owing``, Bookings > Collections).

For every booking whose trip has ended (checked out, or confirmed with a check-out before today) in the last LOOKBACK_DAYS
and that still owes money (stay charge + add-ons - payments + refunds > 0, never the security deposit), ONE task is made:
"Collect the balance: <guest>, <unit>, out <date>". The task carries the guest and the lead (so it lists on the lead and the
guest) and goes to the lead's owner when there is one. Once per booking, ever: the title is the dedupe key (the
ical_booking_service pattern), and a task someone already closed is never made again (they handled it or wrote it off).

OTA bookings are left out: the OTA collects the money, so HAIP never shows them as owing (calendar moneyDue, same rule).
Pre-arrival collection is not this sweep's job: balance_reminder_service sends the Razorpay link before the trip.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import structlog
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session, joinedload

from app.models.property import Stay
from app.models.task import Task
from app.services import booking_service as bsvc

log = structlog.get_logger()

# shortcut: only trips that ended in the last 30 days, so the first run does not flood My day with old imported bookings;
# widen (or add a one-off backfill) if an owner wants older balances chased too.
LOOKBACK_DAYS = 30
KIND = "collect"
OTA_CHANNELS = ("airbnb", "booking", "booking.com", "vrbo", "expedia", "makemytrip", "hostaway", "retalwise", "rentalwise")


def task_title(stay: Stay) -> str:
    guest = (stay.guest.name if stay.guest else None) or "Guest"
    unit = stay.property.name if stay.property else "no unit"
    return f"Collect the balance: {guest}, {unit}, out {stay.check_out.strftime('%d %b %Y')}"[:255]


def sweep_tenant(db: Session, tenant_id: str, today: date) -> dict:
    """Make the missing tasks for one tenant. Returns {"checked": n, "created": n}. The caller commits."""
    from app.models.inquiry import Inquiry

    ended = or_(Stay.status == "checked_out", and_(Stay.status == "confirmed", Stay.check_out < today))
    stays = (db.query(Stay).options(joinedload(Stay.guest), joinedload(Stay.property))
             .filter(Stay.tenant_id == tenant_id, ended, Stay.check_out >= today - timedelta(days=LOOKBACK_DAYS),
                     Stay.check_out <= today,
                     or_(Stay.channel_source.is_(None), func.lower(Stay.channel_source).notin_(OTA_CHANNELS)))
             .all())
    fins = bsvc.financials_for(db, tenant_id, stays)
    owing = [s for s in stays if fins[s.id]["outstanding"] > 0.005]
    if not owing:
        return {"checked": len(stays), "created": 0}

    titles = {s.id: task_title(s) for s in owing}
    have = {t for (t,) in db.query(Task.title).filter(Task.tenant_id == tenant_id, Task.kind == KIND,
                                                       Task.title.in_(list(set(titles.values())))).all()}
    owners = dict(db.query(Inquiry.id, Inquiry.assigned_to).filter(
        Inquiry.tenant_id == tenant_id, Inquiry.id.in_([s.inquiry_id for s in owing if s.inquiry_id])).all()) \
        if any(s.inquiry_id for s in owing) else {}
    due = datetime(today.year, today.month, today.day, tzinfo=timezone.utc)
    created = 0
    for s in owing:
        if titles[s.id] in have:
            continue
        db.add(Task(tenant_id=tenant_id, title=titles[s.id], priority="high", kind=KIND, due_date=due,
                    guest_id=s.guest_id, inquiry_id=s.inquiry_id, assigned_to=owners.get(s.inquiry_id)))
        have.add(titles[s.id])
        created += 1
    if created:
        log.info("checked_out_owing_tasks_created", tenant_id=tenant_id, created=created)
    return {"checked": len(stays), "created": created}
