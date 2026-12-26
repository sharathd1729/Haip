"""WhatsApp Cloud API message processing."""
import hashlib
import uuid
from datetime import datetime, timezone
from sqlalchemy.exc import IntegrityError
from app.workers.celery_app import celery_app
from app.core.database import SessionLocal
from app.models.conversation import (
    Conversation, Message, ChannelType, MessageDirection, MessageDeliveryState,
)
from app.models.guest import Guest
from app.models.tenant import Tenant
import structlog

log = structlog.get_logger()


def _phone_token(phone: str) -> str:
    """One-way hash for log correlation without exposing PII phone numbers."""
    return hashlib.sha256(phone.encode()).hexdigest()[:12]

# Map Meta status strings → our delivery states
_META_STATUS_MAP = {
    "sent":      MessageDeliveryState.SENT,
    "delivered": MessageDeliveryState.DELIVERED,
    "read":      MessageDeliveryState.READ,
    "failed":    MessageDeliveryState.FAILED,
}


@celery_app.task(bind=True, max_retries=3, default_retry_delay=10, name="whatsapp.process_message")
def process_whatsapp_message(self, payload: dict):
    """
    Process inbound WhatsApp message from Meta Cloud API.
    Payload is the full webhook body (may contain multiple entries).
    """
    try:
        entry_list = payload.get("entry", [])
        for entry in entry_list:
            for change in entry.get("changes", []):
                value = change.get("value", {})
                if change.get("field") in _TEMPLATE_FIELDS:
                    _process_template_event(str(entry.get("id") or ""), change.get("field"), value)
                    continue
                _process_value(value)
    except Exception as exc:
        log.error("whatsapp_processing_failed", error=str(exc))
        raise self.retry(exc=exc)


_TEMPLATE_FIELDS = ("message_template_status_update", "message_template_quality_update", "template_category_update")


def _process_template_event(waba_id: str, field: str, value: dict) -> None:
    """Template approved / rejected / paused etc. (services/wa_template_events.py), per WhatsApp Business Account."""
    from app.services import wa_template_events

    db = SessionLocal()
    try:
        wa_template_events.handle(db, waba_id, field, value or {})
    except Exception as exc:  # noqa: BLE001 -- the 30-minute template sync still catches the change
        db.rollback()
        log.warning("wa_template_event_failed", waba_id=waba_id, field=field, error=str(exc)[:200])
    finally:
        db.close()


def resolve_wa_tenant(db, phone_number_id: str) -> Tenant | None:
    """
    Resolve which tenant a WhatsApp webhook payload belongs to, by
    phone_number_id. Shared by _process_value (message ingest) and
    webhooks_whatsapp.py's signature verification (T1.1) -- both need the
    same resolution, and duplicating it risked the two drifting apart.
    """
    # Primary: find tenant by phone_number_id stored on Tenant row
    tenant = db.query(Tenant).filter_by(whatsapp_phone_number_id=phone_number_id).first()

    # Fallback: look up via active WhatsApp Integration credentials
    # (the connect flow may have stored phone_number_id only in Integration)
    if not tenant and phone_number_id:
        from app.models.integration import Integration
        from app.core.encryption import decrypt_credentials
        integrations = db.query(Integration).filter(
            Integration.kind.in_(["whatsapp", "whatsapp_meta"]),
            Integration.status == "active",
        ).all()
        for intg in integrations:
            try:
                creds = decrypt_credentials(intg.credentials_kms_blob)
                if creds.get("phone_number_id") == phone_number_id:
                    tenant = db.query(Tenant).filter_by(id=intg.tenant_id).first()
                    # Back-fill tenant row so future lookups are fast
                    if tenant:
                        tenant.whatsapp_phone_number_id = phone_number_id
                        db.flush()
                    break
            except Exception:
                continue

    return tenant


def _process_value(value: dict):
    """Process a single WhatsApp webhook value object."""
    from app.core.database import set_tenant_context
    db = SessionLocal()
    try:
        phone_number_id = value.get("metadata", {}).get("phone_number_id", "")
        tenant = resolve_wa_tenant(db, phone_number_id)

        if not tenant:
            log.warning("tenant_not_found_for_wa_number", phone_number_id=phone_number_id)
            return

        # Set RLS context so all subsequent queries are scoped to this tenant
        set_tenant_context(db, str(tenant.id))

        messages = value.get("messages", [])
        tenant_id = str(tenant.id)
        for msg in messages:
            set_tenant_context(db, tenant_id)   # a commit inside the previous message ends the RLS setting
            _handle_inbound_message(db, tenant, msg, value.get("contacts", []))

        # Handle delivery status callbacks (sent/delivered/read/failed)
        for status_obj in value.get("statuses", []):
            _handle_status_update(db, tenant, status_obj)

        db.commit()
    finally:
        db.close()


