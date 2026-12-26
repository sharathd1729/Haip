"""
Leads360 API — /api/v1/leads

Endpoints:
  GET  /leads                         — pipeline view (one card per inquiry)
  GET  /leads/attention               — late / due now / due today per lead + late counts per stage (from the work queue)
  GET  /leads/{inquiry_id}            — lead detail + timeline
  GET  /leads/{inquiry_id}/feed       — the lead page's one chronological thread (leads.read)
  POST /leads/{inquiry_id}/contact/reveal — unmasked phone/email, audited (guests.pii.reveal)
  POST /leads/{inquiry_id}/signals    — add identity signal (owner/manager/reservations)
  POST /leads/{inquiry_id}/refresh-summary — trigger async AI summary regen (all roles)
  POST /leads/{inquiry_id}/merge      — manual lead merge (owner/manager only)

Constitution checks:
  ✓ All endpoints require auth via get_current_user
  ✓ No LLM calls inline — all AI is async
  ✓ Phone never logged in plaintext
  ✓ DPDP consent auto-written in identity_service.add_signal()
  ✓ Cross-tenant isolation enforced in service layer (404 not 403 for detail)
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.leads import (
    AddSignalRequest, AddSignalResponse,
    LeadDetailSchema, LeadsListResponse, NeedsActionResponse,
    ManualLeadCreateRequest, ManualLeadCreateResponse,
    ManualMergeRequest, ManualMergeResponse,
    RefreshSummaryResponse,
)
from app.schemas.lead_feed import LeadFeedSchema, RevealContactResponse
from app.services import identity_service, inquiry_service, lead_feed_service, leads_service
from app.services.authz_service import get_capabilities, own_scope, require_capability
from app.services.date_presets import clean_date_str, resolve_range, VALID_PRESETS

router = APIRouter(prefix="/leads", tags=["leads360"])

def _visibility_scope(user: User, db: Session) -> Optional[str]:
    """Only a role holding leads.scope.all (owner and manager by default) sees the whole tenant's leads. Every other
    role is forced to their own assignments plus unclaimed leads -- confirmed live: Krisha's self-assigned lead was
    otherwise fully visible, thread and all, to every other agent on the same tenant."""
    return own_scope(db, user, "leads.scope.all")


# ── GET /leads ────────────────────────────────────────────────────────────────

@router.get("", response_model=LeadsListResponse)
def list_leads(
    stage: Optional[str] = Query(None, description="Filter by inquiry stage (or 'closed')"),
    property_id: Optional[str] = Query(None),
    assigned_to: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    occasion: Optional[str] = Query(None),
    date_from: Optional[str] = Query(None, description="Enquiry date ISO string (created_at)"),
    date_to: Optional[str] = Query(None, description="Enquiry date ISO string (created_at)"),
    enquiry_date_preset: Optional[str] = Query(None, description="last_7d|last_14d|custom"),
    checkin_date_from: Optional[str] = Query(None, description="ISO date string"),
    checkin_date_to: Optional[str] = Query(None, description="ISO date string"),
    checkin_date_preset: Optional[str] = Query(None, description="next_7d|next_14d|next_30d|last_7d|last_14d|custom"),
    booked_date_from: Optional[str] = Query(None, description="ISO date string"),
    booked_date_to: Optional[str] = Query(None, description="ISO date string"),
    autopilot: Optional[str] = Query(None, description="'moved' = leads whose current stage the autopilot set"),
    lead_type: Optional[str] = Query(None, description="guest,b2b,partner (comma-separated)"),
    came_from: Optional[str] = Query(None, description="paid | organic | unknown (derived, lead_paid)"),
    validity: Optional[str] = Query(None, description="valid | invalid | not_reviewed (lead_validity: a person's review, else the rule)"),
    tag: Optional[str] = Query(None, description="one AI/lead tag from services/lead_tags.VOCABULARY, e.g. 'anniversary'"),
    people: Optional[str] = Query(None, description="leads (default: shared a phone, not a business) | all (every enquiry incl. plain DMs)"),
    view: Optional[str] = Query(None, description="new (not attended) | attended (everyone else: the stage columns) | booked (booked / past guests) | business (partners & vendors)"),
    ids: Optional[str] = Query(None, description="Only these enquiries (comma-separated ids, max 200): the Leads list's "
                                                 "quick lists from GET /leads/attention. Stage counts ignore it."),
    sort: Optional[str] = Query(None, description="updated (default: last changed first) | newest (the newest enquiry first; "
                                                   "the Leads board, owner 14 Dec 2026)"),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LeadsListResponse:
    """
    Return paginated pipeline view. One row per inquiry.
    A guest with 2 open inquiries appears as 2 rows.
    AI summaries are read from DB — never generated inline.

    Date presets are resolved server-side in IST (restructure plan §3.1) --
    HAIP is India-only, so a client-timezone-driven "last 7 days" risks
    silently shifting by a day.
    """
    if autopilot is not None and autopilot != "moved":
        raise HTTPException(status_code=422, detail="Invalid autopilot filter: use 'moved'")
    if sort not in (None, "updated", "newest"):
        raise HTTPException(status_code=422, detail="sort must be updated or newest")
    from app.services import lead_list_extras
    try:
        lead_list_extras.parse_types(lead_type)
        lead_list_extras.check_came_from(came_from)
        people = lead_list_extras.check_people(people)
        view = lead_list_extras.check_view(view)
        from app.services.lead_validity import check_value
        check_value(validity)
        from app.services.lead_tags import check as check_tag
        tag = check_tag(tag)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    for preset, name in ((enquiry_date_preset, "enquiry_date_preset"), (checkin_date_preset, "checkin_date_preset")):
        if preset and preset not in VALID_PRESETS:
            raise HTTPException(status_code=422, detail=f"Invalid {name}: {preset}")

    try:
        date_from, date_to = resolve_range(enquiry_date_preset, date_from, date_to)
        checkin_date_from, checkin_date_to = resolve_range(checkin_date_preset, checkin_date_from, checkin_date_to)
        booked_date_from = clean_date_str(booked_date_from)
        booked_date_to = clean_date_str(booked_date_to)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid date: {exc}")

    inquiry_ids: Optional[list[str]] = None
    if ids is not None:
        inquiry_ids = [x.strip() for x in ids.split(",") if x.strip()]
        if len(inquiry_ids) > 200:
            raise HTTPException(status_code=422, detail="ids: at most 200 enquiries")

    scope = _visibility_scope(current_user, db)
    res = leads_service.get_leads_pipeline(
        db=db,
        tenant_id=current_user.tenant_id,
        stage=stage,
        property_id=property_id,
        assigned_to=assigned_to,
        source=source,
        occasion=occasion,
        date_from=date_from,
        date_to=date_to,
        checkin_date_from=checkin_date_from,
        checkin_date_to=checkin_date_to,
        booked_date_from=booked_date_from,
        booked_date_to=booked_date_to,
        page=page,
        page_size=page_size,
        scope_user_id=scope,
        autopilot=autopilot,
        lead_type=lead_type,
        came_from=came_from,
        validity=validity,
        tag=tag,
        people=people,
        view=view,
        inquiry_ids=inquiry_ids,
        sort=sort,
    )
    res.scope = "mine_and_unassigned" if scope else "team"   # the one visibility rule, said on the page and in reports
    return res


@router.get("/attention")
def lead_attention(
    mine: bool = Query(False, description="Owners and managers: only my leads (others always see their own)"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Which leads are late, due now or due today, and how many are late in each stage: the Leads list's groups, stage
    chips and quick lists. Read from the work queue (My day's one source), same visibility as the list."""
    from app.models.tenant import Tenant
    from app.services import lead_attention
    tenant = db.query(Tenant).filter_by(id=current_user.tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Workspace not found")
    scope = _visibility_scope(current_user, db) or (current_user.id if mine else None)
    return lead_attention.summary(db, tenant, scope)


@router.get("/queue-summary")
def queue_summary(
    property_id: Optional[str] = Query(None),
    assigned_to: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    occasion: Optional[str] = Query(None),
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    enquiry_date_preset: Optional[str] = Query(None),
    checkin_date_from: Optional[str] = Query(None),
    checkin_date_to: Optional[str] = Query(None),
    checkin_date_preset: Optional[str] = Query(None),
    booked_date_from: Optional[str] = Query(None),
    booked_date_to: Optional[str] = Query(None),
    lead_type: Optional[str] = Query(None),
    came_from: Optional[str] = Query(None),
    validity: Optional[str] = Query(None),
    tag: Optional[str] = Query(None),
    people: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Every count above the Leads list in one call: stage chips, New (valid / needs details), not assigned, Instagram
    ads, "check-in in 2 weeks and not booked". Same filters and the same visibility rule as GET /leads."""
    from app.services import lead_list_extras
    from app.services.lead_validity import check_value
    from app.services.lead_tags import check as check_tag
    try:
        lead_list_extras.parse_types(lead_type)
        lead_list_extras.check_came_from(came_from)
        people = lead_list_extras.check_people(people)
        check_value(validity)
        tag = check_tag(tag)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    for preset, name in ((enquiry_date_preset, "enquiry_date_preset"), (checkin_date_preset, "checkin_date_preset")):
        if preset and preset not in VALID_PRESETS:
            raise HTTPException(status_code=422, detail=f"Invalid {name}: {preset}")
    try:
        date_from, date_to = resolve_range(enquiry_date_preset, date_from, date_to)
        checkin_date_from, checkin_date_to = resolve_range(checkin_date_preset, checkin_date_from, checkin_date_to)
        booked_date_from = clean_date_str(booked_date_from)
        booked_date_to = clean_date_str(booked_date_to)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid date: {exc}")
    return leads_service.get_queue_summary(
        db, current_user.tenant_id, property_id=property_id, assigned_to=assigned_to, source=source,
        occasion=occasion, date_from=date_from, date_to=date_to, checkin_date_from=checkin_date_from,
        checkin_date_to=checkin_date_to, booked_date_from=booked_date_from, booked_date_to=booked_date_to,
        scope_user_id=_visibility_scope(current_user, db), lead_type=lead_type, came_from=came_from,
        validity=validity, tag=tag, people=people,
    )


@router.get("/stage-ids")
def stage_ids(
    stage: str = Query(..., min_length=1, max_length=80),
    limit: int = Query(200, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """One stage's lead ids (last changed first) and its total: for "lead 3 of 40" on the lead page."""
    return leads_service.get_stage_ids(
        db, current_user.tenant_id, stage, scope_user_id=_visibility_scope(current_user, db), limit=limit
    )


@router.get("/segments")
def lead_segments(refresh: bool = Query(False), current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Ready-made segments (the campaign presets, same counts a campaign would reach) and open leads per AI tag
    (services/lead_segments.py). Owner / manager: counts across the whole team. Declared before /{inquiry_id}."""
    from app.services import lead_segments

    if "leads.manage" not in get_capabilities(db, current_user):
        raise HTTPException(status_code=403, detail="Segments are for owners and managers.")
    return lead_segments.overview(db, current_user.tenant_id, use_cache=not refresh)


@router.get("/tags")
def lead_tag_vocabulary(current_user: User = Depends(get_current_user)):
    """The tags the AI may put on a lead (and a filter may ask for), grouped. Declared before /{inquiry_id}."""
    from app.services.lead_tags import VOCABULARY

    return {"groups": [{"label": k, "tags": list(v)} for k, v in VOCABULARY.items()]}


# ── GET /leads/needs-action — default Leads view ─────────────────────────────
# Declared before /{inquiry_id} so "needs-action" isn't parsed as a lead id.

@router.get("/needs-action", response_model=NeedsActionResponse)
def needs_action(
    window_days: int = Query(14, ge=1, le=60, description="Only leads active in the last N days"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Open leads grouped by the next thing an agent should do: send the
    ready AI reply, reply to a waiting guest, call a guest who shared a
    number, or pick up an AI-flagged follow-up. Same visibility rule as the
    board: non-owner/manager roles see their own and unclaimed leads."""
    return leads_service.get_needs_action(
        db,
        tenant_id=current_user.tenant_id,
        scope_user_id=_visibility_scope(current_user, db),
        window_days=window_days,
    )


# ── POST /leads — manual lead entry ──────────────────────────────────────────

@router.post("", response_model=ManualLeadCreateResponse, status_code=status.HTTP_201_CREATED)
def create_manual_lead(
    body: ManualLeadCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ManualLeadCreateResponse:
    """
    Agent-entered lead -- no inbound message/call to auto-create from.
    Resolves/creates the guest via identity_service (same GID resolution
    every other creation path uses) and routes the new inquiry to the
    tenant's real "valid lead" pipeline stage.
    """
    if not body.phone and not body.email:
        raise HTTPException(
            status_code=422,
            detail="Provide at least a phone number or email to add a lead.",
        )
    try:
        inquiry = inquiry_service.create_manual_lead(
            db=db,
            tenant_id=current_user.tenant_id,
            actor_user_id=current_user.id,
            guest_name=body.guest_name,
            phone=body.phone,
            email=body.email,
            source=body.source,
            property_id=body.property_id,
            check_in=body.check_in,
            check_out=body.check_out,
            adults=body.adults,
            children=body.children,
            occasion=body.occasion,
            budget=body.budget,
            assigned_to=body.assigned_to,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    return ManualLeadCreateResponse(
        inquiry_id=inquiry.id,
        guest_id=inquiry.guest_id,
        stage_key=inquiry.pipeline_stage.key if inquiry.pipeline_stage else None,
    )


# ── GET /leads/{inquiry_id} ───────────────────────────────────────────────────

@router.get("/{inquiry_id}", response_model=LeadDetailSchema)
def get_lead(
    inquiry_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LeadDetailSchema:
    """
    Full lead detail: card data + unified timeline (capped at 50 entries) +
    quote history + property interest.
    Returns 404 if inquiry not found or belongs to another tenant.
    """
    detail = leads_service.get_lead_detail(
        db=db,
        tenant_id=current_user.tenant_id,
        inquiry_id=inquiry_id,
        scope_user_id=_visibility_scope(current_user, db),
    )
    if detail is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")
    return detail


# ── GET /leads/{inquiry_id}/feed ──────────────────────────────────────────────

@router.get("/{inquiry_id}/feed", response_model=LeadFeedSchema)
def get_lead_feed(
    inquiry_id: str,
    current_user: User = Depends(require_capability("leads.read")),
    db: Session = Depends(get_db),
) -> LeadFeedSchema:
    """Messages, calls, quotes, bookings, stage changes, tasks and merges of this lead in one list, oldest first, capped
    at 50 (`capped` = older items exist). Message text needs conversations.read, booking amounts bookings.read.
    404 when the lead is another workspace's, or (for a scoped role) a teammate's."""
    feed = lead_feed_service.get_lead_feed(
        db, current_user.tenant_id, inquiry_id,
        scope_user_id=_visibility_scope(current_user, db), capabilities=get_capabilities(db, current_user),
    )
    if feed is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")
    return feed


# ── POST /leads/{inquiry_id}/contact/reveal ───────────────────────────────────

@router.post("/{inquiry_id}/contact/reveal", response_model=RevealContactResponse)
def reveal_lead_contact(
    inquiry_id: str,
    current_user: User = Depends(require_capability("guests.pii.reveal")),
    db: Session = Depends(get_db),
) -> RevealContactResponse:
    """The lead page shows a masked number; this returns the real one and writes a `guest.pii.reveal` audit row."""
    out = lead_feed_service.reveal_contact(
        db, current_user.tenant_id, inquiry_id, actor_user_id=current_user.id, scope_user_id=_visibility_scope(current_user, db),
    )
    if out is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")
    return RevealContactResponse(**out)


# ── POST /leads/{inquiry_id}/signals ─────────────────────────────────────────

@router.post("/{inquiry_id}/signals", response_model=AddSignalResponse)
def add_signal(
    inquiry_id: str,
    body: AddSignalRequest,
    current_user: User = Depends(require_capability("guests.identity")),
    db: Session = Depends(get_db),
) -> AddSignalResponse:
    """
    Add an identity signal to the guest linked to this inquiry.
    Needs guests.identity (owner, manager, reservations by default).
    Automatically writes DPDP Consent row for phone/email signals.
    """

    # Resolve inquiry → guest_id (with tenant isolation)
    from app.models.inquiry import Inquiry
    inquiry = db.query(Inquiry).filter_by(
        id=inquiry_id, tenant_id=current_user.tenant_id
    ).first()
    if not inquiry:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

    try:
        confidence = identity_service.add_signal(
            db=db,
            tenant_id=current_user.tenant_id,
            guest_id=str(inquiry.guest_id),
            signal_type=body.type,
            value=body.value,
            source="agent_manual",
            actor_user_id=str(current_user.id),
        )
        db.commit()
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    completeness = leads_service.get_profile_completeness(
        db, current_user.tenant_id, str(inquiry.guest_id)
    )
    from app.models.guest_identity import GuestIdentity
    signals = [
        row.identity_type
        for row in db.query(GuestIdentity.identity_type)
        .filter_by(tenant_id=current_user.tenant_id, guest_id=str(inquiry.guest_id))
        .all()
    ]

    return AddSignalResponse(
        profile_completeness_pct=completeness,
        identity_signals=signals,
        confidence=confidence,
    )


# ── POST /leads/{inquiry_id}/refresh-summary ──────────────────────────────────

@router.post("/{inquiry_id}/refresh-summary", response_model=RefreshSummaryResponse)
def refresh_summary(
    inquiry_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RefreshSummaryResponse:
    """
    Trigger immediate async regeneration of the AI summary for this lead.
    Bypasses the message debounce; at most one run per lead every 2 minutes
    (queued=false inside that cooldown). All roles allowed.
    """
    # Verify inquiry belongs to this tenant
    from app.models.inquiry import Inquiry
    inquiry = db.query(Inquiry).filter_by(
        id=inquiry_id, tenant_id=current_user.tenant_id
    ).first()
    if not inquiry:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

    queued = leads_service.trigger_summary_refresh(
        db=db,
        inquiry_id=inquiry_id,
        tenant_id=current_user.tenant_id,
        source="manual",
    )
    return RefreshSummaryResponse(queued=queued, inquiry_id=inquiry_id)


# ── POST /leads/{inquiry_id}/merge ────────────────────────────────────────────

@router.post("/{inquiry_id}/merge", response_model=ManualMergeResponse)
def merge_leads(
    inquiry_id: str,
    body: ManualMergeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ManualMergeResponse:
    """
    Manually merge two leads (inquiries) into one.
    Needs leads.merge (owner and manager by default).
    The inquiry_id in the URL path is the survivor.
    """
    if "leads.merge" not in get_capabilities(db, current_user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Your role is not permitted to merge leads.")

    from app.models.inquiry import Inquiry
    tid = current_user.tenant_id

    survivor_inq = db.query(Inquiry).filter_by(id=inquiry_id, tenant_id=tid).first()
    deprecated_inq = db.query(Inquiry).filter_by(
        id=body.merge_with_inquiry_id, tenant_id=tid
    ).first()

    if not survivor_inq:
        raise HTTPException(status_code=404, detail="Survivor lead not found")
    if not deprecated_inq:
        raise HTTPException(status_code=404, detail="Lead to merge not found")
    if survivor_inq.guest_id == deprecated_inq.guest_id:
        raise HTTPException(status_code=422, detail="Both inquiries already belong to the same guest")

    identity_service.merge_guests(
        db=db,
        tenant_id=tid,
        survivor_id=str(survivor_inq.guest_id),
        deprecated_id=str(deprecated_inq.guest_id),
        actor_user_id=current_user.id,
        reason="manual",
    )
    db.commit()

    return ManualMergeResponse(
        merged=True,
        survivor_inquiry_id=inquiry_id,
        deprecated_inquiry_id=body.merge_with_inquiry_id,
    )
