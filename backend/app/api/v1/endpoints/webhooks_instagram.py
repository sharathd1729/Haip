"""
Instagram DM webhook receiver.

Meta sends the same webhook format for both WhatsApp and Instagram.
Register this URL in your Meta App → Webhooks → instagram → messages.

Verification:  GET /webhooks/instagram?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
Inbound DMs:   POST /webhooks/instagram  (X-Hub-Signature-256 header)
"""

import json
from secrets import compare_digest
from fastapi import APIRouter, Depends, Request, HTTPException, Query
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.services import webhook_verify_service
from fastapi.responses import PlainTextResponse
from starlette.concurrency import run_in_threadpool
from app.core.config import settings
from app.core.webhook_security import verify_meta_signature_any
import structlog

log = structlog.get_logger()
router = APIRouter(prefix="/webhooks", tags=["webhooks-instagram"])


# ── Webhook verification (GET) ────────────────────────────────────────────────

@router.get("/instagram")
def verify_instagram_webhook(
    hub_mode: str = Query(None, alias="hub.mode"),
    hub_verify_token: str = Query(None, alias="hub.verify_token"),
    hub_challenge: str = Query(None, alias="hub.challenge"),
    db: Session = Depends(get_db),
):
    # Per-workspace Instagram token (a WhatsApp token does not verify here); legacy shared token
    # still accepted while ALLOW_LEGACY_WEBHOOK_VERIFY_TOKEN is on.
    if hub_mode == "subscribe" and webhook_verify_service.verify(db, "instagram", hub_verify_token):
        log.info("instagram_webhook_verified")
        return PlainTextResponse(hub_challenge)
    raise HTTPException(status_code=403, detail="Webhook verification failed")


# ── Inbound DMs (POST) ────────────────────────────────────────────────────────

@router.post("/instagram")
async def receive_instagram_webhook(request: Request):
    body = await request.body()
    sig = request.headers.get("X-Hub-Signature-256", "")

    try:
        payload = json.loads(body)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON")

    if payload.get("object") != "instagram":
        return {"status": "ignored"}

    # Tenant-stored app_secret for the integration matching this IG account.
    # Verified alongside the server's META_APP_SECRET below -- see
    # verify_meta_signature_any for why a wrong tenant value must not be
    # allowed to block inbound on its own.
    app_secret = ""
    other_secrets: list[tuple[str, str]] = []
    entries = payload.get("entry", [])
    ig_account_id = entries[0].get("id") if entries else None

    def _lookup_secrets() -> None:
        # Blocking DB work: runs in the thread pool. On the event loop a wait for a pooled connection froze the whole
        # worker, so finished requests could not hand theirs back and the API locked up (11 Dec 2026).
        nonlocal app_secret
        try:
            from app.core.database import SessionLocal
            from app.models.integration import INSTAGRAM_INBOUND_STATUSES, Integration
            from app.core.encryption import decrypt_credentials
            _db = SessionLocal()
            try:
                # Same statuses the worker accepts: a workspace whose Meta app
                # has its own secret must still verify while its token is
                # marked bad, or the signature check 401s the DM before the
                # worker ever sees it.
                _candidates = (
                    _db.query(Integration)
                    .filter(Integration.kind == "instagram", Integration.status.in_(INSTAGRAM_INBOUND_STATUSES))
                    .all()
                )
                _ig = next(
                    (
                        c for c in _candidates
                        if (c.config or {}).get("instagram_business_account_id") == ig_account_id
                    ),
                    None,
                )
                if _ig:
                    _creds = decrypt_credentials(_ig.credentials_kms_blob)
                    app_secret = _creds.get("app_secret", "")
                    # The same workspace's other Meta apps: when its Facebook page is linked to this Instagram account,
                    # its own Meta app (the one behind its WhatsApp) delivers the DMs and signs them with ITS secret
                    # (Jade, 14 Nov: every DM rejected against both the Instagram and the server secret).
                    for _other in (
                        _db.query(Integration)
                        .filter(Integration.tenant_id == _ig.tenant_id,
                                Integration.kind.in_(["whatsapp_meta", "whatsapp", "meta_ads"]))
                        .all()
                    ):
                        try:
                            _s = decrypt_credentials(_other.credentials_kms_blob).get("app_secret", "") if _other.credentials_kms_blob else ""
                        except Exception:  # noqa: BLE001 -- one unreadable row must not block the others
                            _s = ""
                        if _s and _s != app_secret:
                            other_secrets.append((f"{_other.kind}_app_secret", _s))
            finally:
                _db.close()
        except Exception as _e:
            log.warning("instagram_webhook_secret_lookup_failed", error=str(_e))

    if ig_account_id:
        await run_in_threadpool(_lookup_secrets)

    # Raises 401 when no held secret matches; in dev with none configured it
    # logs a warning and continues.
    try:
        matched = verify_meta_signature_any(
            body=body,
            signature_header=sig,
            env=settings.ENVIRONMENT,
            secrets=[("tenant_app_secret", app_secret), *other_secrets, ("META_APP_SECRET", settings.META_APP_SECRET)],
        )
    except HTTPException:
        # Say which Instagram account the rejected webhook was for and whether we found a saved secret
        # for it. "tried META_APP_SECRET only" alone cannot tell a wrong secret from an account ID that
        # matches no connected integration.
        log.warning(
            "instagram_webhook_rejected",
            ig_account_id=ig_account_id,
            tenant_secret_found=bool(app_secret),
            other_secrets_tried=[label for label, _ in other_secrets],
        )
        raise
    if matched not in ("tenant_app_secret", "META_APP_SECRET", "none"):
        log.info("instagram_webhook_verified_by_other_app", ig_account_id=ig_account_id, secret=matched)
    if app_secret and matched == "META_APP_SECRET":
        # Accepted, but the secret saved on the integration is wrong. Loud so
        # it gets corrected rather than silently depending on the fallback.
        log.error(
            "instagram_tenant_app_secret_stale",
            ig_account_id=ig_account_id,
            detail="Webhook verified via META_APP_SECRET; the app_secret saved on "
                   "the Instagram integration does not match what Meta signs with.",
        )

    for entry in payload.get("entry", []):
        ig_account_id = entry.get("id")
        for messaging_event in entry.get("messaging", []):
            _handle_messaging_event(ig_account_id, messaging_event)
        # T1.1: comment events arrive via entry.changes, not entry.messaging.
        for change in entry.get("changes", []):
            if change.get("field") in ("comments", "live_comments"):
                _handle_comment_event(ig_account_id, change.get("value", {}), live=change.get("field") == "live_comments")

    return {"status": "ok"}