def _get_wa_access_token(db, tenant_id: str) -> str:
    """whatsapp_meta first, falling back to legacy whatsapp kind.

    Reads from the encrypted credentials_kms_blob, NOT integration.config --
    connect_whatsapp_manual() (integrations.py) never wrote access_token into
    config (only phone_number_id/waba_id/display_phone/verified_name; config
    is spread wholesale into the GET /integrations response, so a secret
    can never go there). access_token only ever existed in the encrypted
    blob. This function's old docstring claimed config.access_token was the
    convention -- it wasn't; every one of the 5 callers of that convention
    (this function, send_whatsapp.py's two tasks, automation_engine.py,
    run_campaign.py) has been silently failing with "missing credentials"
    since whichever tenant first connected via this UI. Fixed here and
    propagated to the other 4 call sites in the same pass."""
    from app.models.integration import Integration
    from app.core.encryption import decrypt_credentials
    integration = db.query(Integration).filter_by(tenant_id=tenant_id, kind="whatsapp_meta").first()
    if not integration:
        integration = db.query(Integration).filter_by(tenant_id=tenant_id, kind="whatsapp").first()
    if not integration or not integration.credentials_kms_blob:
        return ""
    try:
        return decrypt_credentials(integration.credentials_kms_blob).get("access_token", "")
    except Exception:
        return ""


def _fetch_and_store_media(tenant_id: str, message_id: str, access_token: str, media_id: str, msg_type: str) -> tuple[str | None, str | None]:
    """
    T1.2: WhatsApp Cloud API webhooks only ever include a media_id, never a
    direct URL -- resolve it via Meta's Graph API, fetch the bytes with the
    tenant's access token (the resolved download URL is itself short-lived
    and requires the same bearer token), then persist to object storage
    since Meta's URL will have expired well before an agent views the
    message. Returns (s3_key, media_type) or (None, None) on any failure --
    never let a media fetch failure block storing the rest of the message.
    """
    if not access_token or not media_id:
        return None, None
    try:
        import asyncio
        from app.adapters.whatsapp.meta_cloud import MetaCloudAdapter
        from app.services.media_storage import upload_media

        adapter = MetaCloudAdapter(phone_number_id="", access_token=access_token)

        def _run_async(coro):
            loop = asyncio.new_event_loop()
            try:
                return loop.run_until_complete(coro)
            finally:
                loop.close()

        content, mime_type = _run_async(adapter.fetch_media(media_id))
        s3_key = upload_media(tenant_id, message_id, content, mime_type)
        return s3_key, msg_type
    except Exception as exc:
        log.warning("wa_media_fetch_failed", tenant_id=tenant_id, media_id=media_id, error=str(exc))
        return None, None


# Things a guest does that aren't a question for the concierge to answer.
_NO_AI_TYPES = {"reaction", "sticker", "system", "unsupported", "unknown", "request_welcome"}


def _describe_other_message(msg_type: str, msg: dict) -> str:
    """Readable text for every inbound type that isn't plain text or media.

    Real case (Ratha, Sep 2026): guests answering a broadcast showed up as
    blank bubbles and got no AI reply. Only "text" and "interactive" were
    read; a tap on a template's quick-reply button arrives as type "button",
    and reactions, stickers, locations and shared contacts all arrived with
    no text at all."""
    if msg_type == "button":                                   # quick-reply on a template
        b = msg.get("button") or {}
        return str(b.get("text") or b.get("payload") or "")
    if msg_type == "interactive":                              # reply to an interactive message
        from app.services import wa_booking_form
        form = wa_booking_form.describe(msg)                   # answers from HAIP's booking form (WhatsApp Flow)
        if form:
            return form
        i = msg.get("interactive") or {}
        r = i.get("button_reply") or i.get("list_reply") or {}
        return str(r.get("title") or "")
    if msg_type == "reaction":
        emoji = (msg.get("reaction") or {}).get("emoji")
        return f"{emoji} Reacted to a message" if emoji else "Removed a reaction"
    if msg_type == "sticker":
        return "[Sticker]"
    if msg_type == "location":
        loc = msg.get("location") or {}
        label = " · ".join(str(x) for x in (loc.get("name"), loc.get("address")) if x)
        return f"📍 Shared a location{': ' + label if label else ''} ({loc.get('latitude')}, {loc.get('longitude')})"
    if msg_type == "contacts":
        names = [str(((c.get("name") or {}).get("formatted_name")) or "") for c in msg.get("contacts") or []]
        return "👤 Shared a contact" + (f": {', '.join(n for n in names if n)}" if any(names) else "")
    if msg_type == "order":
        return "🛒 Sent an order"
    return f"[{msg_type or 'unknown'} message — this type can't be shown here]"


def _button_payload(msg: dict, msg_type: str):
    if msg_type == "button":
        return (msg.get("button") or {}).get("payload")
    if msg_type == "interactive":
        return ((msg.get("interactive") or {}).get("button_reply") or {}).get("id")
    return None


