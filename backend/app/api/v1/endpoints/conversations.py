import hashlib
import uuid
import re
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from sqlalchemy import func, update
from sqlalchemy.orm import Session
from typing import List, Optional
from app.core.database import get_db
from app.api.v1.deps import get_current_user
from app.services.authz_service import require_capability
from app.models.user import User
from app.models.conversation import Conversation, Message, MessageDeliveryState, MessageDirection
from app.schemas.conversation import MessageOut, SendMessageRequest, AIDraftRequest, ConversationOut, SendTemplateRequest, ApproveDraftRequest, RejectDraftRequest, RewriteDraftRequest, ComposerRewriteRequest
from app.workers.tasks.concierge_draft import concierge_draft
from app.services import ai_draft_expiry, ai_draft_outcomes_service
import structlog

log = structlog.get_logger()
router = APIRouter(prefix="/conversations", tags=["conversations"])


def visible_conversation(conversation_id: str, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)) -> str:
    """404 unless this person sees the chat in their Inbox list (inbox_service.apply_access: the role's channel keys and
    conversations.scope.all). Guards every action on one chat by id, so an id from elsewhere opens nothing."""
    from app.services import inbox_service
    q = db.query(Conversation.id).filter(Conversation.id == conversation_id,
                                         Conversation.tenant_id == current_user.tenant_id)
    if inbox_service.apply_access(db, q, current_user).first() is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conversation_id


_VISIBLE = Depends(visible_conversation)

# Maximum length for Idempotency-Key header values
_IDEMPOTENCY_KEY_MAX_LEN = 64
# Deduplication window
_IDEMPOTENCY_WINDOW_HOURS = 24


def _refuse_personal_bridge(conv: Conversation) -> None:
    """409 for a thread mirrored from the read-only personal WhatsApp bridge: the agent talks to this guest on their own phone,
    and anything sent here would go out from the official WhatsApp number instead. Internal notes are not sends."""
    if conv is not None and conv.is_personal_bridge:
        raise HTTPException(status_code=409, detail={
            "code": "personal_bridge_read_only",
            "message": "This chat is on the agent's personal WhatsApp. Reply from that phone; HAIP only mirrors it.",
        })


def _validate_iso_cursor(value: str, param_name: str) -> None:
    """Validate a `before` pagination cursor is a real ISO timestamp. 422s on
    a malformed cursor rather than silently returning an unfiltered (or
    empty) page. Validation only -- callers compare the raw string, not a
    parsed datetime, wherever the target column is itself string-typed
    (Conversation.last_message_at) rather than DateTime."""
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=422, detail=f"Invalid `{param_name}` timestamp")


def _parse_cursor(value: str, param_name: str) -> datetime:
    """Same validation as _validate_iso_cursor, returning the parsed
    datetime -- for comparing against genuine DateTime columns
    (Message.created_at), unlike Conversation.last_message_at which is
    string-typed and must be compared as a string (see that column's
    definition)."""
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=422, detail=f"Invalid `{param_name}` timestamp")


_LABEL_RE = re.compile(r"^[\w &\-]{1,24}$")


def _clean_label(value: str) -> str | None:
    """A chat label as stored: trimmed, single spaces, letters/digits/space/&/- only, 1-24 characters; else None."""
    v = " ".join((value or "").split())
    return v if v and _LABEL_RE.match(v) and '"' not in v else None