def _handle_messaging_event(ig_account_id: str, event: dict):
    """Route a single messaging event to the right handler."""
    sender_id = event.get("sender", {}).get("id", "")

    if event.get("message", {}).get("is_echo"):
        # An echo is Meta notifying us that the business account sent a
        # message -- via ANY client, including an agent replying directly in
        # the native Instagram app rather than through HAIP. Previously this
        # was discarded entirely, so those replies never appeared in the
        # HAIP inbox even though they'd actually been sent. Store them as
        # outbound messages instead.
        _handle_outbound_echo(ig_account_id, event)
        return

    if "message" in event:
        _handle_inbound_dm(ig_account_id, sender_id, event)
    elif "referral" in event:
        # Meta can send "this person came from that ad" as its own event, with no message. It matched nothing
        # here and was dropped, so most ad chats never had an ad recorded.
        _handle_referral_event(ig_account_id, sender_id, event)
    elif "postback" in event:
        _handle_postback(ig_account_id, sender_id, event)
    elif "read" in event:
        _handle_seen(ig_account_id, sender_id, event)
    elif "story_mention" in event:
        _handle_story_mention(ig_account_id, sender_id, event)


def _handle_seen(ig_account_id: str, sender_id: str, event: dict):
    """Queue "the person opened our DMs" (messaging_seen): counts as opened for the automations that wrote to them."""
    if not sender_id:
        return
    try:
        from app.workers.tasks.process_instagram_seen import process_instagram_seen
        process_instagram_seen.delay({"ig_account_id": ig_account_id, "sender_id": sender_id,
                                      "timestamp": event.get("timestamp")})
    except Exception as exc:
        log.error("instagram_seen_queue_failed", error=str(exc))


def _handle_referral_event(ig_account_id: str, sender_id: str, event: dict):
    """Queue recording of an ad referral that arrived without a message."""
    if not sender_id or not event.get("referral"):
        return
    try:
        from app.workers.tasks.process_instagram_referral import process_instagram_referral
        process_instagram_referral.delay({
            "ig_account_id": ig_account_id, "sender_id": sender_id,
            "referral": event.get("referral"), "timestamp": event.get("timestamp"),
        })
        log.info("instagram_referral_queued", sender=sender_id)
    except Exception as exc:
        log.error("instagram_referral_queue_failed", error=str(exc))


