"""GET /reports/area/{tab} -- the Reports page tabs (spec 3.6): sales, calls, concierge, bookings, payments, marketing.

Every tab needs analytics.read and the analytics module, plus the tab's own capability:
  sales leads.read · calls calls.read (QA numbers and the coaching list need qa.read) · concierge conversations.read
  bookings / payments bookings.read · marketing marketing.read
Money needs revenue.read (``restricted`` otherwise, never 0). A viewer with users.read sees the whole workspace (and may narrow
to one agent); everyone else sees only their own work: their leads, their calls, their row and rank.
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user, require_module
from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.services import booking_agenda_service
from app.services import reports_area_service as svc
from app.services import reports_area_team as team
from app.services import unit_economics as unit_economics_svc
from app.services.authz_service import get_capabilities, require_capability
from app.services.business_overview_common import Params, normalise_channel, previous_period
from app.services.date_presets import VALID_PRESETS, ist_range_to_utc, resolve_range

router = APIRouter(prefix="/reports/area", tags=["reports"])

TAB_CAPABILITY = {
    "sales": "leads.read",
    "calls": "calls.read",
    "concierge": "conversations.read",
    "bookings": "bookings.read",
    "payments": "bookings.read",
    "marketing": "marketing.read",
    "unit_economics": "revenue.read",
}
WORKSPACE_ONLY = {"concierge", "marketing", "unit_economics"}  # the AI's and the ads' numbers are not one person's work


@router.get("/access")
def report_tabs(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _cap=Depends(require_capability("analytics.read")),
):
    """Which tabs this person may open, and whether they see the workspace or only their own work."""
    caps = get_capabilities(db, current_user)
    wide = "reports.scope.all" in caps
    tabs = [t for t, c in TAB_CAPABILITY.items() if c in caps and (wide or t not in WORKSPACE_ONLY)]
    if wide and "reports.business" in caps:
        tabs.append("lead_source")   # Daily lead report, lead-source wise (reports_crm /reports/lead-source-daily)
    if "leads.manage" in caps:
        tabs.append("lead_check")   # who counts as a lead (endpoints/lead_check.py)
    return {
        "tabs": tabs,
        "scope": "workspace" if wide else "own",
        "money": "revenue.read" in caps,
        "qa": "qa.read" in caps,
        "targets": "revenue.read" in caps,
    }


@router.get("/{tab}")
def report_tab(
    tab: str,
    date_preset: str = Query("this_month"),
    date_from: str | None = Query(None, description="YYYY-MM-DD (IST), with date_preset=custom"),
    date_to: str | None = Query(None, description="YYYY-MM-DD (IST), with date_preset=custom"),
    property_id: str | None = Query(None),
    channel: str | None = Query(None),
    agent_id: str | None = Query(None, description="Workspace viewers only: one agent's work"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _cap=Depends(require_capability("analytics.read")),
    _module=Depends(require_module("analytics")),
):
    if tab not in TAB_CAPABILITY:
        raise HTTPException(status_code=404, detail="No such report")
    caps = get_capabilities(db, current_user)
    wide = "reports.scope.all" in caps
    if TAB_CAPABILITY[tab] not in caps or (tab in WORKSPACE_ONLY and not wide):
        raise HTTPException(status_code=403, detail="Your role can't open this report")
    if date_preset not in VALID_PRESETS:
        raise HTTPException(status_code=422, detail=f"Invalid date_preset: {date_preset}")
    try:
        d_from, d_to = resolve_range(date_preset, date_from, date_to)
        channel_key = normalise_channel(channel)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not d_from or not d_to:
        raise HTTPException(status_code=422, detail="date_from and date_to are required for a custom range")
    if d_from > d_to:
        raise HTTPException(status_code=422, detail="date_from must not be after date_to")

    tid = current_user.tenant_id
    start, end, _, _ = ist_range_to_utc(d_from, d_to)
    prev_from, prev_to = previous_period(d_from, d_to)
    prev_start, prev_end, _, _ = ist_range_to_utc(prev_from, prev_to)
    p = Params(
        tid=tid,
        d_from=d_from,
        d_to=d_to,
        start=start,
        end=end,
        prev_from=prev_from,
        prev_to=prev_to,
        prev_start=prev_start,
        prev_end=prev_end,
        property_id=property_id or None,
        channel=channel_key,
        scope_user_id=(agent_id or None) if wide else current_user.id,
        tenant_wide=wide,
        can_bookings="bookings.read" in caps,
        can_revenue="revenue.read" in caps,
    )

    if tab == "sales":
        return svc.sales(db, p)
    if tab == "bookings":
        return svc.bookings_revenue(db, p, booking_agenda_service.tenant_today(db, tid))
    if tab == "payments":
        return svc.payments(db, p, booking_agenda_service.tenant_today(db, tid))
    if tab == "marketing":
        return svc.marketing(db, p)
    if tab == "concierge":
        return team.concierge(db, p)
    tenant = db.query(Tenant).filter_by(id=tid).first()
    if tab == "unit_economics":
        return unit_economics_svc.unit_economics(db, tenant, p)
    return team.calls_team(db, p, tenant, viewer_id=current_user.id, tenant_wide=wide, can_qa="qa.read" in caps)