@router.get("/labels")
def list_labels(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The workspace's chat labels with how many open conversations carry each, most used first."""
    from collections import Counter
    counts: Counter = Counter()
    from app.services import inbox_service
    rows = (inbox_service.apply_access(db, db.query(Conversation.labels), current_user)
            .filter(Conversation.tenant_id == current_user.tenant_id, Conversation.is_open.is_(True),
                    Conversation.labels.isnot(None))
            .limit(5000).all())
    for (labels,) in rows:
        for lab in labels or []:
            counts[lab] += 1
    return [{"label": k, "count": v} for k, v in counts.most_common(50)]


@router.get("", response_model=List[ConversationOut])
def list_conversations(
    channel: str = None,
    source: str = None,
    is_open: bool = None,
    view: str | None = Query(None, pattern="^(needs_reply|unassigned|mine)$",
                             description="Inbox filter chip: needs_reply | unassigned | mine"),
    sort: str = Query(default="smart", pattern="^(smart|recent|unread)$"),
    limit: int = Query(default=50, le=200),
    before: str | None = Query(None, description="ISO timestamp cursor (last_message_at) -- return conversations older than this, for 'load more'"),
    label: str | None = Query(None, max_length=24, description="Only conversations carrying this chat label"),
    include_outreach: bool = Query(False, description="Also list threads holding only our campaign / automated sends"),
    folder: str | None = Query(None, pattern="^(needs_you|ai_handling|my_whatsapp|done|other)$",
                               description="Inbox tab (inbox_service.state_parts): needs_you | ai_handling | my_whatsapp | done | other"),
    needs_approval: bool = Query(False, description="Only chats holding an AI draft that waits for a person"),
    stage_id: str | None = Query(None, max_length=64, description="Only chats whose lead is in this pipeline stage"),
    heat: str | None = Query(None, pattern="^(hot|warm|cold)$", description="When the guest last wrote: hot <48h, warm <7d, cold older"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import case, func, or_
    from sqlalchemy.orm import joinedload
    from app.services import inbox_service as _inbox
    # MCP calls this function directly, where an omitted default is a Query() object, not None.
    folder, stage_id, heat = (v if isinstance(v, str) else None for v in (folder, stage_id, heat))
    needs_approval = needs_approval is True
    if folder == "my_whatsapp":
        source = "personal_bridge"   # the agents' own WhatsApp chats, mirrored read-only
    q = _inbox.apply_access(db, db.query(Conversation).filter_by(tenant_id=current_user.tenant_id), current_user)
    if include_outreach is not True:                 # MCP calls this function directly, where the default is a Query() object
        q = q.filter(_inbox.not_outreach_only(current_user.tenant_id))
    if channel:
        q = q.filter_by(channel=channel)
    if source:
        q = q.filter_by(source=source)
    else:
        # Personal-bridge conversations (whatsmeow, unofficial -- see
        # whatsapp_personal_service) share channel="whatsapp" with the
        # official Cloud API but aren't ready to mix into the main Inbox
        # yet (product decision) -- excluded here by default, reachable
        # only via an explicit ?source=personal_bridge request.
        q = q.filter(or_(Conversation.source.is_(None), Conversation.source != "personal_bridge"))
    if is_open is not None:
        q = q.filter_by(is_open=is_open)
    if isinstance(label, str) and label:   # MCP calls this function directly, where the default is a Query() object
        clean = _clean_label(label)
        if not clean:
            raise HTTPException(status_code=422, detail="Invalid label")
        # labels is a JSON list stored as text: match the quoted value so "VIP" never matches "VIP guest".
        from sqlalchemy import String, cast
        q = q.filter(cast(Conversation.labels, String).like(f'%"{clean}"%'))
    if view:
        from app.services import inbox_service
        q = inbox_service.apply_view(db, q, current_user.tenant_id, view, current_user.id)
    if folder or heat or needs_approval:
        from app.services import inbox_service
        q = inbox_service.apply_folder(db, q, current_user.tenant_id, folder=folder, heat=heat, needs_approval=needs_approval)
    if stage_id:
        from app.models.inquiry import Inquiry
        q = q.join(Inquiry, Inquiry.id == Conversation.inquiry_id).filter(
            Inquiry.tenant_id == current_user.tenant_id, Inquiry.stage_id == stage_id)
    if before:
        # last_message_at is a String column (not DateTime) -- compare the
        # raw ISO string. Same-format ISO-8601 sorts lexicographically
        # identically to chronological order, same reasoning leads_service
        # already relies on for its string-typed date filters.
        _validate_iso_cursor(before, "before")
        q = q.filter(Conversation.last_message_at < before)

    if sort in ("unread", "smart"):
        # unread_count column not yet in schema — sort by recency until tracking is added
        q = q.order_by(Conversation.last_message_at.desc().nullslast())
    else:
        q = q.order_by(Conversation.last_message_at.desc().nullslast())

    # Eager-load related objects to eliminate N+1 queries on serialization.
    q = q.options(
        joinedload(Conversation.guest),
        joinedload(Conversation.inquiry),
    )

    conversations = q.limit(limit).all()
    if not conversations:
        return []

    # Batch-fetch the latest message per conversation in one query (avoids N+1).
    # HAIP Inbox UI-fidelity pass, ticket 2: also carries direction, so
    # is_waiting_reply (latest message is inbound) is a free read off the
    # same row instead of a second query.
    conv_ids = [c.id for c in conversations]
    latest_rows = (
        db.query(Message.conversation_id, Message.body, Message.direction, Message.created_at)
        .filter(Message.conversation_id.in_(conv_ids), Message.tenant_id == current_user.tenant_id)
        .order_by(Message.conversation_id, Message.created_at.desc())
        .distinct(Message.conversation_id)
        .all()
    )
    # DISTINCT ON is PostgreSQL-only; elsewhere every row comes back newest first, so keep the first row per conversation.
    _first: dict = {}
    for row in latest_rows:
        _first.setdefault(row.conversation_id, row)
    latest_rows = list(_first.values())
    preview_by_conv = {row.conversation_id: row.body for row in latest_rows}
    msg_time_by_conv = {row.conversation_id: row.created_at for row in latest_rows}
    waiting_reply_by_conv = {
        row.conversation_id: (row.direction.value if hasattr(row.direction, "value") else str(row.direction)) == "inbound"
        for row in latest_rows
    }
    # last_inbound_at (the WhatsApp 24 h window starts here) for the whole page in ONE grouped query, the same
    # definition as the detail endpoint; the list used to leave it null on every conversation.
    last_inbound_by_conv = dict(
        db.query(Message.conversation_id, func.max(Message.created_at))
        .filter(Message.conversation_id.in_(conv_ids), Message.tenant_id == current_user.tenant_id,
                Message.direction == MessageDirection.INBOUND)
        .group_by(Message.conversation_id)
        .all()
    )
    from app.services import inbox_service
    channels_by_guest = inbox_service.guest_channels(
        db, current_user.tenant_id, [c.guest_id for c in conversations],
    )

    # HAIP Inbox full-parity pass, ticket 1: a call never created a Message
    # row, so a guest's most recent touchpoint being a call (rather than a
    # chat message) never showed up as the list preview -- even once the
    # conversation itself correctly bumped to the top via
    # call_ingest.py::_bump_conversation_for_call. Batch-fetch the latest
    # Call per guest and use it as the preview whenever it's more recent
    # than the latest Message.
    from app.models.call import Call

    guest_ids_for_calls = [c.guest_id for c in conversations]
    latest_call_by_guest = {}
    if guest_ids_for_calls:
        call_rows = (
            db.query(Call.guest_id, Call.direction, Call.duration_seconds, Call.started_at)
            .filter(Call.guest_id.in_(guest_ids_for_calls), Call.tenant_id == current_user.tenant_id)
            .order_by(Call.guest_id, Call.started_at.desc())
            .distinct(Call.guest_id)
            .all()
        )
        latest_call_by_guest = {row.guest_id: row for row in call_rows}

    def _parse_dt(value) -> "datetime | None":
        if value is None:
            return None
        if isinstance(value, str):
            try:
                value = datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError:
                return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value

    def _call_preview_text(direction, duration_seconds) -> str:
        dir_str = direction.value if hasattr(direction, "value") else str(direction)
        if not duration_seconds:
            return "\U0001F4DE Missed call" if dir_str == "inbound" else "\U0001F4DE Call not answered"
        m, s = divmod(int(duration_seconds), 60)
        label = "Inbound" if dir_str == "inbound" else "Outbound"
        return f"\U0001F4DE {label} call · {m}m {s}s"

    # HAIP Inbox UI-fidelity pass, ticket 2: batch owner/stage/completeness/SLA.
    from app.models.user import User
    from app.models.pipeline_stage import PipelineStage
    from app.services import leads_service

    owner_ids = {c.assigned_to for c in conversations if c.assigned_to}
    owner_name_by_id = {}
    if owner_ids:
        owner_name_by_id = {
            row.id: row.name
            for row in db.query(User.id, User.name)
            .filter(User.tenant_id == current_user.tenant_id, User.id.in_(owner_ids))
            .all()
        }

    stage_ids = {c.inquiry.stage_id for c in conversations if c.inquiry and c.inquiry.stage_id}
    stage_by_id = {}
    if stage_ids:
        stage_by_id = {
            row.id: (row.key, row.label)
            for row in db.query(PipelineStage.id, PipelineStage.key, PipelineStage.label)
            .filter(PipelineStage.tenant_id == current_user.tenant_id, PipelineStage.id.in_(stage_ids))
            .all()
        }

    guest_ids = [c.guest_id for c in conversations]
    completeness_by_guest = leads_service._batch_completeness(db, current_user.tenant_id, guest_ids)

    # Phone-decline alert plan: which of these conversations has an open
    # "Guest declined phone number" Task (see concierge_draft.py's
    # _maybe_alert_phone_decline) -- one batched query, not N+1.
    from app.models.task import Task
    phone_decline_conv_ids = {
        row.conversation_id
        for row in db.query(Task.conversation_id).filter(
            Task.tenant_id == current_user.tenant_id,
            Task.conversation_id.in_(conv_ids),
            Task.is_done.is_(False),
            Task.title.ilike("Guest declined phone number%"),
        ).all()
    }

    def _sla_status(conv) -> "str | None":
        """30-min reply target, 80% = warning (same threshold as insight_detector.py's A2 detector), measured on the
        guest's CURRENT wait: the time since their latest unanswered message. It used to read Inquiry.first_response_at,
        which nothing writes, so every chat older than 30 minutes showed "SLA breached" forever, even after a person or
        the bot had replied. A chat whose guest is not waiting is on time."""
        if not conv.inquiry:
            return None
        if not waiting_reply_by_conv.get(conv.id, False):
            return "on_time"
        since = _parse_dt(msg_time_by_conv.get(conv.id))
        if since is None:
            return None
        elapsed_minutes = (datetime.now(timezone.utc) - since).total_seconds() / 60
        sla_minutes = 30
        if elapsed_minutes >= sla_minutes:
            return "breached"
        if elapsed_minutes >= sla_minutes * 0.8:
            return "warning"
        return "on_time"

    # T0.5: batch-fetch ad_title from each conversation's earliest message
    # carrying ad-attribution metadata (Meta only sets referral on the
    # message that actually originated from the ad).
    ad_rows = (
        db.query(Message.conversation_id, Message.channel_metadata)
        .filter(
            Message.conversation_id.in_(conv_ids),
            Message.tenant_id == current_user.tenant_id,
            Message.channel_metadata.isnot(None),
        )
        .order_by(Message.conversation_id, Message.created_at.asc())
        .distinct(Message.conversation_id)
        .all()
    )
    ad_title_by_conv = {}
    for row in ad_rows:
        referral = (row.channel_metadata or {}).get("referral") or {}
        ad_title = (referral.get("ads_context_data") or {}).get("ad_title")
        if ad_title:
            ad_title_by_conv[row.conversation_id] = ad_title

    # ai_mode on the wire = the mode the next reply will really use; the column only holds a per-thread "off".
    from app.models.tenant import Tenant
    from app.services import ai_mode_service
    tenant_row = db.get(Tenant, current_user.tenant_id)
    # The row's badge (AI / Needs you / Waiting on guest / Done): the same expression the tabs filter on.
    state_by_conv = inbox_service.row_states(db, current_user.tenant_id, conv_ids)
    drafts_waiting = inbox_service.draft_waiting(db, current_user.tenant_id, conv_ids)
    result = []
    for c in conversations:
        out = ConversationOut.model_validate(c)
        out.inbox_state = state_by_conv.get(c.id)
        out.has_ai_draft = c.id in drafts_waiting
        out.ai_mode = ai_mode_service.resolve_mode(tenant_row, c)
        out.can_send = ai_mode_service.staff_can_send(c)
        out.guest_name = c.guest.name if c.guest else None
        out.last_message = preview_by_conv.get(c.id)
        out.last_inbound_at = _parse_dt(last_inbound_by_conv.get(c.id))
        call_row = latest_call_by_guest.get(c.guest_id)
        if call_row:
            call_time = _parse_dt(call_row.started_at)
            msg_time = _parse_dt(msg_time_by_conv.get(c.id))
            if call_time and (not msg_time or call_time > msg_time):
                out.last_message = _call_preview_text(call_row.direction, call_row.duration_seconds)
        out.ad_title = ad_title_by_conv.get(c.id)
        out.is_waiting_reply = waiting_reply_by_conv.get(c.id, False)
        out.profile_completeness_pct = completeness_by_guest.get(c.guest_id)
        if c.assigned_to:
            out.assigned_owner_name = owner_name_by_id.get(c.assigned_to)
        if c.inquiry:
            if c.inquiry.stage_id and c.inquiry.stage_id in stage_by_id:
                out.stage_key, out.stage_label = stage_by_id[c.inquiry.stage_id]
            out.sla_status = _sla_status(c)
        out.has_phone_decline_alert = c.id in phone_decline_conv_ids
        out.guest_channels = channels_by_guest.get(c.guest_id, [])
        if out.is_waiting_reply:
            out.waiting_since = _parse_dt(msg_time_by_conv.get(c.id))
        out.ai_enabled = (c.ai_mode or "").lower() != "off"
        result.append(out)
    return result


@router.get("/counts")
def conversation_counts(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Counts for the Inbox filter chips, over the whole inbox -- the list
    itself is paginated, so counting client-side undercounted."""
    from app.services import inbox_service
    return {**inbox_service.view_counts(db, current_user.tenant_id, current_user.id, current_user),
            **inbox_service.folder_counts(db, current_user.tenant_id, current_user)}


def _iso(val) -> "str | None":
    if val is None:
        return None
    if isinstance(val, str):
        return val
    return val.isoformat()


def _resolve_media_url(m: Message) -> "str | None":
    """WhatsApp media (T1.2) is stored as an object-storage key, not a
    URL -- Meta's own download links are short-lived and can't be
    persisted directly. Presign on read. Instagram's media_url is
    already a direct (long-lived) Meta CDN link, stored as-is -- pass
    through unchanged."""
    if not m.media_url:
        return None
    if m.media_url.startswith("http://") or m.media_url.startswith("https://"):
        return m.media_url
    from app.services.media_storage import get_presigned_media_url
    return get_presigned_media_url(m.media_url)


def _msg_dict(m: Message) -> dict:
    body = m.body or ""
    return {
        "id": m.id,
        "text": body,
        "direction": m.direction.value if hasattr(m.direction, "value") else str(m.direction),
        "channel": m.channel.value if hasattr(m.channel, "value") else str(m.channel),
        "status": m.delivery_state.value if m.delivery_state and hasattr(m.delivery_state, "value") else str(m.delivery_state or ""),
        "delivery_state": m.delivery_state.value if m.delivery_state and hasattr(m.delivery_state, "value") else None,
        "delivery_error": m.delivery_error,
        "is_template": bool(isinstance(m.channel_metadata, dict) and m.channel_metadata.get("template_name")),
        "timestamp": _iso(m.created_at) or "",
        "sender_name": m.sender_name,
        "ai_drafted": m.is_ai_generated,
        # None = still pending a decision, True = approved & sent, False =
        # rejected. Never serialized before -- the frontend had no way to
        # tell an already-approved draft from a still-pending one, so the
        # Approve/Edit/Reject card kept showing forever even after the
        # reply had actually gone out to the guest.
        "was_approved": m.was_approved,
        # An AI draft nobody acted on, closed by ai_draft_expiry (was_approved is False too): shown collapsed, no actions.
        "draft_expired": ai_draft_expiry.is_expired(m),
        "ai_confidence": m.ai_confidence,
        "is_internal": m.is_internal,
        "replied_to_message_id": m.replied_to_message_id,
        "media_url": _resolve_media_url(m),   # T0.5 / T1.2
        "media_type": m.media_type,
        "shared_post_url": (m.channel_metadata or {}).get("shared_post_url"),
        "suggested_actions": m.suggested_actions or [],
    }


@router.get("/{conversation_id}/messages")
def get_messages(
    conversation_id: str,
    before: str | None = Query(None, description="ISO timestamp cursor -- return messages older than this, for 'load older'"),
    limit: int = Query(default=50, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Cursor-paginated "load older messages". get_conversation_detail's
    initial payload only carries the most recent `limit` messages -- this is
    how the thread reaches further back in history on scroll-up.

    Returns {messages, has_more} rather than a bare list (unlike
    list_conversations) since this endpoint was previously unused by the
    frontend -- no existing bare-array contract to preserve."""
    from app.services import inbox_service
    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if conv and not inbox_service.can_open(db, current_user, conv.id):
        conv = None
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    q = db.query(Message).filter_by(conversation_id=conversation_id, tenant_id=current_user.tenant_id)
    if before:
        q = q.filter(Message.created_at < _parse_cursor(before, "before"))

    messages = q.order_by(Message.created_at.desc()).limit(limit).all()
    messages.reverse()  # chronological order for display

    return {
        "messages": [_msg_dict(m) for m in messages],
        "has_more": len(messages) == limit,
    }


@router.get("/{conversation_id}/timeline", dependencies=[_VISIBLE])
def get_conversation_timeline_endpoint(
    conversation_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """HAIP Inbox prototype-wiring plan, ticket 2: messages + calls for this
    conversation's guest, merged into one chronological feed -- the data
    behind the inbox thread's Sarvam call-log cards alongside chat bubbles."""
    from app.services.conversation_timeline_service import get_conversation_timeline

    result = get_conversation_timeline(db, tenant_id=current_user.tenant_id, conversation_id=conversation_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return result


def _refresh_lead_summary(db, conv, tenant_id: str) -> None:
    """A message the team sends changes the lead's analysis too (what has been answered, what to do next).

    Only inbound messages used to refresh it -- and only when an AI draft was written for them -- so the analysis could go on
    describing a question the team had already answered. Debounced like every message-triggered refresh; never blocks a send.
    """
    inquiry_id = getattr(conv, "inquiry_id", None)
    if not inquiry_id:
        return
    try:
        from app.services.leads_service import trigger_summary_refresh
        trigger_summary_refresh(db, str(inquiry_id), tenant_id, source="message")
    except Exception as exc:
        log.warning("send_summary_refresh_skipped", conversation_id=str(conv.id), error=str(exc))


_WHATSAPP_WINDOW = timedelta(hours=24)


def _channel_value(conv) -> str:
    return str(conv.channel.value if hasattr(conv.channel, "value") else conv.channel)


def _whatsapp_window_open(db: Session, conv) -> bool:
    """True while the guest's last message is under 24 hours old (Meta's customer-service window)."""
    last = (db.query(func.max(Message.created_at))
            .filter(Message.tenant_id == conv.tenant_id, Message.conversation_id == conv.id,
                    Message.direction == MessageDirection.INBOUND)
            .scalar())
    if last is None:
        return False
    if last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc) - last <= _WHATSAPP_WINDOW


def _attachment_kind(conv, body: SendMessageRequest, tenant_id: str, interactive) -> str:
    """The media kind of an inbox upload being sent, or 422 (services/inbox_attachments.py)."""
    from app.services import inbox_attachments

    kind = inbox_attachments.kind_for_key(tenant_id, body.media_url)
    if not kind:
        raise HTTPException(status_code=422, detail="Attach the file again: it is not one uploaded in this workspace.")
    if not body.is_internal and _channel_value(conv) != "whatsapp":
        raise HTTPException(status_code=422, detail="Files can only be sent on WhatsApp.")
    if kind == "audio" and body.body.strip():
        raise HTTPException(status_code=422, detail="Audio is sent without a caption: send the text as its own message.")
    if interactive and kind not in ("image", "document"):
        raise HTTPException(status_code=422, detail="Buttons can go with a photo or PDF, not a video or audio.")
    return kind


@router.post("/{conversation_id}/attachments")
def upload_attachment(
    conversation_id: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """Store a file to send in this WhatsApp conversation. Returns ``key`` (pass it as ``media_url`` on send),
    ``kind``, ``filename``, ``size`` and a short-lived ``preview_url``."""
    from app.services import inbox_attachments as att
    from app.services.media_storage import get_presigned_media_url

    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    _refuse_personal_bridge(conv)
    if _channel_value(conv) != "whatsapp":
        raise HTTPException(status_code=422, detail="Files can only be sent on WhatsApp.")
    head = file.file.read(att.SNIFF_BYTES)
    ext = att.sniff(head)
    if not ext:
        raise HTTPException(status_code=400, detail=att.LIMIT_HINT)
    kind, _, cap = att.describe(ext)
    content = head + file.file.read(cap + 1 - len(head))
    if len(content) > cap:
        raise HTTPException(status_code=400, detail=f"Keep this file under {cap // att.MB} MB (WhatsApp's limit).")
    key = att.store(current_user.tenant_id, content, ext)
    log.info("inbox_attachment_uploaded", tenant_id=current_user.tenant_id, kind=kind, bytes=len(content))
    return {"key": key, "kind": kind, "filename": att.clean_filename(file.filename, ext), "size": len(content),
            "preview_url": get_presigned_media_url(key, expires_in=3600)}


@router.post("/{conversation_id}/messages", response_model=MessageOut, status_code=201)
def send_message(
    conversation_id: str,
    body: SendMessageRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # Sends a message to a guest, so it needs the same capability as the AI-rewrite endpoints.
    # Checked as a dependency, i.e. before the body runs and before anything is queued or delivered.
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """
    Send an outbound message on a conversation.

    Idempotency:
    - Pass `Idempotency-Key: <uuid>` header to enable deduplication.
    - Within a 24-hour window, a second request with the same key returns the
      original message (HTTP 200) instead of creating a duplicate.
    - If the header is absent, no deduplication is applied.
    """
    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if not body.is_internal:
        _refuse_personal_bridge(conv)

    # ── Idempotency check ─────────────────────────────────────────────────────
    idempotency_key = _extract_idempotency_key(request)

    if idempotency_key:
        existing = _find_idempotent_message(db, current_user.tenant_id, idempotency_key)
        if existing:
            log.info(
                "send_message_idempotent_hit",
                idempotency_key=idempotency_key,
                original_message_id=existing.id,
            )
            return existing  # 201 → 200 via response_model; caller gets original

        # No message inside the window holds this key, but an older one may still own it: the unique index
        # uq_messages_idempotency covers all time, not just 24 hours. Release the expired key so a legitimate
        # send is not rejected with a unique violation (HTTP 500 on PostgreSQL). The old message is untouched
        # apart from losing a key that no longer protects anything.
        db.query(Message).filter(
            Message.tenant_id == current_user.tenant_id,
            Message.idempotency_key == idempotency_key,
        ).update({Message.idempotency_key: None}, synchronize_session=False)

    # ── WhatsApp's 24-hour window ─────────────────────────────────────────────
    # Free text (and media) reach a WhatsApp guest only within 24 hours of their last message. Outside it Meta
    # rejects the send after it looked sent in the inbox, so refuse it here and point to a template instead.
    if not body.is_internal and _channel_value(conv) == "whatsapp" and not _whatsapp_window_open(db, conv):
        raise HTTPException(
            status_code=409,
            detail="WhatsApp's 24-hour window has closed: the guest last wrote more than 24 hours ago. "
                   "Send an approved template instead.",
        )

    interactive = None
    if body.interactive and not body.is_internal:
        if _channel_value(conv) != "whatsapp":
            raise HTTPException(status_code=422, detail="Buttons and lists can only be sent on WhatsApp.")
        from pydantic import ValidationError

        from app.services import wa_interactive

        try:
            interactive = wa_interactive.validate(body.interactive)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=str(exc.errors()[0].get("msg", "Invalid buttons")).removeprefix("Value error, ")) from None

    media_type, meta = None, ({"interactive": interactive} if interactive else {})
    if body.media_url and not body.media_url.startswith(("http://", "https://")):
        media_type = _attachment_kind(conv, body, current_user.tenant_id, interactive)
        if body.media_filename and media_type == "document":
            meta["filename"] = body.media_filename

    # ── Create new message ────────────────────────────────────────────────────
    msg = Message(
        id=str(uuid.uuid4()),
        tenant_id=current_user.tenant_id,
        conversation_id=conversation_id,
        **({"channel_metadata": meta} if meta else {}),
        media_type=media_type,
        direction="outbound",
        channel=conv.channel,
        body=body.body,
        media_url=body.media_url,
        sender_id=current_user.id,
        sender_name=current_user.name,
        was_approved=True,
        idempotency_key=idempotency_key,  # None if header absent
        is_internal=body.is_internal,
        replied_to_message_id=body.replied_to_message_id,
        scheduled_for=body.scheduled_for,
        delivery_state=None if (body.is_internal or body.scheduled_for) else MessageDeliveryState.PENDING,
    )
    db.add(msg)

    conv.last_message_at = datetime.now(timezone.utc).isoformat()
    # Real bug, reported live and reversed by explicit product decision:
    # this used to set conv.human_owned = True on any manual send, which
    # permanently downgraded the conversation to shadow mode (see
    # ai_mode_service.py) -- nothing ever reset it, so one agent reply
    # (even a routine saved-reply nudge) silently locked every future AI
    # draft on this thread behind manual approval forever, contradicting
    # the product's own "every message gets an autonomous reply" policy.
    # A human sending one message is not a request to permanently take the
    # AI off this conversation -- do not resurrect this without an explicit
    # decision to do so.
    # First agent to reach out owns an unowned lead (lead_assignment_service).
    if not body.is_internal:
        from app.services.lead_assignment_service import claim_on_first_touch
        claim_on_first_touch(db, current_user.tenant_id, conv.guest_id, current_user.id)
        from app.services import kb_autolearn_service
        kb_autolearn_service.prefill_suggested_answer(db, current_user.tenant_id, conv.id, body.body)
    db.commit()
    db.refresh(msg)
    if not body.is_internal:
        _refresh_lead_summary(db, conv, current_user.tenant_id)

    log.info(
        "send_message_created",
        message_id=msg.id,
        conversation_id=conversation_id,
        is_internal=body.is_internal,
        has_idempotency_key=idempotency_key is not None,
    )

    # Internal notes are never dispatched; scheduled messages wait for the beat task
    if body.is_internal or body.scheduled_for:
        return msg

    # Transition to QUEUED then dispatch via channel-appropriate task
    msg.delivery_state = MessageDeliveryState.QUEUED
    db.commit()

    channel = str(conv.channel.value if hasattr(conv.channel, "value") else conv.channel)
    if channel == "whatsapp":
        from app.workers.tasks.send_whatsapp import send_whatsapp
        send_whatsapp.delay(message_id=msg.id, tenant_id=current_user.tenant_id)
    elif channel == "instagram":
        from app.workers.tasks.send_instagram_dm import send_instagram_dm
        send_instagram_dm.delay(message_id=msg.id, tenant_id=current_user.tenant_id)
    elif channel == "email":
        from app.workers.tasks.email_channel import send_email
        send_email.delay(message_id=msg.id, tenant_id=current_user.tenant_id)
    else:
        log.warning(
            "send_message_no_dispatcher",
            message_id=msg.id,
            channel=channel,
            detail="No outbound dispatcher registered for this channel.",
        )
        msg.delivery_state = MessageDeliveryState.FAILED
        msg.delivery_error = f"No outbound dispatcher for channel: {channel}"
        db.commit()

    return msg


@router.post("/{conversation_id}/send-template", response_model=MessageOut, status_code=201)
def send_template_message(
    conversation_id: str,
    body: SendTemplateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # Sends a message to a guest, so it needs the same capability as the AI-rewrite endpoints.
    # Checked as a dependency, i.e. before the body runs and before anything is queued or delivered.
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """
    T3.2: send an approved template to re-open a closed WhatsApp service
    window (previously a dead toast stub in the inbox UI -- clicking
    "Send template" did nothing). Only meaningful for WhatsApp; other
    channels don't have Meta's 24h-window/template requirement.
    """
    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    _refuse_personal_bridge(conv)

    channel = str(conv.channel.value if hasattr(conv.channel, "value") else conv.channel)
    if channel != "whatsapp":
        # An Instagram (or other) thread: the guest's number is reached through POST /guests/{id}/whatsapp/start.
        raise HTTPException(status_code=422, detail="Templates can only be sent on WhatsApp conversations. Use Start on WhatsApp to message this guest's number.")

    # Refuse now, in words, what Meta would refuse later: a number that isn't a
    # real WhatsApp number (Meta accepts the request and then never delivers)
    # and a template whose values don't match. Before this the person saw a red
    # bubble and "Max retries exceeded", with no way to tell why.
    from app.models.guest import Guest
    from app.services import whatsapp_start_service
    from app.workers.tasks.send_whatsapp import _bad_number_reason
    try:
        tmpl, display_text = whatsapp_start_service.template_message(db, current_user.tenant_id, body.template_id, body.variables)
    except whatsapp_start_service.Refused as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    guest = db.query(Guest).filter_by(id=conv.guest_id, tenant_id=current_user.tenant_id).first()
    bad_number = _bad_number_reason(guest.phone if guest else "")
    if bad_number:
        raise HTTPException(status_code=422, detail=bad_number)

    msg = Message(
        id=str(uuid.uuid4()),
        tenant_id=current_user.tenant_id,
        conversation_id=conversation_id,
        direction="outbound",
        channel=conv.channel,
        body=display_text,
        sender_id=current_user.id,
        sender_name=current_user.name,
        was_approved=True,
        delivery_state=MessageDeliveryState.QUEUED,
        channel_status="queued",
        channel_metadata={"template_id": tmpl.id, "template_name": tmpl.name},
    )
    db.add(msg)
    conv.last_message_at = datetime.now(timezone.utc).isoformat()
    # See the send_message() comment above -- a manual send (a template
    # reopening the WA window included) no longer forces shadow mode.
    # First agent to reach out owns an unowned lead (lead_assignment_service).
    from app.services.lead_assignment_service import claim_on_first_touch
    claim_on_first_touch(db, current_user.tenant_id, conv.guest_id, current_user.id)
    db.commit()
    db.refresh(msg)

    from app.workers.tasks.send_whatsapp import send_whatsapp_template
    send_whatsapp_template.delay(
        message_id=msg.id, tenant_id=current_user.tenant_id,
        template_name=tmpl.name, language_code=tmpl.language or "en_US",
        variables=body.variables or [],
    )

    log.info("send_template_message_queued", message_id=msg.id, conversation_id=conversation_id, template=tmpl.name)
    return msg


@router.post("/{conversation_id}/messages/ai-draft")
def request_ai_draft(
    conversation_id: str,
    body: AIDraftRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # A draft request spends provider credit, so it needs the same capability as sending a message (as the rewrite endpoints do).
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    _refuse_personal_bridge(conv)       # concierge_draft refuses it too; this answers the agent instead of a silent no-op
    # Same check as every other place a draft can start (ai_mode_service.can_send): a lead-form thread, a channel HAIP has no
    # sender for, or a guest whose latest message went to the agent's personal phone.
    from app.services.ai_mode_service import can_send
    latest_inbound = (db.query(Message).filter(Message.conversation_id == conv.id, Message.direction == "inbound")
                      .order_by(Message.created_at.desc()).first())
    if not can_send(conv, latest_inbound):
        raise HTTPException(status_code=409, detail={
            "code": "read_only_thread",
            "message": "HAIP can't reply on this thread (a lead form, or the guest's latest message went to a personal phone).",
        })

    draft_id = str(uuid.uuid4())
    concierge_draft.delay(
        message_id=draft_id,
        conversation_id=conversation_id,
        tenant_id=current_user.tenant_id,
        tone=body.tone,
        force=True,   # an agent asked for a draft: write one even if the guest's last message already has one
    )
    return {"status": "draft_queued", "draft_id": draft_id}


@router.post("/{conversation_id}/messages/{message_id}/rewrite")
def rewrite_draft_endpoint(
    conversation_id: str,
    message_id: str,
    body: RewriteDraftRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # An AI rewrite spends provider credit, so it needs the same capability as sending a message.
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """HAIP Inbox prototype-wiring plan, ticket 3: real translate/tone-fix.
    Queues rewrite_draft, which updates the same Message.body in place --
    frontend refetches the conversation the same way it already does for
    ai-draft, rather than tracking a second draft id."""
    from app.workers.tasks.rewrite_draft import rewrite_draft

    msg = db.query(Message).filter_by(
        id=message_id, conversation_id=conversation_id, tenant_id=current_user.tenant_id
    ).first()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if not msg.is_ai_generated or msg.was_approved is not None:
        raise HTTPException(status_code=409, detail="Only a pending AI draft can be rewritten")

    rewrite_draft.delay(
        message_id=message_id,
        tenant_id=current_user.tenant_id,
        tone=body.tone,
        target_language=body.target_language,
    )
    return {"status": "rewrite_queued"}


@router.post("/{conversation_id}/composer/rewrite")
def composer_rewrite_endpoint(
    conversation_id: str,
    body: ComposerRewriteRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # An AI rewrite spends provider credit, so it needs the same capability as sending a message.
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """HAIP Inbox full-parity pass, ticket 5: Translate/Tone-Fix on the
    composer's free-typed text, before it's ever sent -- unlike
    /messages/{id}/rewrite, there's no Message row to update in place, so
    the result is handed back via a short-lived Redis-cached job id
    (GET .../composer/rewrite/{job_id}) instead of a conversation refetch."""
    from app.workers.tasks.composer_rewrite import composer_rewrite

    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if not body.text.strip():
        raise HTTPException(status_code=422, detail="text must not be empty")

    job_id = str(uuid.uuid4())
    composer_rewrite.delay(
        job_id=job_id,
        tenant_id=current_user.tenant_id,
        text=body.text,
        tone=body.tone,
        target_language=body.target_language,
    )
    return {"status": "rewrite_queued", "job_id": job_id}


@router.get("/{conversation_id}/composer/rewrite/{job_id}", dependencies=[_VISIBLE])
def composer_rewrite_status(
    conversation_id: str,
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.core.cache import get_cached

    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    cached = get_cached(f"composer_rewrite:{current_user.tenant_id}:{job_id}")
    if cached is None:
        return {"status": "pending"}
    return cached


@router.post("/{conversation_id}/messages/{message_id}/retry", response_model=MessageOut)
def retry_failed_message(
    conversation_id: str,
    message_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # Sends a message to a guest, so it needs the same capability as the AI-rewrite endpoints.
    # Checked as a dependency, i.e. before the body runs and before anything is queued or delivered.
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """
    Re-enqueue delivery for a failed message (W23).
    Uses the original idempotency_key — safe to double-click.
    Only allowed within 24h of original failure.
    """
    msg = db.query(Message).filter_by(
        id=message_id, conversation_id=conversation_id, tenant_id=current_user.tenant_id
    ).first()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.delivery_state != MessageDeliveryState.FAILED:
        raise HTTPException(status_code=409, detail="Message is not in failed state")
    # Retry re-sends the text as a normal message: for a template that fails outside the 24-hour window, so say what works.
    if isinstance(msg.channel_metadata, dict) and msg.channel_metadata.get("template_name"):
        raise HTTPException(status_code=409, detail="This was a template. Pick the template again to resend it.")

    # Guard: only allow retry within 24h
    if msg.created_at:
        created = msg.created_at
        if hasattr(created, "replace") and created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        age = (datetime.now(timezone.utc) - created).total_seconds()
        if age > 86400:
            raise HTTPException(status_code=410, detail="Retry window (24h) has expired")

    # Same bug class as approve_ai_draft (see comment above it): this
    # unconditionally re-dispatched send_whatsapp regardless of the
    # conversation's actual channel, so retrying a failed Instagram draft
    # just failed again against WhatsApp. Route by real channel instead.
    conversation = db.query(Conversation).filter_by(
        id=conversation_id, tenant_id=current_user.tenant_id
    ).first()
    _refuse_personal_bridge(conversation)
    channel = conversation.channel.value if conversation and hasattr(conversation.channel, "value") else (
        conversation.channel if conversation else None
    )
    if channel not in ("instagram", "whatsapp"):
        raise HTTPException(
            status_code=400,
            detail=f"Retrying a send isn't supported for the '{channel}' channel yet.",
        )

    msg.delivery_state = MessageDeliveryState.PENDING
    msg.delivery_error = None
    db.commit()
    db.refresh(msg)

    # Back to QUEUED and re-dispatch
    msg.delivery_state = MessageDeliveryState.QUEUED
    db.commit()

    if channel == "instagram":
        from app.workers.tasks.send_instagram_dm import send_instagram_dm
        send_instagram_dm.delay(message_id=message_id, tenant_id=current_user.tenant_id)
    elif channel == "email":
        from app.workers.tasks.email_channel import send_email
        send_email.delay(message_id=message_id, tenant_id=current_user.tenant_id)
    else:
        from app.workers.tasks.send_whatsapp import send_whatsapp
        send_whatsapp.delay(message_id=message_id, tenant_id=current_user.tenant_id)

    db.refresh(msg)
    return msg


@router.patch("/{conversation_id}", dependencies=[_VISIBLE])
def update_conversation(
    conversation_id: str,
    body: dict,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """HAIP Inbox full-parity pass, ticket 1: this route never existed --
    ConversationList.tsx's Bulk Resolve button has called
    `PATCH /conversations/{id} {is_open: false}` since it was built, always
    404ing silently client-side (the request's .catch() swallowed it, same
    class of bug as the pre-fix reject-draft endpoint). Only `is_open` and
    `assigned_to` are accepted, matching what the frontend actually sends
    (assigned_to added for the phone-decline callout's "Assign to me")."""
    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if "is_open" in body:
        conv.is_open = bool(body["is_open"])
    if "assigned_to" in body:
        conv.assigned_to = body["assigned_to"]
    if "labels" in body:
        raw = body["labels"] if isinstance(body["labels"], list) else None
        if raw is None or len(raw) > 10:
            raise HTTPException(status_code=422, detail="labels must be a list of at most 10")
        cleaned: list[str] = []
        for item in raw:
            c = _clean_label(str(item or ""))
            if not c:
                raise HTTPException(status_code=422, detail="A label uses letters, numbers, spaces, - or & (up to 24 characters).")
            if c.lower() not in {x.lower() for x in cleaned}:
                cleaned.append(c)
        conv.labels = cleaned or None
    if "ai_enabled" in body:
        # Pause/resume the AI for this one guest. "off" is the only
        # per-conversation value ai_mode_service.resolve_mode honours; any
        # other value defers to the tenant's channel default again.
        if not isinstance(body["ai_enabled"], bool):
            raise HTTPException(status_code=422, detail="ai_enabled must be true or false")
        conv.ai_mode = None if body["ai_enabled"] else "off"
        # Audited: it also ends an "AI turned off: guest asked for a person" banner (ai_handoff.off_reason).
        from app.core.audit import append_audit
        append_audit(db, tenant_id=current_user.tenant_id, action="conversation.ai_toggled", actor_user_id=current_user.id,
                     target_type="conversation", target_id=conv.id, payload={"ai_enabled": body["ai_enabled"]})
        log.info("conversation_ai_toggled", conversation_id=conv.id, tenant_id=current_user.tenant_id,
                 actor_user_id=current_user.id, ai_enabled=body["ai_enabled"])
    db.commit()
    return {
        "status": "updated", "is_open": conv.is_open, "assigned_to": conv.assigned_to, "labels": conv.labels or [],
        "ai_enabled": (conv.ai_mode or "").lower() != "off",
    }


@router.post("/{conversation_id}/snooze", dependencies=[_VISIBLE])
def snooze_conversation(
    conversation_id: str,
    body: dict,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """W14 — Snooze a conversation until a given datetime (ISO string)."""
    conv = db.query(Conversation).filter_by(id=conversation_id, tenant_id=current_user.tenant_id).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    snooze_until = body.get("snooze_until")
    if snooze_until:
        from dateutil.parser import parse as parse_dt
        try:
            conv.snoozed_until = parse_dt(snooze_until)
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid snooze_until datetime")
    else:
        conv.snoozed_until = None  # unsnooze
    db.commit()
    return {"status": "snoozed", "snoozed_until": snooze_until}


@router.get("/search")
def search_conversations(
    q: str = Query(..., min_length=1),
    limit: int = Query(default=20, le=50),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """W17 — Full-text search across messages in the tenant."""
    from sqlalchemy import text, func
    from app.models.guest import Guest

    results = db.execute(text("""
        SELECT
            m.id        AS message_id,
            m.body      AS snippet,
            m.created_at AS message_at,
            c.id        AS conversation_id,
            c.channel,
            g.name      AS guest_name,
            g.phone     AS guest_phone,
            ts_rank(m.search_vector, plainto_tsquery('simple', :q)) AS rank
        FROM messages m
        JOIN conversations c ON m.conversation_id = c.id
        LEFT JOIN guests g ON c.guest_id = g.id
        WHERE c.tenant_id = :tid
          AND m.is_internal = false
          AND m.search_vector @@ plainto_tsquery('simple', :q)
        ORDER BY rank DESC, m.created_at DESC
        LIMIT :limit
    """), {"q": q, "tid": current_user.tenant_id, "limit": limit})

    rows = results.fetchall()
    from app.services import inbox_service
    if rows and inbox_service.access_filter(db, current_user) is not None:
        ids = {r.conversation_id for r in rows}
        allowed = {cid for (cid,) in inbox_service.apply_access(
            db, db.query(Conversation.id).filter(Conversation.id.in_(ids)), current_user)}
        rows = [r for r in rows if r.conversation_id in allowed]
    return [
        {
            "message_id":      r.message_id,
            "conversation_id": r.conversation_id,
            "channel":         str(r.channel),
            "guest_name":      r.guest_name,
            "guest_phone":     r.guest_phone,
            "snippet":         r.snippet,
            "message_at":      r.message_at.isoformat() if r.message_at else None,
        }
        for r in rows
    ]


@router.get("/{conversation_id}")
def get_conversation_detail(
    conversation_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Return conversation metadata + messages + D9 service window info.
    `last_inbound_at` = timestamp of the most recent inbound message (WhatsApp 24h window starts here).

    NOTE: this route must be declared AFTER GET /search to avoid "search" being
    treated as a conversation_id wildcard.
    """
    from app.models.guest import Guest

    from app.services import inbox_service
    conv = inbox_service.apply_access(db, db.query(Conversation), current_user).filter(
        Conversation.id == conversation_id, Conversation.tenant_id == current_user.tenant_id
    ).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    guest = db.query(Guest).filter_by(id=conv.guest_id).first()

    # Most recent messages first (chat UIs open at the bottom of history, not
    # the top) -- fetch newest N then reverse for chronological display.
    # Used to be .order_by(asc).limit(200), which for any thread with more
    # than 200 messages silently showed the OLDEST 200 instead of the most
    # recent ones -- the opposite of what every chat UI should default to.
    # Older history now reachable via GET /{id}/messages?before=... .
    _MESSAGES_INITIAL_LIMIT = 50
    total_messages = db.query(Message).filter_by(conversation_id=conversation_id).count()
    messages = (
        db.query(Message)
        .filter_by(conversation_id=conversation_id)
        .order_by(Message.created_at.desc())
        .limit(_MESSAGES_INITIAL_LIMIT)
        .all()
    )
    messages.reverse()

    # D9: compute last_inbound_at — most recent inbound message timestamp
    last_inbound: "Message | None" = (
        db.query(Message)
        .filter_by(conversation_id=conversation_id, direction="inbound")
        .order_by(Message.created_at.desc())
        .first()
    )
    last_inbound_at = _iso(last_inbound.created_at) if last_inbound else None

    channel_val = conv.channel.value if hasattr(conv.channel, "value") else str(conv.channel)
    status = "open" if conv.is_open else "resolved"

    # HAIP Inbox prototype-wiring plan, ticket 5: the frontend needs
    # guest_id/inquiry_id for the profile-completeness widget, follow-up
    # tasks, and the "add phone signal" action -- none of these were
    # exposed here before (only guest_name/guest_phone, no ids at all).
    inquiry_id = None
    if conv.inquiry_id:
        inquiry_id = conv.inquiry_id
    else:
        from app.models.inquiry import Inquiry
        latest_inquiry = (
            db.query(Inquiry.id)
            .filter_by(guest_id=conv.guest_id, tenant_id=current_user.tenant_id)
            .order_by(Inquiry.created_at.desc())
            .first()
        )
        inquiry_id = latest_inquiry.id if latest_inquiry else None

    # Phone-decline alert plan: surface the open Task (if any) so the thread
    # can render the inline callout and let an agent act on it directly,
    # same title-prefix match as list_conversations' batched flag above and
    # concierge_draft.py's own dedup check.
    from app.models.task import Task
    phone_decline_task_row = (
        db.query(Task).filter(
            Task.tenant_id == current_user.tenant_id,
            Task.conversation_id == conversation_id,
            Task.is_done.is_(False),
            Task.title.ilike("Guest declined phone number%"),
        ).first()
    )
    phone_decline_task = (
        {"id": phone_decline_task_row.id, "title": phone_decline_task_row.title}
        if phone_decline_task_row else None
    )

    from app.services import ai_handoff, ai_mode_service, inbox_service
    guest_channels = inbox_service.guest_channels(db, current_user.tenant_id, [conv.guest_id]).get(conv.guest_id, [])

    return {
        "id": conv.id,
        "guest_id": conv.guest_id,
        "inquiry_id": inquiry_id,
        "guest_name": guest.name if guest else None,
        "guest_phone": guest.phone if guest else "",
        "channel": channel_val,
        "labels": conv.labels or [],
        "source": conv.source,
        "is_group": (conv.channel_conversation_id or "").endswith("@g.us"),
        "status": status,
        "last_inbound_at": last_inbound_at,
        "messages": [_msg_dict(m) for m in messages],
        "total_messages": total_messages,
        "messages_capped": total_messages > len(messages),
        "phone_decline_task": phone_decline_task,
        # Inbox redesign: header shows every channel the guest used, the
        # per-conversation AI switch and the owner.
        "guest_channels": guest_channels,
        "ai_enabled": (conv.ai_mode or "").lower() != "off",
        "ai_off_reason": ai_handoff.off_reason(db, current_user.tenant_id, conv),
        # False = read-only thread: the Inbox shows "Read only: HAIP can't reply here" and no draft box (can_send).
        "can_send": ai_mode_service.staff_can_send(conv),
        "assigned_to": conv.assigned_to,
        # needs_you | ai | waiting | done: "ai" = the bot is handling it, so the thread shows "Take over" (inbox_service).
        "inbox_state": inbox_service.row_states(db, current_user.tenant_id, [conv.id]).get(conv.id),
    }


def _body_sha256(text: Optional[str]) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def _draft_error(status: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message, **extra})


def _load_ai_draft(db: Session, tenant_id: str, conversation_id: str, message_id: str) -> Message:
    """The message, if it is an AI-written outbound message of THIS tenant and conversation. 404 otherwise; 409 for any other
    message (inbound, or written by a person): approve/reject must never touch those."""
    msg = db.query(Message).filter_by(id=message_id, conversation_id=conversation_id, tenant_id=tenant_id).first()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.direction != MessageDirection.OUTBOUND or not msg.is_ai_generated:
        raise _draft_error(409, "not_a_draft", "Only an AI draft can be approved or rejected.")
    return msg


def _pending_draft_conditions(tenant_id: str, conversation_id: str, message_id: str) -> tuple:
    """A draft that nobody has acted on and that has not been sent. Used as the WHERE of the guarded UPDATE that approve and
    reject run: the database, not a read in Python, decides who wins when two requests arrive together."""
    return (
        Message.id == message_id, Message.tenant_id == tenant_id, Message.conversation_id == conversation_id,
        Message.direction == MessageDirection.OUTBOUND, Message.is_ai_generated.is_(True),
        Message.was_approved.is_(None), Message.channel_message_id.is_(None),
    )


def _not_pending_error(msg: Message) -> HTTPException:
    if ai_draft_expiry.is_expired(msg):
        return _draft_error(409, "draft_expired", "This draft expired: the conversation moved on. Write a new reply.", state="expired")
    if msg.was_approved is False:
        return _draft_error(409, "draft_rejected", "This draft was rejected.", state="rejected")
    if msg.was_approved is True:
        return _draft_error(409, "draft_already_approved", "This draft was already approved.", state="approved")
    return _draft_error(409, "draft_not_pending", "This draft can no longer be changed.", state="sent")


@router.post("/{conversation_id}/messages/{message_id}/approve")
def approve_ai_draft(
    conversation_id: str,
    message_id: str,
    body: ApproveDraftRequest = ApproveDraftRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # Sends a message to a guest, so it needs the same capability as the AI-rewrite endpoints.
    # Checked as a dependency, i.e. before the body runs and before anything is queued or delivered.
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """Approve a pending AI draft, optionally with edited text, and queue exactly one send.

    The state change is a single guarded UPDATE (draft is AI-written, outbound, not yet approved/rejected, not sent, and its
    text is still the text the caller saw). Of two simultaneous approvals exactly one updates a row and queues the send; the
    other is answered from the stored state (the same person re-approving the same text gets 200 `already_approved`, anything
    else 409). Messages that are not AI drafts, and drafts that were already sent or rejected, are refused and left untouched.
    """
    tenant_id = current_user.tenant_id
    msg = _load_ai_draft(db, tenant_id, conversation_id, message_id)

    seen_body = msg.body
    if body.expected_body_sha256 and body.expected_body_sha256.lower() != _body_sha256(seen_body):
        raise _draft_error(409, "draft_changed", "The draft changed after you opened it. Review the new text and approve again.")
    new_body = body.text if body.text is not None else seen_body
    if not (new_body or "").strip():
        raise HTTPException(status_code=422, detail="Cannot send an empty message")
    was_edited = body.text is not None and body.text != seen_body

    # This used to dispatch send_whatsapp regardless of the conversation's actual channel -- confirmed live: approving a draft
    # on an Instagram (or any non-WhatsApp) conversation queued a WhatsApp send against a guest who often has no phone signal.
    # Route by the conversation's real channel and fail loudly for channels with no outbound-send task.
    conversation = db.query(Conversation).filter_by(id=conversation_id, tenant_id=tenant_id).first()
    _refuse_personal_bridge(conversation)        # before the guarded UPDATE: the draft stays pending, nothing is claimed
    channel = conversation.channel.value if conversation and hasattr(conversation.channel, "value") else (
        conversation.channel if conversation else None
    )

    # The text is part of the guard: if rewrite_draft (or anyone) changed it since it was read above, nothing is updated.
    body_matches = Message.body.is_(None) if seen_body is None else (Message.body == seen_body)
    claimed = db.execute(
        update(Message)
        .where(*_pending_draft_conditions(tenant_id, conversation_id, message_id), body_matches)
        .values(was_approved=True, sender_id=current_user.id, delivery_state=MessageDeliveryState.QUEUED, body=new_body)
        .execution_options(synchronize_session=False)
    ).rowcount
    if claimed != 1:
        db.expire_all()      # nothing was updated; re-read the committed state (no rollback: it would also discard the caller's own work)
        msg = _load_ai_draft(db, tenant_id, conversation_id, message_id)
        if msg.was_approved is True and msg.sender_id == current_user.id and msg.body == new_body:
            return {"status": "already_approved"}      # a double click or a retry: no second send
        if msg.was_approved is None and msg.channel_message_id is None and msg.body != seen_body:
            raise _draft_error(409, "draft_changed", "The draft changed after you opened it. Review the new text and approve again.")
        raise _not_pending_error(msg)
    db.refresh(msg)

    # Real bug, reported live: this used to set conversation.human_owned = True, permanently downgrading the conversation to
    # manual-only. Approving a draft is one human reviewing one reply, not taking over -- see ai_mode_service.py.
    ai_draft_outcomes_service.record_outcome(
        db, tenant_id=tenant_id, draft=msg,
        outcome="sent_edited" if was_edited else "sent_verbatim",
        original_body=seen_body if was_edited else None,
        sent_body=msg.body if was_edited else None,
        actor_user_id=current_user.id,
        # Per-intent verbatim rate is the number the autonomy decision hangs on -- it needs the human-reviewed outcomes most.
        intent=msg.ai_intent,
    )
    from app.core.audit import append_audit
    append_audit(
        db, tenant_id=tenant_id, action="ai_draft.approved", actor_user_id=current_user.id,
        target_type="message", target_id=msg.id,
        payload={
            "conversation_id": conversation_id, "channel": str(channel), "edited": was_edited,
            "body_sha256": _body_sha256(msg.body),
            **({"original_body_sha256": _body_sha256(seen_body)} if was_edited else {}),
        },
    )
    from app.services.lead_assignment_service import claim_on_first_touch
    if conversation:
        claim_on_first_touch(db, tenant_id, conversation.guest_id, current_user.id)
    db.commit()
    if conversation:
        _refresh_lead_summary(db, conversation, tenant_id)

    # Only the request that won the guarded UPDATE gets here, so the send is queued once.
    try:
        if channel == "instagram":
            from app.workers.tasks.send_instagram_dm import send_instagram_dm
            send_instagram_dm.delay(message_id=message_id, tenant_id=tenant_id)
        elif channel == "whatsapp":
            from app.workers.tasks.send_whatsapp import send_whatsapp
            send_whatsapp.delay(message_id=message_id, tenant_id=tenant_id)
        else:
            msg.delivery_state = MessageDeliveryState.FAILED
            msg.delivery_error = f"Sending an approved draft isn't supported for the '{channel}' channel yet."
            db.commit()
            raise HTTPException(
                status_code=400,
                detail=f"Sending an approved draft isn't supported for the '{channel}' channel yet.",
            )
    except HTTPException:
        raise
    except Exception as exc:
        # The broker is down: the draft is approved but nothing will send it. Say so on the message (it shows as failed and can
        # be retried) rather than leaving it "queued" forever.
        log.error("approve_draft_enqueue_failed", message_id=message_id, tenant_id=tenant_id, error=str(exc))
        msg.delivery_state = MessageDeliveryState.FAILED
        msg.delivery_error = "Could not queue the message for sending. Retry it in a moment."
        db.commit()
        raise HTTPException(status_code=503, detail="Could not queue the message for sending. Retry it in a moment.")

    return {"status": "approved_and_queued"}


@router.post("/{conversation_id}/messages/{message_id}/reject")
def reject_ai_draft(
    conversation_id: str,
    message_id: str,
    body: RejectDraftRequest = RejectDraftRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    # Rejecting is a decision about what goes to a guest; it was open to every signed-in role, including read-only.
    _cap=Depends(require_capability("conversations.send")),
    _visible: str = _VISIBLE,   # after _cap: no send right is a 403 before the chat is looked up
):
    """Reject a pending AI draft. Same guarded UPDATE as approve: only an AI draft that nobody has approved, rejected or sent can
    be rejected; a sent human message, an inbound message or an already-approved draft is refused and left untouched. Rejecting
    twice is idempotent."""
    tenant_id = current_user.tenant_id
    msg = _load_ai_draft(db, tenant_id, conversation_id, message_id)

    claimed = db.execute(
        update(Message)
        .where(*_pending_draft_conditions(tenant_id, conversation_id, message_id))
        .values(was_approved=False, delivery_state=None)
        .execution_options(synchronize_session=False)
    ).rowcount
    if claimed != 1:
        db.expire_all()      # nothing was updated; re-read the committed state (no rollback: it would also discard the caller's own work)
        msg = _load_ai_draft(db, tenant_id, conversation_id, message_id)
        if msg.was_approved is False and not ai_draft_expiry.is_expired(msg):
            return {"status": "already_rejected"}
        raise _not_pending_error(msg)
    db.refresh(msg)

    ai_draft_outcomes_service.record_outcome(
        db, tenant_id=tenant_id, draft=msg, outcome="rejected",
        actor_user_id=current_user.id,
        intent=msg.ai_intent,
    )
    from app.core.audit import append_audit
    append_audit(
        db, tenant_id=tenant_id, action="ai_draft.rejected", actor_user_id=current_user.id,
        target_type="message", target_id=msg.id,
        payload={"conversation_id": conversation_id, "body_sha256": _body_sha256(msg.body), "reason": body.reason},
    )
    db.commit()

    return {"status": "rejected"}


# ── Helpers ───────────────────────────────────────────────────────────────────

def _extract_idempotency_key(request: Request) -> str | None:
    """
    Read and validate the Idempotency-Key header.
    Returns None if absent; raises 400 if present but invalid.
    """
    raw = request.headers.get("Idempotency-Key") or request.headers.get("idempotency-key")
    if not raw:
        return None
    key = raw.strip()
    if not key:
        return None
    if len(key) > _IDEMPOTENCY_KEY_MAX_LEN:
        raise HTTPException(
            status_code=400,
            detail=f"Idempotency-Key must be at most {_IDEMPOTENCY_KEY_MAX_LEN} characters.",
        )
    return key


def _find_idempotent_message(db: Session, tenant_id: str, key: str) -> Message | None:
    """
    Return an existing message with this key created in the last 24h, or None.
    Uses string comparison on ISO timestamps (consistent with how created_at is stored).
    """
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=_IDEMPOTENCY_WINDOW_HOURS)).isoformat()
    return (
        db.query(Message)
        .filter(
            Message.tenant_id == tenant_id,
            Message.idempotency_key == key,
            Message.created_at >= cutoff,
        )
        .first()
    )