def _handle_inbound_dm(ig_account_id: str, sender_id: str, event: dict):
    """Queue processing for an inbound Instagram DM."""
    message = event.get("message", {})
    mid = message.get("mid", "")

    payload_data = {
        "ig_account_id": ig_account_id,
        "sender_id": sender_id,
        "message_id": mid,
        "text": message.get("text", ""),
        "attachments": message.get("attachments", []),
        "timestamp": event.get("timestamp"),
        "reply_to": message.get("reply_to", {}),
        # A tap on a quick reply / button: its payload (igauto:... = one of our automations, services/ig_automation.py).
        "quick_reply_payload": (message.get("quick_reply") or {}).get("payload", ""),
        # T0.3: ad attribution for a Click-to-Instagram-Direct ad. Meta's documented shape nests it in
        # "message" (message.referral); only the sibling was read, so every ad chat landed as organic (Dec 2026).
        "referral": message.get("referral") or event.get("referral") or {},
    }

    try:
        from app.workers.tasks.process_instagram_dm import process_instagram_dm
        process_instagram_dm.delay(payload_data)
        log.info("instagram_dm_queued", mid=mid, sender=sender_id)
    except Exception as exc:
        log.error("instagram_dm_queue_failed", error=str(exc))


def _handle_outbound_echo(ig_account_id: str, event: dict):
    """Queue processing for a message the business account sent outside HAIP."""
    message = event.get("message", {})
    mid = message.get("mid", "")
    # For an echo, "recipient" is the guest the business account messaged --
    # the roles are reversed relative to an inbound DM.
    recipient_id = event.get("recipient", {}).get("id", "")

    payload_data = {
        "ig_account_id": ig_account_id,
        "recipient_id": recipient_id,
        "message_id": mid,
        "text": message.get("text", ""),
        "attachments": message.get("attachments", []),
        "timestamp": event.get("timestamp"),
    }

    try:
        from app.workers.tasks.process_instagram_dm import ECHO_DELAY_SECONDS, process_instagram_echo
        # HAIP's own sends echo back too: wait until the sending task has stored the message id, so the echo task finds it
        # and skips it instead of filing HAIP's message again as an Instagram app reply.
        process_instagram_echo.apply_async(args=[payload_data], countdown=ECHO_DELAY_SECONDS)
        log.info("instagram_echo_queued", mid=mid)
    except Exception as exc:
        log.error("instagram_echo_queue_failed", error=str(exc))


def _handle_comment_event(ig_account_id: str, value: dict, live: bool = False):
    """
    Queue processing for an inbound Instagram comment.

    T1.1: value shape per Meta's Instagram Platform webhook spec:
      {
        "id": "<comment_id>",
        "text": "...",
        "from": {"id": "<sender_id>", "username": "..."},
        "media": {"id": "<media_id>", "ad_id": "...", "ad_title": "..."},
      }
    """
    from_obj = value.get("from") or {}
    sender_id = from_obj.get("id", "")
    comment_id = value.get("id", "")

    # Guard against self-reply loops -- skip comments posted by the business
    # account itself (e.g. its own reply to an earlier comment), same pattern
    # as the is_echo check for DMs.
    if not sender_id or sender_id == ig_account_id:
        return

    media = value.get("media") or {}
    payload_data = {
        "ig_account_id": ig_account_id,
        "sender_id": sender_id,
        "comment_id": comment_id,
        "text": value.get("text", ""),
        "media_id": media.get("id", ""),
        "media_ad_id": media.get("ad_id", ""),
        "media_ad_title": media.get("ad_title", ""),
        # Meta includes the commenter's username directly in the comment
        # webhook (comments are public content, unlike DM sender profiles,
        # which are consent-gated behind a separate Graph API call --
        # confirmed live that call 500s with IGApiException 230 "User
        # consent is required" for essentially every DM sender). Free,
        # no extra API round trip needed.
        "sender_username": from_obj.get("username", ""),
        "live": live,  # a comment during an Instagram Live (field live_comments): its own automation trigger
    }

    try:
        from app.workers.tasks.process_instagram_comment import process_instagram_comment
        process_instagram_comment.delay(payload_data)
        log.info("instagram_comment_queued", comment_id=comment_id, sender=sender_id)
    except Exception as exc:
        log.error("instagram_comment_queue_failed", error=str(exc))


def _handle_postback(ig_account_id: str, sender_id: str, event: dict):
    postback = event.get("postback", {})
    log.info("instagram_postback", sender=sender_id, payload=postback.get("payload"))
    _handle_inbound_dm(ig_account_id, sender_id, {
        **event,
        "message": {
            "mid": f"postback_{event.get('timestamp', '')}",
            # A button with no title must not store its payload ("igauto:<rule>:open") as the guest's words.
            "text": postback.get("title") or "[button]",
            "quick_reply": {"payload": postback.get("payload", "")},
        },
    })


def _handle_story_mention(ig_account_id: str, sender_id: str, event: dict):
    log.info("instagram_story_mention", sender=sender_id)
    _handle_inbound_dm(ig_account_id, sender_id, {
        **event,
        "message": {
            "mid": f"story_{event.get('timestamp', '')}",
            "text": "[Story mention]",
            "attachments": [event.get("story_mention", {})],
        },
    })
