"""The Operations screens that are new with the guest app: who is on duty, arrivals and what is missing, extras to deliver,
who gets alerted, and how the team did. Live requests are ops_requests.board; the older ops pages keep their own services.

Amounts are only in the answer when the caller may see bookings (``money``).
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.guest_addons import GuestAddonLink, GuestAddonOrder
from app.models.ops import EscalationChain, OpsAlertSend, OpsItem, StaffDuty, StaffProfile
from app.models.ops_files import OpsFile
from app.models.ops_fleet import OpsGuestForm
from app.models.property import Property, Stay
from app.models.push_subscription import PushSubscription
from app.models.tenant import Tenant
from app.schemas.guest_app import EMERGENCY, AlertRuleIn, RequestType
from app.services import booking_service as bsvc
from app.services import (
    guest_app,
    guest_app_config,
    guest_checkin,
    media_storage,
    ops_requests,
    roster_service,
    staff_app,
)
from app.services import ops_escalation_service as esc
from app.services.booking_agenda_service import tenant_today
from app.services.guest_ops_tickets import LIVE


def _units(db: Session, tenant_id: str) -> dict[str, Property]:
    return {p.id: p for p in db.query(Property).filter(Property.tenant_id == tenant_id)}


# ── The team, right now ─────────────────────────────────────────────────────


def team_now(db: Session, tenant_id: str, now: datetime | None = None) -> list[dict]:
    """Everyone on shift now (everyone, when no shifts are set): what they do, whether they can be alerted, what they hold."""
    staff = db.query(StaffProfile).filter_by(tenant_id=tenant_id, active=True).order_by(StaffProfile.name).all()
    duties: dict[str, set[str]] = {}
    for sid, duty in db.query(StaffDuty.staff_id, StaffDuty.duty).filter_by(tenant_id=tenant_id):
        duties.setdefault(sid, set()).add(duty)
    on = {
        s.id
        for duty in {d for v in duties.values() for d in v}
        for s in roster_service.on_shift(db, tenant_id, duty, None, now)
    }
    jobs: dict[str, int] = {}
    for (sid,) in db.query(OpsItem.acknowledged_by_staff_id).filter(
        OpsItem.tenant_id == tenant_id, OpsItem.status == "acknowledged", OpsItem.acknowledged_by_staff_id.isnot(None)
    ):
        jobs[sid] = jobs.get(sid, 0) + 1
    silent = _no_reply(db, tenant_id, now or datetime.now(UTC))
    ids = [f"staff:{s.id}" for s in staff]
    push = {u for (u,) in db.query(PushSubscription.user_id).filter(PushSubscription.user_id.in_(ids))} if ids else set()
    out = []
    for s in staff:
        if on and s.id not in on:
            continue
        reach = bool(s.whatsapp_opt_in_at) or f"staff:{s.id}" in push or bool(s.user_id)
        out.append(
            {
                "id": s.id,
                "name": s.name,
                "duties": sorted(duties.get(s.id, ())),
                "jobs": jobs.get(s.id, 0),
                "can_alert": reach,
                "no_reply_minutes": silent.get(s.id),
            }
        )
    return out


def _no_reply(db: Session, tenant_id: str, now: datetime) -> dict[str, int]:
    """Staff who were alerted for a request that is still open, did not answer, and are past its time: minutes since."""
    rows = (
        db.query(OpsAlertSend.staff_id, OpsAlertSend.created_at)
        .join(OpsItem, OpsItem.id == OpsAlertSend.item_id)
        .filter(
            OpsAlertSend.tenant_id == tenant_id,
            OpsAlertSend.staff_id.isnot(None),
            OpsAlertSend.response.is_(None),
            OpsAlertSend.status != "skipped",
            OpsItem.status == "open",
            (OpsItem.current_step > OpsAlertSend.step) | (OpsItem.ack_due_at < now),
        )
    )
    out: dict[str, int] = {}
    for sid, at in rows:
        out[sid] = max(out.get(sid, 0), int((now - esc._aware(at)).total_seconds() // 60))
    return out


def coming_up(db: Session, tenant_id: str, today: date) -> list[dict]:
    """The rest of today: arrivals, returns and extras with a ready-by time, in time order."""
    units, out = _units(db, tenant_id), []
    q = db.query(Stay).filter(Stay.tenant_id == tenant_id, Stay.status != "cancelled")
    for s in q.filter((Stay.check_in == today) | (Stay.check_out == today)).limit(100):
        unit = units[s.property_id].name if s.property_id in units else "Booking"
        who = ops_requests.first(s.guest.name if s.guest else None) or "The guest"
        if s.check_in == today:
            out.append({"time": s.check_in_time, "text": f"{who} arrives, {unit}"})
        if s.check_out == today:
            out.append({"time": s.check_out_time, "text": f"{who} leaves, {unit}"})
    for o in extras_rows(db, tenant_id, today, today):
        out.append({"time": o["ready_time"], "text": f"{o['names']}, {o['unit']}"})
    return sorted(out, key=lambda x: x["time"] or "99")


# ── Arrivals ────────────────────────────────────────────────────────────────


def arrivals(db: Session, tenant: Tenant, money: bool, days: int = 14) -> dict:
    cfg, today = guest_app_config.get(tenant), tenant_today(db, tenant.id)
    units = _units(db, tenant.id)
    stays = (
        db.query(Stay)
        .filter(
            Stay.tenant_id == tenant.id,
            Stay.status.notin_(("cancelled", "checked_out")),
            Stay.check_in <= today + timedelta(days=days),
            Stay.check_out >= today,
        )
        .order_by(Stay.check_in, Stay.check_in_time)
        .limit(200)
        .all()
    )
    ids = [s.id for s in stays]
    links = {x.stay_id: x for x in db.query(GuestAddonLink).filter(GuestAddonLink.stay_id.in_(ids or ["-"]))}
    files = {f.stay_id: f for f in db.query(OpsFile).filter(OpsFile.stay_id.in_(ids or ["-"]))}
    forms = {
        x.file_id: x
        for x in db.query(OpsGuestForm).filter(OpsGuestForm.file_id.in_([f.id for f in files.values()] or ["-"]))
    }
    fin = bsvc.financials_for(db, tenant.id, stays)
    paid: dict[str, list[str]] = {}
    for o in db.query(GuestAddonOrder).filter(
        GuestAddonOrder.stay_id.in_(ids or ["-"]), GuestAddonOrder.status == "paid"
    ):
        if not o.refund_status:
            paid.setdefault(o.stay_id, []).extend(x["name"] for x in o.items)
    live: dict[str, int] = {}
    for (sid,) in db.query(OpsItem.stay_id).filter(
        OpsItem.tenant_id == tenant.id,
        OpsItem.stay_id.in_(ids or ["-"]),
        OpsItem.source.in_(("guest_app", "guest_chat")),
        OpsItem.status.in_(LIVE),
    ):
        live[sid] = live.get(sid, 0) + 1
    now_here, coming = [], []
    for s in stays:
        f = files.get(s.id)
        unit = units.get(s.property_id)
        row = {
            "stay_id": s.id,
            "property_id": s.property_id,
            "file_id": f.id if f else None,
            "guest": s.guest.name if s.guest else None,
            "guests": guest_checkin.party(s),
            "unit": unit.name if unit else None,
            "check_in": s.check_in.isoformat(),
            "check_out": s.check_out.isoformat(),
            "check_in_time": s.check_in_time,
            "check_out_time": s.check_out_time,
            "open_requests": live.get(s.id, 0),
        }
        if guest_app.phase(db, s, f) == "now" or (s.check_in < today):
            own = guest_app.cover(cfg.model_copy(update={"cover_key": None}), unit)
            now_here.append({**row, "photo": own or guest_app.cover(cfg, None)})
            continue
        link = links.get(s.id)
        owed = fin[s.id]["outstanding"]
        # No link yet = nothing signed; progress() only reads the link's signature.
        p = guest_checkin.progress(db, link or GuestAddonLink(), s, cfg, owed, forms.get(f.id) if f else None)
        steps = {x["key"]: x for x in p["steps"]}
        coming.append(
            {
                **row,
                "ids": [steps["ids"]["count"], steps["ids"]["of"]] if "ids" in steps else None,
                "signed": steps["sign"]["done"] if "sign" in steps else None,
                "owed": owed if money else None,
                "balance_done": steps["balance"]["done"],
                "extras": paid.get(s.id, []),
                "opened": bool(link and link.opened_at),
                "missing": guest_checkin.missing_words(p),
            }
        )
    return {
        "here": now_here,
        "coming": coming,
        "today": today.isoformat(),
        "enabled": cfg.enabled,
        "checks": _next_checks(db, coming, files),
    }


def _next_checks(db: Session, coming: list[dict], files: dict[str, OpsFile]) -> dict | None:
    """The get-ready checklist of the next guest to arrive that has one."""
    from app.services.ops_trip_service import readiness_items

    for row in coming:
        f = files.get(row["stay_id"])
        items = readiness_items(db, f) if f else []
        if items:
            return {
                **{k: row[k] for k in ("file_id", "guest", "unit", "check_in", "check_in_time")},
                "items": [{"label": i.label, "done": i.status == "green", "problem": i.status == "red"} for i in items],
            }
    return None


# ── Extras to deliver ───────────────────────────────────────────────────────


def extras_rows(db: Session, tenant_id: str, start: date, end: date) -> list[dict]:
    """Paid extras wanted in these days, by day and ready-by time. No chosen day = the day the guest arrives (or today,
    when they are already here)."""
    units, today = _units(db, tenant_id), tenant_today(db, tenant_id)
    out = []
    rows = (
        db.query(GuestAddonOrder, Stay)
        .join(Stay, Stay.id == GuestAddonOrder.stay_id)
        .filter(GuestAddonOrder.tenant_id == tenant_id, GuestAddonOrder.status == "paid", Stay.check_out >= today)
        .limit(500)
    )
    now = datetime.now(UTC)
    tz = roster_service.tenant_tz(db, tenant_id)
    for o, s in rows:
        day = o.wanted_on or max(s.check_in, min(today, s.check_out))
        waiting = o.refund_status == "due"
        if not waiting and not (
            start <= day <= end or (day < start and o.progress != "delivered" and not o.refund_status)
        ):
            continue
        card = staff_app.order_card(db, o)
        item = db.query(OpsItem).filter_by(tenant_id=tenant_id, source_ref=f"gao-paid:{o.id}").first()
        who = ops_requests.holder(db, item) if item else None
        started = o.progress or (item is not None and item.status != "open")
        due = None
        if card["ready_time"]:
            h, m = card["ready_time"].split(":")
            due = datetime(day.year, day.month, day.day, int(h), int(m), tzinfo=tz)
        first_photo = next((x["photo_key"] for x in o.items if x.get("photo_key")), None)
        out.append(
            {
                **card,
                "names": ", ".join(x["name"] for x in o.items),
                "guest": s.guest.name if s.guest else None,
                "unit": units[s.property_id].name if s.property_id in units else None,
                "day": day.isoformat(),
                "stay_id": s.id,
                "item_id": item.id if item else None,
                "photo": media_storage.get_presigned_media_url(first_photo) if first_photo else None,
                "helper": {"name": who["name"], "staff_id": who["staff_id"]} if who else None,
                "accepted": bool(started),
                "late": bool(due and not started and due - now <= timedelta(hours=1)),
                "days": [d.isoformat() for d in _days(db, s)],
            }
        )
    return sorted(out, key=lambda x: (x["day"], x["ready_time"] or "99", x["names"]))


def _days(db: Session, stay: Stay) -> list[date]:
    from app.services.guest_addons import days_for

    return days_for(db, stay)


def extras(db: Session, tenant_id: str, start: date, end: date, money: bool) -> dict:
    """The list, the requests that need a yes, and what guests bought this week."""
    units = _units(db, tenant_id)
    asks = (
        db.query(GuestAddonOrder, Stay)
        .join(Stay, Stay.id == GuestAddonOrder.stay_id)
        .filter(GuestAddonOrder.tenant_id == tenant_id, GuestAddonOrder.status == "awaiting_approval")
        .order_by(GuestAddonOrder.created_at)
        .limit(50)
    )
    week = datetime.now(UTC) - timedelta(days=7)
    sold = sum(
        float(a or 0)
        for (a,) in db.query(GuestAddonOrder.amount).filter(
            GuestAddonOrder.tenant_id == tenant_id,
            GuestAddonOrder.status == "paid",
            GuestAddonOrder.paid_at >= week,
            GuestAddonOrder.refund_status.is_(None),
        )
    )
    return {
        "rows": extras_rows(db, tenant_id, start, end),
        "asks": [
            {
                "id": o.id,
                "guest": s.guest.name if s.guest else None,
                "unit": units[s.property_id].name if s.property_id in units else None,
                "names": ", ".join(x["name"] for x in o.items),
                "new_time": next((x["new_time"] for x in o.items if x.get("new_time")), None),
                "time_now": s.check_out_time,
                "amount": float(o.amount) if money else None,
            }
            for o, s in asks
        ],
        "sold_week": round(sold, 2) if money else None,
    }


# ── Who gets alerted ────────────────────────────────────────────────────────


def _chain(db: Session, tenant_id: str, key: str) -> EscalationChain | None:
    return db.query(EscalationChain).filter_by(tenant_id=tenant_id, request_type=key).first()


def alert_rules(db: Session, tenant: Tenant, now: datetime | None = None) -> list[dict]:
    """Each request type with its promised times and, step by step, who would be alerted at this moment."""
    cfg = guest_app_config.get(tenant)
    out = []
    for t in [guest_app_config.EMERGENCY_TYPE, *cfg.request_types]:
        chain = _chain(db, tenant.id, t.key)
        n = roster_service.chain_length(db, tenant.id, t.duty, None, t.key)
        steps = []
        for i in range(n):
            r = roster_service.recipients_for_step(db, tenant.id, t.duty, None, i, t.severity, now, request_type=t.key)
            wait = (r.spec or {}).get("wait_minutes")
            steps.append(
                {
                    "spec": r.spec,
                    "names": [p.name for p in r.recipients],
                    "wait_minutes": t.accept_minutes if wait is None else wait,
                }
            )
        out.append({**t.model_dump(), "emergency": t.key == EMERGENCY, "own": chain is not None, "steps": steps})
    return out


def reach(db: Session, tenant_id: str) -> dict:
    """How many of the active staff a phone alert or a WhatsApp alert can get to."""
    staff = db.query(StaffProfile).filter_by(tenant_id=tenant_id, active=True).all()
    return {
        "staff": len(staff),
        "phone": sum(1 for s in staff if s.user_id or esc._staff_has_push(db, s.id)),
        "whatsapp": sum(1 for s in staff if s.whatsapp_opt_in_at),
    }


def save_rule(db: Session, tenant: Tenant, key: str, body: AlertRuleIn, actor_id: str) -> None:
    """One request type: its words, promise and chain. Emergency keeps its words and times; only who is alerted changes."""
    if key != EMERGENCY:
        cfg = guest_app_config.get(tenant)
        new = RequestType(key=key, **body.model_dump(exclude={"steps"}))
        types = [new if t.key == key else t for t in cfg.request_types]
        if all(t.key != key for t in cfg.request_types):
            types.append(new)
        guest_app_config.update(
            db,
            tenant,
            actor_id,
            cfg.model_validate({**cfg.model_dump(), "request_types": [t.model_dump() for t in types]}),
        )
    row = _chain(db, tenant.id, key)
    if row is None:
        row = EscalationChain(tenant_id=tenant.id, duty=body.duty, request_type=key)
        db.add(row)
    row.duty, row.steps = body.duty, [s.model_dump(exclude_none=True) for s in body.steps]
    db.flush()


def drop_chain(db: Session, tenant_id: str, key: str) -> None:
    row = _chain(db, tenant_id, key)
    if row is not None:
        db.delete(row)
        db.flush()


# ── How we did ──────────────────────────────────────────────────────────────


def _median(v: list[float]) -> float | None:
    v = sorted(v)
    return round(v[len(v) // 2], 1) if v else None


def results(db: Session, tenant: Tenant, days: int) -> dict:
    """Guest requests asked in the last ``days`` days (today included), against each one's own promised times."""
    today = tenant_today(db, tenant.id)
    tz = roster_service.tenant_tz(db, tenant.id)

    def window(end: date) -> tuple[datetime, datetime]:
        a, b = end - timedelta(days=days - 1), end + timedelta(days=1)
        return tuple(datetime(d.year, d.month, d.day, tzinfo=tz).astimezone(UTC) for d in (a, b))  # type: ignore[return-value]

    start, stop = window(today)
    base = db.query(OpsItem).filter(
        OpsItem.tenant_id == tenant.id, OpsItem.source.in_(("guest_app", "guest_chat")), OpsItem.status != "cancelled"
    )
    items = base.filter(OpsItem.created_at >= start, OpsItem.created_at < stop).all()
    p0, p1 = window(today - timedelta(days=days))
    now, units = datetime.now(UTC), _units(db, tenant.id)

    def took(i: OpsItem, at) -> float | None:
        return (esc._aware(at) - esc._aware(i.created_at)).total_seconds() / 60 if at else None

    def late(i: OpsItem) -> bool:
        done, due = esc._aware(i.resolved_at), esc._aware(i.resolve_due_at)
        return i.resolve_breached_at is not None or bool(due and (done or now) > due)

    by_day: dict[str, list[int]] = {}
    for n in range(days):
        by_day[(today - timedelta(days=days - 1 - n)).isoformat()] = [0, 0]
    people: dict[tuple, list[OpsItem]] = {}
    again: dict[tuple, list[OpsItem]] = {}
    for i in items:
        d = esc._aware(i.created_at).astimezone(tz).date().isoformat()
        if d in by_day:
            by_day[d][1 if late(i) else 0] += 1
        if i.acknowledged_by_staff_id or i.acknowledged_by_user_id:
            people.setdefault((i.acknowledged_by_staff_id, i.acknowledged_by_user_id), []).append(i)
    month = datetime.now(UTC) - timedelta(days=30)
    for i in base.filter(OpsItem.created_at >= month, OpsItem.request_type.isnot(None)):
        again.setdefault((i.cause or i.title.split(": ", 1)[-1], i.request_type, i.property_id), []).append(i)
    links = db.query(GuestAddonLink.rating).filter(
        GuestAddonLink.tenant_id == tenant.id, GuestAddonLink.rated_at >= start, GuestAddonLink.rated_at < stop
    )
    stars = [r["stars"] for (r,) in links if isinstance(r, dict) and r.get("stars")]
    ended = (
        db.query(Stay.id)
        .filter(
            Stay.tenant_id == tenant.id,
            Stay.status != "cancelled",
            Stay.check_out > today - timedelta(days=days),
            Stay.check_out <= today,
        )
        .count()
    )
    rows = []
    for (sid, uid), mine in people.items():
        who = ops_requests.person(db, tenant.id, sid, uid)
        if who:
            waits = [took(i, i.acknowledged_at) for i in mine if i.acknowledged_at]
            rows.append(
                {
                    "name": who["name"],
                    "requests": len(mine),
                    "accept_minutes": _median(waits),
                    "late": sum(map(late, mine)),
                }
            )
    from app.models.ops_files import GuestCompensation, OpsExpense

    item_ids = [i.id for i in items]
    spent = (
        db.query(func.coalesce(func.sum(OpsExpense.amount), 0))
        .filter(OpsExpense.tenant_id == tenant.id, OpsExpense.ops_item_id.isnot(None), OpsExpense.ops_item_id.in_(item_ids or ["-"]))
        .scalar()
    )
    given = (
        db.query(func.coalesce(func.sum(GuestCompensation.amount_paise), 0))
        .filter(
            GuestCompensation.tenant_id == tenant.id,
            GuestCompensation.status == "posted",
            GuestCompensation.approved_at >= start,
            GuestCompensation.approved_at < stop,
        )
        .scalar()
    )
    cfg = guest_app_config.get(tenant)
    icons = {t.key: t.icon for t in cfg.request_types}
    repairs = {t.key for t in cfg.request_types if t.duty == "maintenance"}
    return {
        "from": (today - timedelta(days=days - 1)).isoformat(),
        "to": today.isoformat(),
        "asked": len(items),
        "ticket_expenses_total": float(spent or 0),
        "compensation_total": float(given or 0) / 100,
        "asked_before": base.filter(OpsItem.created_at >= p0, OpsItem.created_at < p1).count(),
        "accept_minutes": _median([took(i, i.acknowledged_at) for i in items if i.acknowledged_at]),
        "fix_minutes": _median([took(i, i.resolved_at) for i in items if i.resolved_at]),
        "late": sum(map(late, items)),
        "rating": round(sum(stars) / len(stars), 1) if stars else None,
        "rated": len(stars),
        "ended": ended,
        "days": [{"date": d, "on_time": a, "late": b} for d, (a, b) in by_day.items()],
        "people": sorted(rows, key=lambda r: -r["requests"]),
        "again": sorted(
            (
                {
                    "label": label,
                    "icon": icons.get(kind, "message"),
                    "unit": units[pid].name if pid in units else None,
                    "property_id": pid,
                    "count": len(v),
                    "repair": kind in repairs,
                }
                for (label, kind, pid), v in again.items()
                if len(v) >= 3 and kind not in ("booking", "lost", "complaint", "other", EMERGENCY)
            ),
            key=lambda x: -x["count"],
        )[:6],
    }


