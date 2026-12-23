"""
Portfolio Calendar API.

Provides:
  GET  /calendar               — property grid with stays + blocks for a date window
  POST /calendar/blocked-dates — create a manual block
  DELETE /calendar/blocked-dates/{id} — remove a hand-made block (never a synced calendar's or an open defect's)
"""
from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.database import get_db
from app.api.v1.deps import get_current_user
from app.services import price_policy
from app.services.authz_service import has_capability, require_capability
from app.models.property import Property, Stay, BlockedDate, SeasonalRate, RatePlan
# Guest is imported lazily inside the handler to avoid any startup mapper issues

router = APIRouter(prefix="/calendar", tags=["calendar"])


# ── Pydantic schemas ──────────────────────────────────────────────────────────

class BlockedDateCreate(BaseModel):
    property_id: str
    blocked_from: date
    blocked_to: date          # exclusive, like a check-out
    reason: Literal["maintenance", "owner_use", "held", "other"] = "maintenance"
    notes: Optional[str] = Field(None, max_length=500)


# ── Helpers ───────────────────────────────────────────────────────────────────

def _date_range(from_date: date, to_date: date) -> list[str]:
    """Return list of ISO date strings [from_date, to_date)."""
    days = []
    cur = from_date
    while cur < to_date:
        days.append(cur.isoformat())
        cur += timedelta(days=1)
    return days


def _cell_status(day: str, stays: list[dict], blocks: list[dict]) -> str:
    """
    Return the status colour-code for a single day cell.
    Priority: checked_in > confirmed > blocked > maintenance > owner_use > free
    """
    for s in stays:
        if s["check_in"] <= day < s["check_out"]:
            if s["status"] == "checked_in":
                return "checked_in"
            if s["status"] in ("confirmed",):
                return "confirmed"
            if s["status"] == "quoted":
                return "quoted"
            if s["status"] == "inquiry":
                return "inquiry"
    for b in blocks:
        if b["blocked_from"] <= day < b["blocked_to"] and b["is_active"]:
            if b["reason"] == "personal":
                return "owner_use"
            return b["reason"]  # maintenance / offline_booking / other → show as "blocked"
    return "free"


def _locked_reason(block: BlockedDate, defect_blocks: set) -> Optional[str]:
    """Why a person cannot remove this block on the calendar, or None (they made it by hand)."""
    if (block.notes or "").startswith("ical:"):       # every synced calendar marks its rows this way
        return "This hold comes from a synced calendar. Change the event there."
    if block.id in defect_blocks:
        return "This is an open vehicle defect. Close the defect on Fleet to free the dates."
    return None


