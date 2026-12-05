"""To call back (Inbox Calls tab, Dec 2026): missed calls plus calls where the guest asked to be called back, each with
Called back / Not yet.

Called back = a CONNECTED call with the same guest within 24 hours after it, in either direction: an outbound call the
guest picked up, or the guest calling again and someone answering. A missed call already linked to its callback
(call_ingest._link_recovered_call, Call.recovered_by_call_id) counts too. "Connected" uses call_status_service, the one
answered/unanswered rule, so this never disagrees with the Missed / Answered labels elsewhere.

Status is worked out in Python for the candidate rows (a few hundred at most in a 7-day window) because "answered" for
an outbound call depends on disposition fields with a precedence chain that has no SQL twin.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from app.models.call import Call
from app.services import call_status_service

WINDOW = timedelta(hours=24)
# shortcut: status is computed for at most this many due calls per request; enough for a 7-day window
CANDIDATE_CAP = 500


def _disp(value) -> str:
    return str(getattr(value, "value", value) or "").strip().lower()


def asked_callback(call) -> bool:
    """The guest asked to be called back: a person's outcome wins over the AI's (same precedence as the call list)."""
    human = _disp(call.human_disposition)
    return (human or _disp(call.ai_disposition)) == "callback"


def due_filter():
    """SQL: a missed inbound call, or any call whose outcome is "callback", that nobody dismissed."""
    human = func.lower(func.coalesce(Call.human_disposition, ""))
    ai = func.lower(func.coalesce(Call.ai_disposition, ""))
    return and_(
        Call.callback_dismissed_at.is_(None),
        or_(call_status_service.missed_call_sql_filter(), human == "callback", and_(human == "", ai == "callback")),
    )


def is_connected(call) -> bool:
    """A person and the guest actually spoke on this call."""
    return call_status_service.is_answered_call(call) or (
        _disp(call.direction) == "outbound" and not call_status_service.is_unanswered_outbound(call)
    )


def _number(call) -> str:
    """The guest's side of the call (outbound calls dial FROM our number TO the guest)."""
    return (call.to_number if _disp(call.direction) == "outbound" else call.from_number) or ""


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def called_back_at(db: Session, tenant_id: str, calls: Iterable[Call]) -> dict[str, datetime | None]:
    """{call_id: when it was called back, or None (not yet)} for these due calls. Two queries, whatever the count."""
    calls = [c for c in calls if c.created_at]
    if not calls:
        return {}
    guest_ids = {c.guest_id for c in calls if c.guest_id}
    numbers = {_number(c) for c in calls if not c.guest_id and _number(c)}
    start = min(_aware(c.created_at) for c in calls)
    end = max(_aware(c.created_at) for c in calls) + WINDOW
    match = []
    if guest_ids:
        match.append(Call.guest_id.in_(guest_ids))
    if numbers:
        match += [Call.from_number.in_(numbers), Call.to_number.in_(numbers)]
    later = (
        db.query(Call)
        .filter(Call.tenant_id == tenant_id, or_(*match), Call.created_at > start, Call.created_at <= end)
        .order_by(Call.created_at)
        .all()
        if match
        else []
    )
    by_key: dict[str, list[Call]] = {}
    for other in later:
        if not is_connected(other):
            continue
        for key in {other.guest_id, _number(other)} - {None, ""}:
            by_key.setdefault(key, []).append(other)

    recovered_ids = {c.recovered_by_call_id for c in calls if c.recovered_by_call_id}
    recovered_at = (
        dict(db.query(Call.id, Call.created_at).filter(Call.tenant_id == tenant_id, Call.id.in_(recovered_ids)).all())
        if recovered_ids
        else {}
    )

    out: dict[str, datetime | None] = {}
    for c in calls:
        at = _aware(c.created_at)
        hit = next(
            (
                o
                for o in by_key.get(c.guest_id or _number(c), [])
                if o.id != c.id and at < _aware(o.created_at) <= at + WINDOW
            ),
            None,
        )
        when = _aware(hit.created_at) if hit else None
        if when is None and c.recovered_by_call_id:
            when = _aware(recovered_at.get(c.recovered_by_call_id)) or at
        out[c.id] = when
    return out