# ── Looking after guests: how is it going, and how was it ───────────────────


def reviews(db: Session, tenant_id: str, days: int = 30) -> dict:
    """Guests staying now (asked how it is going? what they said) and guests who left in the last ``days`` days (their
    rating, whether they were asked, and why not)."""
    from app.models.ops_fleet import OpsAutoMessage
    from app.services import ops_midstay_check, ops_review_request

    units, today = _units(db, tenant_id), tenant_today(db, tenant_id)
    rows = (
        db.query(OpsFile, Stay)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .filter(
            OpsFile.tenant_id == tenant_id,
            Stay.status != "cancelled",
            OpsFile.state != "cancelled",
            Stay.check_in <= today,
            Stay.check_out >= today - timedelta(days=days),
        )
        .order_by(Stay.check_out.desc())
        .limit(200)
        .all()
    )
    sent: dict[tuple[str, str], OpsAutoMessage] = {
        (m.file_id, m.kind): m
        for m in db.query(OpsAutoMessage).filter(
            OpsAutoMessage.tenant_id == tenant_id,
            OpsAutoMessage.file_id.in_([f.id for f, _ in rows] or ["-"]),
            OpsAutoMessage.kind.in_((ops_midstay_check.KIND, ops_review_request.KIND)),
        )
    }
    links = {
        x.stay_id: x.rating
        for x in db.query(GuestAddonLink).filter(GuestAddonLink.stay_id.in_([s.id for _, s in rows] or ["-"]))
    }
    here, left = [], []
    for f, s in rows:
        staying = s.check_out > today or (s.check_out == today and f.returned_at is None)
        m = sent.get((f.id, ops_midstay_check.KIND if staying else ops_review_request.KIND))
        said = m.response if m else None
        rating = links.get(s.id) if isinstance(links.get(s.id), dict) else {}
        row = {
            "file_id": f.id,
            "guest": s.guest.name if s.guest else None,
            "unit": units[s.property_id].name if s.property_id in units else None,
            "check_in": s.check_in.isoformat(),
            "check_out": s.check_out.isoformat(),
            "asked": bool(m and m.status == "sent"),
            "why_not": m.reason if m and m.status != "sent" else None,
        }
        if staying:
            here.append({**row, "said": said})
        else:
            stars = rating.get("stars") or (int(said) if said and said.isdigit() else None)
            left.append({**row, "stars": stars, "words": rating.get("words") or None})
    stars = [r["stars"] for r in left if r["stars"]]
    return {
        "here": here,
        "left": left,
        "average": round(sum(stars) / len(stars), 1) if stars else None,
        "rated": len(stars),
        "asked": sum(1 for r in left if r["asked"] or r["stars"]),
        "ask_on": ops_review_request.enabled(db, tenant_id),
        "review_link": ops_review_request.review_link(db, tenant_id),
    }
