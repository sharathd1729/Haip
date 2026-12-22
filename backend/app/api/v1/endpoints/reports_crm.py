"""CRM reports on the Reports page (22 Oct 2026). Owner / manager with analytics.read, like the other reports; IST days.

GET /reports/daily-validation?date=YYYY-MM-DD     per agent + total: received, handled, in a valid stage, conversions
                                                  (automatic) apart from reviewed / valid / not valid / not yet reviewed
                                                  (a person's review). Default today (IST). lead_daily_report.
GET /reports/checkin-coverage?from=&to=           valid guest enquiries per upcoming check-in date and per weekend
                                                  (Fri-Sun) against a target of 5, with the booked vehicles. Default: today
                                                  to the 6th weekend; at most 120 days. checkin_coverage.
GET /reports/outcome-reasons?from=&to=&basis=     "Why we win / lose": won and lost leads by reason (confirmed apart from the
                                                  AI's unconfirmed proposals), by closed date (default) or check-in date.
                                                  Default: the last 30 days. lead_outcome_report.
GET /reports/checkin-months?months=6&start=YYYY-MM per check-in month: enquiries, valid, won, lost (+ top reasons), open,
                                                  booked revenue (revenue.read, else restricted) + a "Date not given yet"
                                                  row. Default start: two months before this one (IST). checkin_month_report.
GET /reports/leads?preset=|from=&to=              the Leads tab: how many, valid / invalid and why, waiting, where from
                                                  (the workspace's own sources), each day of the month. lead_source_daily.
GET /reports/lead-source-daily?month=YYYY-MM     Daily report: per IST day x source, valid / invalid + # leads
GET /reports/lead-source-daily/day?date=          the people behind one day
GET /reports/lead-source-daily.xlsx?month=        the month in Excel (also reports.export)
GET/PUT /reports/lead-source-daily/settings       the workspace's sources (lead_sources) + ad opening lines (owner / manager,
                                                  audited reports.lead_source_changed)
POST /reports/lead-source-daily/preview           what a changed list would do to this month (no writes)
GET/PUT /reports/daily-lead-email/settings        the 11:00 IST daily lead report email + 10:30 reminder (lead_report_email;
                                                  owner/manager; audited reports.daily_lead_email_changed)
"""
from datetime import date, datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.user import User
from app.services import checkin_coverage, lead_daily_report, lead_outcome_report
from app.services.authz_service import require_capability
from app.services.date_presets import IST

router = APIRouter(prefix="/reports", tags=["reports"])
_OWNERS = require_capability("reports.business")


def _today() -> date:
    return datetime.now(IST).date()


def _day(value: Optional[str], name: str) -> Optional[date]:
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        raise HTTPException(status_code=422, detail=f"Invalid {name}: use YYYY-MM-DD")


@router.get("/daily-validation")
def daily_validation(day: Optional[str] = Query(None, alias="date"), current_user: User = Depends(_OWNERS),
                     _c=Depends(require_capability("analytics.read")), db: Session = Depends(get_db)) -> dict:
    return lead_daily_report.build(db, current_user.tenant_id, _day(day, "date") or _today())


@router.get("/checkin-coverage")
def checkin_coverage_report(d_from: Optional[str] = Query(None, alias="from"), d_to: Optional[str] = Query(None, alias="to"),
                            current_user: User = Depends(_OWNERS), _c=Depends(require_capability("analytics.read")),
                            db: Session = Depends(get_db)) -> dict:
    start, end = checkin_coverage.default_range(_today())
    start, end = _day(d_from, "from") or start, _day(d_to, "to") or end
    try:
        return checkin_coverage.build(db, current_user.tenant_id, start, end)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/outcome-reasons")
def outcome_reasons(d_from: Optional[str] = Query(None, alias="from"), d_to: Optional[str] = Query(None, alias="to"),
                    basis: str = Query("closed", pattern="^(closed|checkin)$"), current_user: User = Depends(_OWNERS),
                    _c=Depends(require_capability("analytics.read")), db: Session = Depends(get_db)) -> dict:
    from datetime import timedelta
    end = _day(d_to, "to") or _today()
    start = _day(d_from, "from") or end - timedelta(days=29)
    try:
        return lead_outcome_report.build(db, current_user.tenant_id, start, end, basis)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/checkin-months")
def checkin_months(months: int = Query(6, ge=1, le=12), start: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}$"),
                   current_user: User = Depends(_OWNERS), _c=Depends(require_capability("analytics.read")),
                   db: Session = Depends(get_db)) -> dict:
    from app.models.tenant import Tenant
    from app.services import checkin_month_report
    from app.services.authz_service import has_capability
    try:
        first = checkin_month_report.parse_month(start) or checkin_month_report.default_start(_today())
    except ValueError:
        raise HTTPException(status_code=422, detail="Invalid start: use YYYY-MM")
    tenant = db.query(Tenant).filter_by(id=current_user.tenant_id).first()
    return checkin_month_report.build(db, tenant, first, months, money=has_capability(db, current_user, "revenue.read"))


def _tenant(db: Session, user: User):
    from app.models.tenant import Tenant
    return db.query(Tenant).filter_by(id=user.tenant_id).first()