def _staff_reply(db, tenant: Tenant, msg: dict, msg_type: str, from_number: str) -> bool:
    """A team member answering a lead alert (Acknowledge / I'll take it), or writing from an opted-in staff number: handled
    by lead_alert_service and never turned into a guest, lead, inbox thread or AI reply. True when it was one of those."""
    from app.core.cache import get_cached, set_cached
    from app.services import lead_alert_service
    payload = _button_payload(msg, msg_type)
    is_alert_tap = bool(payload and payload.startswith(("la:", "ex:")))   # ex: = an AI Executive approval (owner)
    if not is_alert_tap and lead_alert_service.staff_by_phone(db, tenant.id, from_number) is None:
        return False
    key = f"haip:lead_alert:inbound:{msg.get('id', '')}"
    if msg.get("id") and get_cached(key):           # Meta redelivers webhooks; a tap is handled once
        return True
    if payload and payload.startswith("ex:"):
        from app.services.chief import approvals as chief_approvals
        outcome = chief_approvals.handle_tap(db, tenant.id, from_number, payload)
    else:
        outcome = lead_alert_service.handle_staff_inbound(db, tenant.id, from_number, payload)
    if msg.get("id"):
        set_cached(key, "1", ttl=86400)
    log.info("wa_staff_reply", tenant_id=tenant.id, outcome=outcome, type=msg_type)
    return True


def _handle_staff_message(db, tenant: Tenant, staff, msg: dict, msg_type: str) -> None:
    from app.core.cache import get_cached, set_cached
    from app.services import ops_escalation_service
    from app.workers.tasks.ops_escalation import queue_delivery
    dedup_key = f"haip:ops:inbound:{msg.get('id', '')}"
    if msg.get("id") and get_cached(dedup_key):      # Meta redelivers webhooks; a staff tap is handled once
        return
    staff.last_inbound_at = datetime.now(timezone.utc)   # their 24-hour window: ops trip messages can go as plain text
    db.commit()
    # A photo from crew (odometer, bill, checklist) is read by AI in its own task (ops_photo_intake): never here.
    media = msg.get("image") if msg_type == "image" else (
        msg.get("document") if msg_type == "document" and str((msg.get("document") or {}).get("mime_type", "")).startswith("image/")
        else None)
    if media and media.get("id"):
        from app.workers.tasks.ops_intake import process_staff_photo
        process_staff_photo.delay(str(tenant.id), staff.id, media["id"], str(media.get("caption") or ""), msg.get("id", ""))
        if msg.get("id"):
            set_cached(dedup_key, "1", ttl=86400)
        log.info("wa_staff_photo_queued", staff_id=staff.id, type=msg_type)
        return
    payload = _button_payload(msg, msg_type)
    text = msg.get("text", {}).get("body", "") if msg_type == "text" else _describe_other_message(msg_type, msg)
    if msg_type == "text":
        from app.services import guest_login, lead_alert_sender, ops_photo_intake
        if guest_login.on_staff_message(db, tenant, staff, text):                  # "My jobs" -> their private page
            if msg.get("id"):
                set_cached(dedup_key, "1", ttl=86400)
            return
        out = ops_photo_intake.handle_text(db, str(tenant.id), staff, text)      # "issue ..." -> incident for the manager
        if out is not None:
            db.commit()
            if msg.get("id"):
                set_cached(dedup_key, "1", ttl=86400)
            queue_delivery(str(tenant.id), out.send_ids)
            lead_alert_sender.send_text(db, str(tenant.id), staff.phone_e164, out.reply)
            log.info("wa_staff_issue_reported", staff_id=staff.id)
            return
    send_ids = ops_escalation_service.handle_staff_inbound(db, str(tenant.id), staff, payload=payload, text=text)
    db.commit()
    if msg.get("id"):
        set_cached(dedup_key, "1", ttl=86400)
    queue_delivery(str(tenant.id), send_ids)
    log.info("wa_staff_message_routed_to_ops", staff_id=staff.id, type=msg_type)
    if msg_type == "text" and not payload:
        _queue_staff_question(tenant, staff, db, text, msg.get("id", ""))


def _queue_staff_question(tenant: Tenant, staff, db, text: str, message_id: str) -> None:
    """A staff question ("what is the Wi-Fi password?") is answered by the staff assistant in its own Celery task, only
    while the owner has it on. Runs after the usual handling, which it never changes; a failure here is only logged."""
    from app.services import ops_staff_assistant
    try:
        if not ops_staff_assistant.is_question(text) or not ops_staff_assistant.enabled(db, str(tenant.id)):
            return
        from app.workers.tasks.ops_intake import staff_assistant_answer
        staff_assistant_answer.delay(str(tenant.id), staff.id, text[:ops_staff_assistant.MAX_QUESTION], message_id)
        log.info("wa_staff_question_queued", staff_id=staff.id, category=ops_staff_assistant.category(text))
    except Exception as exc:  # noqa: BLE001 -- never break the staff message flow
        log.warning("wa_staff_question_failed", tenant_id=tenant.id, error=type(exc).__name__)