def _defect_blocks(db: Session, tenant_id: str) -> set:
    from app.models.ops_fleet import OpsDefect
    return {bid for (bid,) in db.query(OpsDefect.block_id).filter(
        OpsDefect.tenant_id == tenant_id, OpsDefect.status == "open", OpsDefect.block_id.isnot(None))}


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("")
def get_calendar(
    from_date: str = Query(..., description="YYYY-MM-DD start of window"),
    to_date: str = Query(..., description="YYYY-MM-DD end of window (exclusive)"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
    # The grid carries guest names, phones and what each stay is worth: it is a bookings view (bookings.read).
    _cap=Depends(require_capability("bookings.read")),
):
    """
    Return full calendar grid: properties × dates with status + stats.

    Amounts (per-stay value, a property's monthly revenue, the locked / quoted totals) need revenue.read. Without it
    they are returned as null and ``stats.revenue_restricted`` is true: withheld, never zero.
    """
    tenant_id = current_user.tenant_id
    can_revenue = has_capability(db, current_user, "revenue.read")
    start = date.fromisoformat(from_date)
    end   = date.fromisoformat(to_date)
    days  = _date_range(start, end)
    total_days = len(days)

    # Load all active properties for tenant
    properties = (
        db.query(Property)
        .filter_by(tenant_id=tenant_id, is_active=True)
        .order_by(Property.name)
        .all()
    )

    rows = []
    total_confirmed_nights = 0
    total_possible_nights  = 0
    total_held_nights      = 0
    waiting_events: set    = set()
    busy_today             = 0
    today_iso              = date.today().isoformat()
    revenue_locked         = Decimal("0")
    revenue_quoted         = Decimal("0")

    all_pids = [p.id for p in properties]

    # Batch-fetch stays and blocks for every property in one query each
    # instead of 2 queries per property (was 2×N).
    stays_by_prop: dict = {pid: [] for pid in all_pids}
    if all_pids:
        stays_all = (
            db.query(Stay)
            .filter(
                Stay.property_id.in_(all_pids),
                Stay.tenant_id == tenant_id,
                Stay.status.notin_(["cancelled", "checked_out"]),
                Stay.check_in < to_date,
                Stay.check_out > from_date,
            )
            .all()
        )
        for s in stays_all:
            stays_by_prop.setdefault(s.property_id, []).append(s)

    blocks_by_prop: dict = {pid: [] for pid in all_pids}
    if all_pids:
        blocks_all = (
            db.query(BlockedDate)
            .filter(
                BlockedDate.property_id.in_(all_pids),
                BlockedDate.tenant_id == tenant_id,
                BlockedDate.is_active == True,
                BlockedDate.blocked_from < to_date,
                BlockedDate.blocked_to > from_date,
            )
            .all()
        )
        for b in blocks_all:
            blocks_by_prop.setdefault(b.property_id, []).append(b)

    # What imported calendar events said (title, guest, destination, package, amounts with revenue.read), plus the calendar
    # link's name and a key shared by every copy of an event held on all units ("Which villa?"). Never breaks the grid.
    from app.services import calendar_holds
    event_details = calendar_holds.event_info(db, tenant_id, [b for bl in blocks_by_prop.values() for b in bl], can_revenue)

    # Money per booking as the booking pages compute it (stay charge + add-ons, paid from the payment ledger), so the calendar
    # can mark money still due. Same audience as the amounts: revenue.read.
    from app.services import booking_service as bsvc
    fins = bsvc.financials_for(db, tenant_id, [s for sl in stays_by_prop.values() for s in sl]) if can_revenue else {}
    # Pay-by deadlines show to anyone who sees the grid, so "nothing paid" is read even without revenue.read.
    from app.services import booking_hold_service
    held = [s for sl in stays_by_prop.values() for s in sl if s.hold_until is not None]
    paid_by_stay = {k: v["paid"] for k, v in bsvc.financials_for(db, tenant_id, held).items()} if held and not can_revenue else {}
    # Add-ons on each booking (names only, no amounts: the calendar sheet lists what to deliver). One query.
    from app.models.stay_finance import StayAddOn
    addon_names: dict[str, list[str]] = {}
    all_ids = [s.id for sl in stays_by_prop.values() for s in sl]
    if all_ids:
        for sid, name, qty in db.query(StayAddOn.stay_id, StayAddOn.name, StayAddOn.quantity).filter(
                StayAddOn.tenant_id == tenant_id, StayAddOn.stay_id.in_(all_ids)).order_by(StayAddOn.created_at):
            addon_names.setdefault(sid, []).append(f"{name} x{qty}" if (qty or 1) > 1 else name)

    # Best-effort guest enrichment (name + phone), batched across ALL properties
    # at once — failure MUST NOT break response.
    guest_names: dict[str, str] = {}
    guest_phones: dict[str, str] = {}
    try:
        from app.models.guest import Guest as _Guest  # lazy import avoids mapper startup issues
        all_guest_ids = list({str(s.guest_id) for stay_list in stays_by_prop.values() for s in stay_list if s.guest_id})
        if all_guest_ids:
            guests_q = db.query(_Guest).filter(_Guest.id.in_(all_guest_ids)).all()
            guest_names  = {str(g.id): (g.name or "")  for g in guests_q}
            guest_phones = {str(g.id): (g.phone or "") for g in guests_q}
    except Exception:
        pass

    # The "Unassigned" placeholder is only the overflow when every vehicle is taken (vehicle_pool): show its row only while it holds a
    # real BOOKING in this window. Its calendar blocks are just the shared Google Calendar's own record of each event (the vehicles carry
    # the real hold), so they alone never bring the row back.
    from app.services import vehicle_pool
    properties = [p for p in properties
                  if not vehicle_pool.is_placeholder_name(p.name) or stays_by_prop.get(p.id)]

    defect_blocks = _defect_blocks(db, tenant_id)
    for prop in properties:
        stays_raw = stays_by_prop.get(prop.id, [])

        stays = [
            {
                "id":           str(s.id),
                "external_id":  (getattr(s, "hostaway_booking_id", None) or
                                 f"BK-{str(s.id)[:8].upper()}"),
                # migration 071: Stay.check_in/check_out are real DATE
                # columns now -- .isoformat() to keep this dict's values
                # ISO strings, matching blocks' (BlockedDate, untouched by
                # 071) date-string comparisons throughout this file.
                "check_in":     s.check_in.isoformat(),
                "check_out":    s.check_out.isoformat(),
                "status":       s.status,
                "guest_id":     str(s.guest_id) if s.guest_id else None,
                # The lead this booking came from, so the calendar can open it (None = the booking has no lead).
                "inquiry_id":   str(s.inquiry_id) if getattr(s, "inquiry_id", None) else None,
                "guest_name":   guest_names.get(str(s.guest_id), "")  if s.guest_id else "",
                "guest_phone":  guest_phones.get(str(s.guest_id), "") if s.guest_id else "",
                # getattr guards for columns that may not exist in older DB schemas
                "adults":       getattr(s, "adults", None) or 1,
                "total_amount": float(fins[s.id]["total"]) if s.id in fins else None,
                "paid_amount":  float(fins[s.id]["paid"]) if s.id in fins else None,
                "addons":       addon_names.get(s.id, []),
                "hold_until":   booking_hold_service.shown(s, fins[s.id]["paid"] if s.id in fins else paid_by_stay.get(s.id)),
                "channel_source": getattr(s, "channel_source", None) or "direct",
                # Staff notes (the agent writes which caravan it is: Black / White). Same audience as the guest name and phone above.
                "notes":        (getattr(s, "internal_notes", None) or "")[:300],
            }
            for s in stays_raw
        ]

        blocks_raw = blocks_by_prop.get(prop.id, [])
        blocks = [
            {
                "id": str(b.id),
                "blocked_from": b.blocked_from,
                "blocked_to": b.blocked_to,
                "reason": b.reason,
                "notes": b.notes,
                "is_active": b.is_active,
                "event": event_details.get(str(b.id)),
                "removable": _locked_reason(b, defect_blocks) is None,
            }
            for b in blocks_raw
        ]

        # Build day-by-day cell status array
        cells = {day: _cell_status(day, stays, blocks) for day in days}

        # Stats
        confirmed_nights = sum(1 for v in cells.values() if v in ("confirmed", "checked_in"))
        # Nights held by an imported calendar event that names this unit (owner, 7 Nov: they count toward occupancy, shown
        # apart). Events still waiting for a unit ("Which villa?") are held on every unit and never count.
        named = [b for b in blocks if b["event"] and not b["event"]["needs_vehicle"]]
        held_nights = sum(1 for d in days if cells[d] not in ("confirmed", "checked_in")
                          and any(b["blocked_from"] <= d < b["blocked_to"] for b in named))
        total_held_nights += held_nights
        for b in blocks:
            if b["event"] and b["event"]["needs_vehicle"]:
                waiting_events.add(b["event"]["event_key"])
        real = [b for b in blocks if not (b["event"] and b["event"]["needs_vehicle"])]
        if any(s["check_in"] <= today_iso < s["check_out"] and s["status"] in ("confirmed", "checked_in") for s in stays)                 or any(b["blocked_from"] <= today_iso < b["blocked_to"] for b in real):
            busy_today += 1
        total_confirmed_nights += confirmed_nights
        total_possible_nights  += total_days

        for s in stays_raw:
            if s.status in ("confirmed", "checked_in") and s.total_amount:
                revenue_locked += s.total_amount
            elif s.status == "quoted" and s.total_amount:
                revenue_quoted += s.total_amount

        # Property thumbnail (first photo)
        image_url: Optional[str] = None
        try:
            photos = prop.photos or []
            if photos and isinstance(photos, list):
                first = photos[0]
                image_url = first if isinstance(first, str) else (
                    first.get("url") or first.get("large") or first.get("original")
                )
        except Exception:
            pass

        # Nightly rates from SeasonalRate → RatePlan fallback
        rates: dict[str, float] = {}
        # A caravan's price is its published packages', never a rate plan's (price_policy.package_priced): no nightly rate.
        if not price_policy.package_priced(prop):
            try:
                base_rate: Optional[float] = None
                base_plan = (
                    db.query(RatePlan)
                    .filter_by(property_id=prop.id, is_active=True)
                    .order_by(RatePlan.base_price_per_night)
                    .first()
                )
                if base_plan:
                    base_rate = float(base_plan.base_price_per_night)

                seasonal = (
                    db.query(SeasonalRate)
                    .filter(
                        SeasonalRate.property_id == prop.id,
                        SeasonalRate.is_active == True,
                        SeasonalRate.date_to >= from_date,
                        SeasonalRate.date_from <= to_date,
                    )
                    .order_by(SeasonalRate.priority.desc(), SeasonalRate.date_from)
                    .all()
                )
                for day in days:
                    matched: Optional[float] = None
                    for sr in seasonal:
                        if sr.date_from <= day <= sr.date_to:
                            matched = float(sr.price_per_night)
                            break
                    rate_val = matched if matched is not None else base_rate
                    if rate_val:
                        rates[day] = rate_val
            except Exception:
                pass

        # Monthly revenue for this property in the window
        monthly_revenue = sum(
            float(s.total_amount)
            for s in stays_raw
            if s.status in ("confirmed", "checked_in") and s.total_amount
        )

        rows.append({
            "property_id":      str(prop.id),
            "property_name":    prop.name,
            "property_type":    prop.type or "villa",
            "bedrooms":         prop.bedrooms or 0,
            "max_adults":       prop.max_adults or 2,
            "image_url":        image_url,
            "channel_source":   prop.channel_source,
            "cells":            cells,
            "stays":            stays,
            "blocks":           blocks,
            "rates":            rates,
            "monthly_revenue":  monthly_revenue if can_revenue else None,
            "booked_nights":    confirmed_nights,
            "held_nights":      held_nights,
        })

    # Occupancy %
    occupancy_pct = (
        round(total_confirmed_nights / total_possible_nights * 100, 1)
        if total_possible_nights > 0 else 0
    )

    # Today's check-in / check-out counts (across all properties in window)
    today_str = date.today().isoformat()
    check_ins_today  = sum(1 for r in rows for s in r["stays"] if s["check_in"]  == today_str)
    check_outs_today = sum(1 for r in rows for s in r["stays"] if s["check_out"] == today_str)
    vacant_today     = sum(
        1 for r in rows
        if not any(
            s["check_in"] <= today_str < s["check_out"]
            and s["status"] in ("confirmed", "checked_in")
            for s in r["stays"]
        )
    )

    # Simple AI suggestions based on data patterns
    suggestions = _build_suggestions(rows, days, revenue_locked)

    return {
        "from_date":      from_date,
        "to_date":        to_date,
        "days":           days,
        "properties":     rows,
        "stats": {
            "occupancy_pct":      occupancy_pct,
            "revenue_locked":     float(revenue_locked) if can_revenue else None,
            "revenue_quoted":     float(revenue_quoted) if can_revenue else None,
            "revenue_restricted": not can_revenue,
            "total_properties":   len(rows),
            "window_days":        total_days,
            "check_ins_today":    check_ins_today,
            "check_outs_today":   check_outs_today,
            "vacant_today":       vacant_today,
            # Occupancy of the window shown, split: HAIP bookings vs nights held by a calendar event naming the unit.
            "booked_nights":      total_confirmed_nights,
            "held_nights":        total_held_nights,
            "possible_nights":    total_possible_nights,
            "occupancy_with_holds_pct": (round((total_confirmed_nights + total_held_nights) / total_possible_nights * 100, 1)
                                         if total_possible_nights else 0),
            "free_today":         len(rows) - busy_today,     # no booking and no real hold today ("Which villa?" ones do not count)
            "waiting_events":     len(waiting_events),        # calendar events held on every unit until someone picks one
        },
        "suggestions": suggestions,
    }


def _build_suggestions(rows: list[dict], days: list[str], revenue_locked: Decimal) -> list[dict]:
    """
    Lightweight rule-based suggestions — no LLM needed.
    Detects: single-night gaps between bookings, inventory pressure (multiple free nights).
    """
    suggestions = []
    for row in rows:
        cells = row["cells"]
        name  = row["property_name"]

        # Find runs of cells
        statuses = [cells[d] for d in days]
        for i in range(1, len(statuses) - 1):
            prev_ = statuses[i - 1]
            curr  = statuses[i]
            next_ = statuses[i + 1]
            if (
                prev_ in ("confirmed", "checked_in")
                and curr == "free"
                and next_ in ("confirmed", "checked_in")
            ):
                suggestions.append({
                    "type":    "gap",
                    "property": name,
                    "date":    days[i],
                    "message": f"1-night gap on {days[i]} between two bookings at {name}. Consider a 1-night-only promo to fill.",
                })

    return suggestions[:4]  # max 4 suggestions


@router.post("/blocked-dates")
def create_block(
    payload: BlockedDateCreate,
    db: Session = Depends(get_db),
    current_user=Depends(require_capability("bookings.write")),
):
    """Take dates off sale for something that is not a booking. Refused over a booking."""
    from app.services import booking_clash, booking_service as bsvc, vehicle_pool
    tenant_id = current_user.tenant_id
    start, end = payload.blocked_from, payload.blocked_to
    notes = (payload.notes or "").strip() or None
    if end <= start or (end - start).days > 366:
        raise HTTPException(422, "The last day must be on or after the first, and within a year of it.")
    if notes and notes.lower().startswith("ical:"):
        raise HTTPException(422, "A note cannot start with \"ical:\".")

    prop = db.query(Property).filter_by(id=payload.property_id, tenant_id=tenant_id, is_active=True).first()
    if not prop or vehicle_pool.is_placeholder_name(prop.name):
        raise HTTPException(404, "Property not found")
    booked = [c for c in bsvc.find_conflicts(db, tenant_id, prop.id, start, end) if c["type"] != "block"]
    if booked:
        raise HTTPException(409, booking_clash.refuse_message(db, tenant_id, prop, booked, start, end, None, None))

    block = BlockedDate(tenant_id=tenant_id, property_id=prop.id, blocked_from=start.isoformat(),
                        blocked_to=end.isoformat(), reason=payload.reason, notes=notes, is_active=True)
    db.add(block)
    db.flush()
    append_audit(db, tenant_id=tenant_id, actor_user_id=current_user.id, action="calendar.dates_blocked",
                 target_type="blocked_date", target_id=block.id,
                 payload={"property_id": prop.id, "from": block.blocked_from, "to": block.blocked_to, "reason": block.reason})
    db.commit()
    return {"id": block.id, "message": "Dates blocked"}


@router.delete("/blocked-dates/{block_id}")
def delete_block(
    block_id: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_capability("bookings.write")),
):
    tenant_id = current_user.tenant_id
    block = db.query(BlockedDate).filter_by(id=block_id, tenant_id=tenant_id, is_active=True).first()
    if not block:
        raise HTTPException(404, "Block not found")
    locked = _locked_reason(block, _defect_blocks(db, tenant_id))
    if locked:
        raise HTTPException(409, locked)
    block.is_active = False
    append_audit(db, tenant_id=tenant_id, actor_user_id=current_user.id, action="calendar.dates_unblocked",
                 target_type="blocked_date", target_id=block.id,
                 payload={"property_id": block.property_id, "from": block.blocked_from, "to": block.blocked_to,
                          "reason": block.reason})
    db.commit()
    return {"message": "Dates freed"}