def _lead_source(db: Session, user: User, month: Optional[str]) -> tuple:
    from app.services import lead_source_daily
    try:
        first = lead_source_daily.parse_month(month, _today())
    except ValueError:
        raise HTTPException(status_code=422, detail="Invalid month: use YYYY-MM")
    tenant = _tenant(db, user)
    return tenant, lead_source_daily.build(db, tenant, first, _today())


@router.get("/lead-source-daily")
def lead_source_daily_report(month: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}$"), current_user: User = Depends(_OWNERS),
                             _c=Depends(require_capability("analytics.read")), db: Session = Depends(get_db)) -> dict:
    return _lead_source(db, current_user, month)[1]


@router.get("/leads")
def leads_summary(preset: str = Query("today", pattern="^(today|yesterday|last_7d|this_month|last_month)$"),
                  d_from: Optional[str] = Query(None, alias="from"), d_to: Optional[str] = Query(None, alias="to"),
                  current_user: User = Depends(_OWNERS), _c=Depends(require_capability("analytics.read")),
                  db: Session = Depends(get_db)) -> dict:
    from app.services import lead_source_daily
    from app.services.date_presets import resolve_preset
    start, end = _day(d_from, "from"), _day(d_to, "to")
    if not (start and end):
        start, end = resolve_preset(preset)
    if end < start or (end - start).days > 92:
        raise HTTPException(status_code=422, detail="Pick at most three months, start before end.")
    return lead_source_daily.summary(db, _tenant(db, current_user), start, min(end, _today()))


@router.get("/lead-source-daily/day")
def lead_source_day(day: str = Query(..., alias="date"), current_user: User = Depends(_OWNERS),
                    _c=Depends(require_capability("analytics.read")), db: Session = Depends(get_db)) -> dict:
    from app.services import lead_source_daily
    return lead_source_daily.day_detail(db, _tenant(db, current_user), _day(day, "date"))


@router.get("/lead-source-daily.xlsx")
def lead_source_daily_xlsx(month: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}$"), current_user: User = Depends(_OWNERS),
                           _c=Depends(require_capability("analytics.read")), _e=Depends(require_capability("reports.export")),
                           db: Session = Depends(get_db)):
    from fastapi.responses import Response
    from app.services import lead_source_daily
    tenant, report = _lead_source(db, current_user, month)
    body = lead_source_daily.to_xlsx(report, tenant.brand_name or tenant.name)
    return Response(content=body, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="lead-source-{report["month"]}.xlsx"'})


class LeadSourceIn(BaseModel):
    key: Optional[str] = Field(default=None, max_length=40)
    name: str = Field(max_length=80)
    rules: list[str] = Field(max_length=12)


class LeadSourceSettingsIn(BaseModel):
    sources: Optional[list[LeadSourceIn]] = Field(default=None, max_length=40)
    ad_lines: Optional[list[str]] = None   # Instagram ads' ready-made first messages (ad_opening_lines)


@router.get("/lead-source-daily/settings")
def get_lead_source_settings(current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    from app.services import ad_opening_lines, lead_sources
    tenant = _tenant(db, current_user)
    cfg = lead_sources.settings_of(tenant)
    return {**cfg, "rules": [{"key": k, "label": v[0]} for k, v in lead_sources.RULES.items()],
            "ad_line_suggestions": ad_opening_lines.suggestions(db, tenant.id, cfg["ad_lines"])}


@router.put("/lead-source-daily/settings")
def put_lead_source_settings(body: LeadSourceSettingsIn, current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    from app.services import lead_sources
    data = body.model_dump(exclude_none=True)
    problem = lead_sources.check(data)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    out = lead_sources.put_settings(db, _tenant(db, current_user), current_user, data)
    db.commit()
    return out


@router.post("/lead-source-daily/preview")
def preview_lead_sources(body: LeadSourceSettingsIn, current_user: User = Depends(_OWNERS),
                         _c=Depends(require_capability("analytics.read")), db: Session = Depends(get_db)) -> dict:
    from app.services import lead_source_daily, lead_sources
    data = body.model_dump(exclude_none=True)
    problem = lead_sources.check(data)
    if problem or "sources" not in data:
        raise HTTPException(status_code=422, detail=problem or "Send the sources to preview.")
    return lead_source_daily.preview(db, _tenant(db, current_user), data["sources"], _today())


class DailyLeadEmailIn(BaseModel):
    enabled: Optional[bool] = None
    hour: Optional[int] = Field(default=None, ge=0, le=23)
    minute: Optional[int] = Field(default=None, ge=0, le=59)
    reminder: Optional[bool] = None
    lead_source: Optional[bool] = None


@router.get("/daily-lead-email/settings")
def get_daily_lead_email(current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    from app.models.tenant import Tenant
    from app.services import lead_report_email
    return lead_report_email.settings_of(db.query(Tenant).filter_by(id=current_user.tenant_id).first())


@router.put("/daily-lead-email/settings")
def put_daily_lead_email(body: DailyLeadEmailIn, current_user: User = Depends(_OWNERS), db: Session = Depends(get_db)) -> dict:
    """Owner / manager. Audited reports.daily_lead_email_changed. The email goes to owners + managers at hour:minute IST,
    the reminder to reservations / concierge 30 minutes before (lead_report_email)."""
    from app.models.tenant import Tenant
    from app.services import lead_report_email
    tenant = db.query(Tenant).filter_by(id=current_user.tenant_id).first()
    out = lead_report_email.put_settings(db, tenant, current_user, body.model_dump(exclude_none=True))
    db.commit()
    return out