def _handle_inbound_message(db, tenant: Tenant, msg: dict, contacts: list):
    from_number = "+" + msg.get("from", "").lstrip("+")
    wa_msg_id = msg.get("id", "")
    msg_type = msg.get("type", "text")
    # Click-to-WhatsApp ad attribution -- Meta sends this once, on the
    # thread's first inbound message only (Dashboard Metrics Plan Phase 1).
    referral = msg.get("referral")

    # Fast-path dedup check (application level)
    existing = db.query(Message).filter_by(channel_message_id=wa_msg_id).first()
    if existing:
        return

    # Staff are not guests. A message from an active ops staff profile's number (typically a tap on an ops alert's
    # Acknowledge / Can't take it button) goes to the ops handler; a tap on a lead alert's button (payload "la:") or any
    # message from an opted-in team member goes to lead_alert_service. Neither reaches identity resolution, leads, the
    # inbox, push or the concierge.
    payload = _button_payload(msg, msg_type)
    if not (payload and payload.startswith("la:")):
        from app.services.staff_service import find_active_staff_by_phone
        staff = find_active_staff_by_phone(db, tenant.id, from_number)
        if staff is not None:
            _handle_staff_message(db, tenant, staff, msg, msg_type)
            return
    try:
        if _staff_reply(db, tenant, msg, msg_type, from_number):
            return
    except Exception as exc:  # noqa: BLE001 -- never lose a guest message because the staff check broke
        log.warning("wa_staff_reply_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # T1.3: identity resolution goes through the canonical facade --
    # identity_service is the only place for GID resolution, never direct
    # Guest.filter_by() in an endpoint/worker (CLAUDE.md non-negotiable).
    from app.services.identity_service import resolve_gid
    contact = next((c for c in contacts if c.get("wa_id") == msg.get("from")), {})
    contact_name = contact.get("profile", {}).get("name", "")
    guest_id, created = resolve_gid(
        db=db,
        tenant_id=tenant.id,
        signal_type="phone",
        value=from_number,
        source="whatsapp",
        guest_fields={"name": contact_name or "Unknown", "phone": from_number},
    )
    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant.id).first()
    from app.services.guest_names import fill_from_profile
    fill_from_profile(guest, contact_name)          # a booking/call guest with no name gets the WhatsApp profile name

    # Find or create open conversation
    conversation = (
        db.query(Conversation)
        .filter_by(tenant_id=tenant.id, guest_id=guest_id, channel=ChannelType.WHATSAPP, is_open=True)
        .first()
    )
    is_new_conversation = conversation is None
    if not conversation:
        conversation = Conversation(
            id=str(uuid.uuid4()),
            tenant_id=tenant.id,
            guest_id=guest_id,
            channel=ChannelType.WHATSAPP,
            is_open=True,
            # No ai_mode: NULL = follow the workspace's WhatsApp setting, resolved per
            # reply by ai_mode_service. Only a real per-thread "off" is ever stored.
        )
        # Real bug, reported live on the Instagram side of this exact
        # pattern: two webhook deliveries for the same guest arriving
        # milliseconds apart both see "no open conversation" above and both
        # try to create one, splitting the guest's messages across two
        # "twin" conversations -- see migration 099 and
        # process_instagram_dm.py's identical fix for the full story
        # (confirmed root cause of a lead's travel dates silently never
        # reaching generate_ai_summary.py). A SAVEPOINT, not a full
        # db.rollback(), so losing this race only undoes the conversation
        # insert, not anything RLS-scoped or already-committed earlier in
        # this task.
        try:
            with db.begin_nested():
                db.add(conversation)
                db.flush()
        except IntegrityError:
            conversation = (
                db.query(Conversation)
                .filter_by(tenant_id=tenant.id, guest_id=guest_id, channel=ChannelType.WHATSAPP, is_open=True)
                .first()
            )
            is_new_conversation = False
            if conversation is None:
                raise
    if conversation.is_personal_bridge:
        # The guest's one open WhatsApp thread was mirrored from the agent's personal phone, and now they have written to the
        # official number: from here on it is an official thread (the concierge and the inbox may answer it). Personal-phone
        # messages that still arrive in it are skipped by the reply safety net, message by message.
        conversation.source = None
        log.info("wa_personal_bridge_thread_became_official", conversation_id=conversation.id, tenant_id=tenant.id)

    # Extract message body
    body = ""
    media_id = None
    media_type = None

    if msg_type == "text":
        body = msg.get("text", {}).get("body", "")
    elif msg_type in ("image", "video", "audio", "document"):
        media_type = msg_type
        media_id = msg.get(msg_type, {}).get("id", "")
        body = msg.get(msg_type, {}).get("caption", "")
    else:
        body = _describe_other_message(msg_type, msg)

    # Inbox sort key -- Instagram's inbound handlers
    # (process_instagram_dm.py/process_instagram_comment.py) already set this
    # on every message; this path never did, so any WhatsApp conversation the
    # team hasn't replied to yet has a NULL last_message_at, sorts dead last
    # (nullslast()), and gets pushed off the default 50-item inbox fetch by
    # Instagram's much higher volume -- effectively invisible until someone
    # happens to reply to it first.
    conversation.last_message_at = datetime.now(timezone.utc).isoformat()

    message = Message(
        id=str(uuid.uuid4()),
        tenant_id=tenant.id,
        conversation_id=conversation.id,
        direction=MessageDirection.INBOUND,
        channel=ChannelType.WHATSAPP,
        body=body,
        media_url=None,   # populated below, after the message row (and its id) exists
        media_type=None,
        channel_message_id=wa_msg_id,
        channel_status="received",
    )
    db.add(message)
    try:
        db.flush()  # ensure message.id is assigned; unique constraint enforces no-duplicate
    except IntegrityError:
        # DB-level unique constraint on channel_message_id caught a race condition.
        db.rollback()
        log.info("wa_message_duplicate_skipped", wa_msg_id=wa_msg_id)
        return

    # An emergency alerts people now, before the photo download, STOP, flows, keyword replies and the AI. Only what the guest
    # typed: a shared place or contact ("Apollo Hospital") is not a cry for help.
    if body and (msg_type == "text" or media_id):
        from app.services import safety_watch
        safety_watch.on_inbound(db, str(tenant.id), guest_id=guest_id, conversation_id=conversation.id,
                                message_id=message.id, text=body)

    # T1.2: fetch + persist media now that message.id exists (used as the
    # storage key). Best-effort -- a media fetch failure must not roll back
    # the message itself, the text/caption still has value on its own.
    if media_id:
        access_token = _get_wa_access_token(db, tenant.id)
        s3_key, resolved_type = _fetch_and_store_media(tenant.id, message.id, access_token, media_id, media_type)
        if s3_key:
            message.media_url = s3_key
            message.media_type = resolved_type
            db.flush()

    log.info("wa_message_stored", guest_token=_phone_token(from_number), conversation=conversation.id)

    # Click-to-WhatsApp ad attribution -- captured once, on the thread's
    # first inbound message (Dashboard Metrics Plan Phase 1). source_id is
    # the ad/post id per Meta's referral object; there is no adset/campaign
    # id on the referral itself, resolved later by joining ad_id against
    # ad_metrics (Phase 3).
    if referral:
        try:
            from app.services.attribution_service import record_referral_attribution
            record_referral_attribution(
                db, tenant.id,
                conversation_id=conversation.id,
                guest_id=guest_id,
                destination_channel="whatsapp",
                ad_id=referral.get("source_id"),
                source_type=referral.get("source_type"),
                source_url=referral.get("source_url"),
                headline=referral.get("headline"),
                media_type=referral.get("media_type"),
                ctwa_clid=referral.get("ctwa_clid"),
                raw_referral=referral,
                first_message_at=message.created_at,
            )
        except Exception as exc:
            log.warning("wa_attribution_capture_failed", tenant_id=tenant.id, error=str(exc))

    # Leads360 chat auto-create. Real bug, reported live on the Instagram
    # side of this identical pattern: gating on is_new_conversation (true
    # exactly once, on the literal first message) meant a guest whose
    # opener had an empty body (a pure media/document forward, no caption)
    # never got an inquiry created -- not then, not on any later message
    # either, since is_new_conversation is permanently False after that
    # first message. Gating on "no inquiry yet" instead retries on every
    # message until one qualifies, and conversation.inquiry_id being set
    # the first time this fires still guarantees it only ever creates one
    # (identity_service already dedupes the guest; this dedupes the
    # inquiry).
    # A guest writing again to a Lost lead brings it back to Active (lead_reopen; before the lookup below so the lead is
    # reused, never duplicated).
    from app.services import lead_reopen
    lead_reopen.on_contact(db, tenant.id, guest_id, trigger="whatsapp_message", by_guest=True)

    if not conversation.inquiry_id and body:
        try:
            from app.services.inquiry_service import get_or_create_from_chat
            from app.models.inquiry import InquirySource
            # A referral-bearing first message is an ad-attributed lead, not
            # a direct WA_DIRECT inbound -- previously always WA_DIRECT,
            # which made Click-to-WhatsApp leads indistinguishable from
            # organic ones anywhere inquiries.source is read.
            lead_source = InquirySource.CLICK_TO_WA.value if referral else InquirySource.WA_DIRECT.value
            lead_inquiry = get_or_create_from_chat(
                db, tenant.id, guest_id, source=lead_source, message_text=body,
            )
            conversation.inquiry_id = lead_inquiry.id
            db.flush()
            if referral:
                from app.services.attribution_service import link_attribution_to_inquiry
                link_attribution_to_inquiry(db, tenant.id, conversation.id, lead_inquiry.id)
            else:
                # "(Ref WW-HOME-HERO)" from a website WhatsApp button: the page + section that sent this chat.
                from app.services import website_refs
                with db.begin_nested():
                    website_refs.stamp(db, tenant.id, lead_inquiry, body)
        except Exception as exc:
            log.warning("wa_lead_auto_create_failed", tenant_id=tenant.id, error=str(exc))
    # A new number counts as a lead once its message says more than "hi", or it came from an ad (services/lead_check.py).
    from app.services import lead_check
    from app.services import enquiry_form
    enquiry_form.apply_quietly(db, tenant.id, conversation.inquiry_id, body, None)   # the website form's trip lines
    lead_check.settle_quietly(db, tenant.id, guest_id)
    # A reply to a WhatsApp campaign (any days later): Active + "Replied to campaign" on My day (lead_reopen, S3).
    lead_reopen.on_campaign_reply(db, tenant.id, guest_id, message)

    # Another number the guest typed ("reach me on 96...") is kept as an extra phone signal, never a merge.
    if body and msg_type == "text":
        try:
            from app.services import chat_phone_capture
            with db.begin_nested():
                chat_phone_capture.capture_alternates(db, tenant.id, guest_id, body)
        except Exception as exc:  # noqa: BLE001 -- the message is stored either way
            log.warning("wa_alternate_phone_capture_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # Notify SSE subscribers so the inbox updates without a page refresh
    try:
        import redis as _redis
        from app.core.config import settings as _settings
        _r = _redis.Redis.from_url(_settings.REDIS_URL, decode_responses=True, socket_connect_timeout=2)
        import json as _json
        _r.publish(f"sse:{tenant.id}", _json.dumps({
            "event": "message_received",
            "conversation_id": conversation.id,
            "channel": "whatsapp",
            "guest_name": guest.name,
            "guest_phone": guest.phone,
            "preview": body[:120],
        }))
        _r.close()
    except Exception as _sse_exc:
        log.warning("sse_publish_failed", error=str(_sse_exc))

    # Push notification (for staff with PWA on mobile / browser closed)
    try:
        from app.services.push_service import send_to_tenant
        guest_name = guest.name or "Guest"
        send_to_tenant(
            db=db,
            tenant_id=tenant.id,
            title="New WhatsApp message",
            body=f"{guest_name}: {(body or '')[:80]}",
            url=f"/dashboard/inbox?id={conversation.id}",
            tag="haip-message",
            user_id=conversation.assigned_to or None,
        )
    except Exception as _push_exc:
        log.warning("push_notify_failed", error=str(_push_exc))

    # ── D1: Opt-out / opt-in detection ───────────────────────────────────────
    if body and body.strip():
        try:
            from app.services.opt_out_detector import detect_opt_out
            from app.services.opt_out_responder import process_opt_out_event
            result = detect_opt_out(body)
            if result.matched and result.direction:
                process_opt_out_event(
                    db=db,
                    tenant_id=tenant.id,
                    guest_id=guest.id,
                    guest_phone=from_number,
                    direction=result.direction,
                    matched_keyword=result.matched_keyword or "",
                )
                log.info("opt_out_detected", direction=result.direction, kw=result.matched_keyword)
                # For opt-out, skip concierge draft (don't reply twice)
                if result.direction == "opt_out":
                    # A whole-message STOP also switches the AI off on this thread (services/ai_handoff.py); a keyword
                    # inside a sentence ("cancel my booking") does not.
                    from app.services import ai_handoff
                    if ai_handoff.is_stop_message(body):
                        try:
                            ai_handoff.turn_off(db, tenant, conversation, "guest_stop", guest=guest)
                        except Exception as exc:  # noqa: BLE001 -- still no AI reply to a STOP
                            db.rollback()
                            log.error("ai_handoff_failed", conversation_id=conversation.id, error=str(exc)[:200])
                    return
        except Exception as exc:
            log.error("opt_out_detection_failed", error=str(exc))

    # ── Guest app: "My trip" is answered with the guest's private link (sign-in without a code) ──
    if body and body.strip():
        try:
            from app.services import guest_login
            if guest_login.on_guest_message(db, tenant, guest, body, message.id):
                message.automation_outcome = "guest_app_link"
                db.commit()
                return
        except Exception as exc:  # noqa: BLE001 -- fall through to the normal reply
            db.rollback()
            log.warning("guest_app_link_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Guest ops ticket waiting for "Is it fixed?": YES closes it, NO reopens + escalates (guest_ops_tickets). The
    # concierge still answers the message as usual. A message that answered a ticket is not also read as the mid-stay
    # check's answer below (a "no, still broken" would open a second ops item).
    ticket_answer = None
    if body and body.strip():
        from app.services import guest_ops_tickets
        ticket_answer = guest_ops_tickets.on_guest_message(db, tenant.id, guest_id, body)

    # ── Ops: the guest's answer to the day-2 mid-stay check (ops_midstay_check) ──
    # "1" / "all good" = noted on the stay file, no AI reply; anything else = an ops item, and the AI still answers.
    midstay_answer = None
    if ticket_answer is None:
        try:
            from app.services import ops_midstay_check
            midstay_answer = ops_midstay_check.on_guest_message(
                db, tenant.id, guest.id, conversation.id, body, message_id=message.id
            )
            if midstay_answer == "positive":
                message.automation_outcome = "midstay_check_positive"
                db.commit()
                return
        except Exception as exc:  # noqa: BLE001 -- fall through to the normal AI reply
            db.rollback()
            log.warning("ops_midstay_check_reply_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Ops: the guest's answer to the pre-checkout recovery check (ops_recovery_check) ──
    # "all good" = noted, no AI reply; anything else flags the manager and the AI still answers.
    if ticket_answer is None and midstay_answer is None:
        try:
            from app.services import ops_recovery_check
            if ops_recovery_check.on_guest_message(
                db, tenant.id, guest.id, conversation.id, body, message_id=message.id
            ) == "positive":
                message.automation_outcome = "recovery_check_positive"
                db.commit()
                return
        except Exception as exc:  # noqa: BLE001 -- fall through to the normal AI reply
            db.rollback()
            log.warning("ops_recovery_check_reply_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Ops: the guest's answer to the day-after-check-out review request (ops_review_request) ──
    # Any answer gets thanks + the Google review link (no gating); 1-3 also opens a guest ticket. No AI reply.
    if ticket_answer is None and midstay_answer is None:
        try:
            from app.services import ops_review_request
            if ops_review_request.on_guest_message(
                db, tenant.id, guest.id, conversation.id, body, message_id=message.id
            ):
                message.automation_outcome = "review_request_answered"
                db.commit()
                return
        except Exception as exc:  # noqa: BLE001 -- fall through to the normal AI reply
            db.rollback()
            log.warning("ops_review_request_reply_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Lead workflows: "Call me back" on one of our missed-call / no-answer WhatsApps ──
    # A callback task + a short "we'll call you" reply (lead_playbooks.on_callback_tap) instead of an AI answer.
    try:
        from app.services.lead_playbook_engine import is_callback_tap
        context_wamid = (msg.get("context") or {}).get("id")
        if is_callback_tap(db, tenant.id, msg_type, body.strip(), context_wamid):
            message.automation_outcome = "playbook_callback_requested"
            db.commit()
            from app.workers.tasks.lead_playbooks import on_callback_tap
            on_callback_tap.apply_async(kwargs={"tenant_id": tenant.id, "guest_id": guest.id, "inquiry_id": conversation.inquiry_id,
                                                "wa_msg_id": wa_msg_id, "button_text": body.strip()}, countdown=2)
            return
    except Exception as exc:  # noqa: BLE001 -- fall through to the normal AI reply
        log.warning("playbook_callback_tap_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Growth links, packages and the booking form (WhatsApp step 3) ──────
    # A first message carrying "(ref w-xxxxxxxx)" counts a chat for that click-to-chat link; a tap on a package row or
    # its buttons is answered by wa_catalog; booking-form answers are saved on the enquiry. The AI stays out of the last two.
    try:
        from app.services import wa_booking_form, wa_catalog, wa_entry_links
        if body and wa_entry_links.count_chat(db, tenant.id, body):
            db.commit()
        if msg_type == "interactive":
            if wa_booking_form.apply(db, tenant.id, guest, conversation, msg):
                message.automation_outcome = "booking_form_answered"
                db.commit()
                return
            if wa_catalog.handle(db, tenant.id, guest, conversation, msg):
                message.automation_outcome = "packages_answered"
                db.commit()
                return
    except Exception as exc:  # noqa: BLE001 -- fall through to the normal reply path
        db.rollback()
        log.warning("wa_growth_inbound_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Flow canvas (services/flow_nodes.py): the answer to a flow's waiting step, else a keyword flow ─────
    # Before keyword replies and the AI; a flow that took the message keeps both out.
    if body and body.strip() and msg_type not in _NO_AI_TYPES:
        try:
            from app.services import flow_nodes
            flow_outcome = flow_nodes.on_inbound(db, tenant.id, guest, conversation, msg, body.strip(), message.id)
            if flow_outcome:
                message.automation_outcome = flow_outcome
                db.commit()
                return
        except Exception as exc:  # noqa: BLE001 -- fall through to keyword replies and the AI
            db.rollback()
            log.warning("wa_flow_inbound_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Location reply / first-message welcome (services/wa_bot_replies.py: order + one reply per message) ─────
    # After the flow canvas: a keyword flow (e.g. "hi") answers a new guest instead of the welcome, never both.
    from app.services import wa_bot_replies
    bot_reply = wa_bot_replies.on_inbound(db, tenant, guest, conversation, message, msg_type)
    if bot_reply == "location":
        return

    # ── WhatsApp keyword auto-replies (services/wa_keyword_replies.py) ─────
    # An active "wa_message_received" rule whose keyword is in the message answers it; the AI then stays out.
    if not bot_reply and body and body.strip() and msg_type not in _NO_AI_TYPES:
        try:
            from app.services import wa_keyword_replies
            if wa_keyword_replies.handle(db, tenant.id, guest, conversation, body.strip()):
                message.automation_outcome = "matched_auto_replied"
                db.commit()
                return
        except Exception as exc:  # noqa: BLE001 -- fall through to the normal AI reply
            db.rollback()
            log.warning("wa_keyword_reply_failed", tenant_id=tenant.id, error=str(exc)[:200])

    # ── Trigger AI Concierge ───────────────────────────────────────────────
    # Only trigger for text/interactive messages (not raw media without caption)
    # Phase 2.5 agent-accountability instrumentation (HAIP_Agent_Analytics_Dashboard_Plan_1.md #2.5.2): a message that
    # reaches here matched no keyword reply -- outcome is AI-drafted vs no response, same vocabulary as the IG side.
    # Queued even when the WhatsApp mode is off: concierge_draft then makes no model call but refreshes the lead summary.
    from app.services.ai_mode_service import can_send
    if body and body.strip() and msg_type not in _NO_AI_TYPES and can_send(conversation, message):
        try:
            from app.workers.tasks.concierge_draft import concierge_draft
            from app.services.concierge_service import mark_pending_draft, DEBOUNCE_SECONDS
            # Message-burst debounce: mark this message as the latest for
            # the conversation before queueing, with a delay long enough
            # to catch a guest's rapid-fire follow-up, so a burst produces
            # one combined draft instead of one disjointed reply per
            # message (see concierge_service.py).
            mark_pending_draft(tenant.id, conversation.id, message.id)
            concierge_draft.apply_async(
                kwargs={
                    "message_id": message.id,
                    "conversation_id": conversation.id,
                    "tenant_id": tenant.id,
                },
                countdown=DEBOUNCE_SECONDS,
            )
            log.info(
                "concierge_draft_queued",
                message_id=message.id,
                conversation=conversation.id,
            )
            message.automation_outcome = "no_match_ai_drafted"
        except Exception as exc:
            log.error("failed_to_queue_concierge_draft", error=str(exc))
            message.automation_outcome = "no_match_no_response"
    else:
        message.automation_outcome = "no_match_no_response"
    db.commit()


def _handle_status_update(db, tenant: Tenant, status_obj: dict):
    """
    Process a Meta delivery-status callback and advance the message's
    delivery_state (sent → delivered → read, or → failed).

    status_obj shape (from Meta docs):
      {
        "id": "<wamid>",
        "status": "delivered" | "read" | "sent" | "failed",
        "timestamp": "...",
        "recipient_id": "...",
        "errors": [{"code": ..., "title": "..."}]   # only on failed
      }
    """
    wamid = status_obj.get("id")
    meta_status = status_obj.get("status", "")

    if not wamid or meta_status not in _META_STATUS_MAP:
        return  # ignore unknown statuses

    # Meta's pricing for this message (category, billable): kept once per message for cost reports (wa_costs).
    try:
        from app.services import wa_costs
        wa_costs.record(db, str(tenant.id), status_obj)
    except Exception as exc:  # noqa: BLE001 -- cost is a report; the delivery status still applies
        log.warning("wa_pricing_record_failed", error=str(exc)[:200])

    new_state = _META_STATUS_MAP[meta_status]

    message = db.query(Message).filter_by(
        tenant_id=tenant.id,
        channel_message_id=wamid,
    ).first()

    if not message:
        # A team alert to a staff member has no Message row either (playbook_actions.wa_message_id).
        from app.services import lead_alert_sender
        if lead_alert_sender.apply_status_callback(db, str(tenant.id), status_obj):
            return
        # Nor does an ops alert to a staff member (ops_alert_sends).
        from app.services import ops_alert_sender
        matched, follow_ups = ops_alert_sender.apply_status_callback(db, str(tenant.id), status_obj)
        if matched:
            if follow_ups:
                db.commit()
                from app.workers.tasks.ops_escalation import queue_delivery
                queue_delivery(str(tenant.id), follow_ups)
            return
        # Not an inbox message. A message sent by a campaign has no Message
        # row: its status goes to the campaign's per-recipient record (and the
        # campaign's delivered/read counters).
        from app.services import wa_campaign_delivery
        if wa_campaign_delivery.apply_status_callback(db, str(tenant.id), status_obj):
            return
        log.warning(
            "wa_status_update_no_message",
            wamid=wamid,
            status=meta_status,
        )
        return

    # A campaign message shown in the inbox is also a row in the campaign's
    # report: keep both in step.
    meta = message.channel_metadata
    if isinstance(meta, dict) and meta.get("campaign_id"):
        from app.services import wa_campaign_delivery
        wa_campaign_delivery.apply_status_callback(db, str(tenant.id), status_obj)

    # Only advance state — never go backwards (read > delivered > sent)
    _STATE_RANK = {
        MessageDeliveryState.PENDING:   0,
        MessageDeliveryState.QUEUED:    1,
        MessageDeliveryState.SENT:      2,
        MessageDeliveryState.DELIVERED: 3,
        MessageDeliveryState.READ:      4,
        MessageDeliveryState.FAILED:    5,
        MessageDeliveryState.REJECTED:  5,
    }
    current_rank = _STATE_RANK.get(message.delivery_state, 0)
    new_rank = _STATE_RANK.get(new_state, 0)

    if new_rank >= current_rank:
        message.delivery_state = new_state
        message.channel_status = meta_status

        if meta_status == "failed":
            # In words + the next step ("This number isn't on WhatsApp..."), and on Workflows > Activity.
            from app.services import wa_delivery_errors
            errors = status_obj.get("errors", [])
            message.delivery_error = wa_delivery_errors.describe(errors)[:500]
            try:
                with db.begin_nested():
                    wa_delivery_errors.record(db, str(tenant.id), message, errors)
            except Exception as exc:  # noqa: BLE001 -- the activity row must never lose the delivery update
                log.warning("wa_undeliverable_record_failed", message_id=message.id, error=str(exc)[:200])
        else:
            message.delivery_error = None

        log.info(
            "wa_delivery_state_updated",
            message_id=message.id,
            wamid=wamid,
            new_state=new_state.value,
        )
        if isinstance(meta, dict) and meta.get("source") == "quote":   # lead journey: proposal delivered / read
            try:
                from app.services.lead_journey_tracker import on_message_status
                with db.begin_nested():
                    on_message_status(db, str(tenant.id), message, meta_status)
            except Exception as exc:  # noqa: BLE001 -- tracking must never lose the delivery update
                log.warning("journey_quote_status_failed", message_id=message.id, error=str(exc)[:200])