@router.post("/sync-rentalwise")
def trigger_rentalwise_sync(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """
    Trigger an on-demand RentalWise sync for the current tenant.
    Queues a Celery task (non-blocking) and returns immediately.
    """
    tenant_id = current_user.tenant_id

    # Verify they have an active RentalWise integration
    from app.models.integration import Integration
    integration = db.query(Integration).filter_by(
        tenant_id=tenant_id, kind="retalwise", status="active"
    ).first()
    if not integration:
        raise HTTPException(
            status_code=400,
            detail="No active RentalWise integration found. Connect RentalWise in Settings → Integrations first.",
        )

    try:
        from app.workers.tasks.sync_retalwise import sync_retalwise
        task = sync_retalwise.delay(tenant_id)
        return {"status": "queued", "task_id": task.id, "message": "RentalWise sync started"}
    except Exception as exc:
        # If Celery is unavailable, run synchronously (dev/staging convenience)
        try:
            from app.workers.tasks.sync_retalwise import sync_retalwise
            result = sync_retalwise(tenant_id)
            return {"status": "ok", "message": "RentalWise sync completed synchronously", **result}
        except Exception as sync_exc:
            raise HTTPException(status_code=500, detail=f"Sync failed: {sync_exc}") from sync_exc


@router.get("/rentalwise-availability")
def get_rentalwise_availability(
    property_id: str = Query(..., description="HAIP property UUID"),
    from_date: str = Query(..., description="YYYY-MM-DD"),
    to_date: str = Query(..., description="YYYY-MM-DD"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """
    Fetch live availability-status records from RentalWise for a property.
    Proxies POST /rest/availability-status/query.
    """
    tenant_id = current_user.tenant_id

    # Verify property belongs to tenant
    prop = db.query(Property).filter_by(id=property_id, tenant_id=tenant_id).first()
    if not prop:
        raise HTTPException(404, "Property not found")

    rw_id = (getattr(prop, "hostaway_listing_id", None) or "").replace("rw_", "")
    if not rw_id:
        return {"availability": [], "source": "none", "reason": "property not linked to RentalWise"}

    from app.models.integration import Integration
    from app.core.encryption import decrypt_credentials
    integration = db.query(Integration).filter_by(
        tenant_id=tenant_id, kind="retalwise", status="active"
    ).first()
    if not integration:
        return {"availability": [], "source": "none", "reason": "no active RentalWise integration"}

    creds = decrypt_credentials(integration.credentials_kms_blob)
    config = integration.config or {}

    from app.adapters.pms.retalwise import RentalwiseAdapter
    adapter = RentalwiseAdapter(
        username=creds.get("username", creds.get("api_key", "")),
        password=creds.get("password", creds.get("api_secret", "")),
        base_url=config.get("base_url", "https://app.rentalwise.io"),
        api_token=creds.get("api_token", ""),
    )

    try:
        records = adapter.get_all_availability_statuses_paginated(
            property_id=rw_id,
            date_from=from_date,
            date_to=to_date,
        )
        return {"availability": records, "source": "rentalwise", "property_rw_id": rw_id}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"RentalWise API error: {exc}") from exc


@router.get("/blocked-dates")
def list_blocks(
    property_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
    _cap=Depends(require_capability("bookings.read")),     # a block's note can name the person dates are held for
):
    tenant_id = current_user.tenant_id
    q = db.query(BlockedDate).filter_by(tenant_id=tenant_id, is_active=True)
    if property_id:
        q = q.filter_by(property_id=property_id)
    blocks = q.order_by(BlockedDate.blocked_from).all()
    return [
        {
            "id": str(b.id),
            "property_id": str(b.property_id),
            "blocked_from": b.blocked_from,
            "blocked_to": b.blocked_to,
            "reason": b.reason,
            "notes": b.notes,
        }
        for b in blocks
    ]


@router.get("/occupancy-summary")
def get_occupancy_summary(
    from_date: str = Query(..., description="YYYY-MM-DD start of window"),
    to_date: str = Query(..., description="YYYY-MM-DD end of window (exclusive)"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Per-day occupancy % across the active property portfolio, for reporting/
    trend charts. Reuses get_calendar()'s _date_range/_cell_status day-grid
    logic rather than re-deriving occupied-vs-total from scratch."""
    tenant_id = current_user.tenant_id
    start = date.fromisoformat(from_date)
    end = date.fromisoformat(to_date)
    days = _date_range(start, end)

    from app.services import vehicle_pool
    properties = [p for p in db.query(Property).filter_by(tenant_id=tenant_id, is_active=True).all()
                  if not vehicle_pool.is_placeholder_name(p.name)]      # the "Unassigned" holder is not capacity
    all_pids = [p.id for p in properties]
    total_properties = len(all_pids)

    stays_by_prop: dict = {pid: [] for pid in all_pids}
    if all_pids:
        stays_all = (
            db.query(Stay)
            .filter(
                Stay.property_id.in_(all_pids),
                Stay.tenant_id == tenant_id,
                Stay.status.notin_(["cancelled", "checked_out"]),
                Stay.check_in < to_date,
                Stay.check_out > from_date,
            )
            .all()
        )
        for s in stays_all:
            stays_by_prop.setdefault(s.property_id, []).append(
                {"check_in": s.check_in.isoformat(), "check_out": s.check_out.isoformat(), "status": s.status}
            )

    blocks_by_prop: dict = {pid: [] for pid in all_pids}
    if all_pids:
        blocks_all = (
            db.query(BlockedDate)
            .filter(
                BlockedDate.property_id.in_(all_pids),
                BlockedDate.tenant_id == tenant_id,
                BlockedDate.is_active == True,
                BlockedDate.blocked_from < to_date,
                BlockedDate.blocked_to > from_date,
            )
            .all()
        )
        for b in blocks_all:
            blocks_by_prop.setdefault(b.property_id, []).append(
                {"blocked_from": b.blocked_from, "blocked_to": b.blocked_to,
                 "reason": b.reason, "is_active": b.is_active}
            )

    daily = []
    total_occupied_nights = 0
    for day in days:
        occupied = sum(
            1 for pid in all_pids
            if _cell_status(day, stays_by_prop.get(pid, []), blocks_by_prop.get(pid, [])) in ("confirmed", "checked_in")
        )
        total_occupied_nights += occupied
        daily.append({
            "date": day,
            "occupied_properties": occupied,
            "total_properties": total_properties,
            "occupancy_pct": round(occupied / total_properties * 100, 1) if total_properties else 0,
        })

    total_possible_nights = total_properties * len(days)
    return {
        "from_date": from_date,
        "to_date": to_date,
        "daily": daily,
        "summary": {
            "avg_occupancy_pct": (
                round(total_occupied_nights / total_possible_nights * 100, 1)
                if total_possible_nights else 0
            ),
            "total_properties": total_properties,
        },
    }
