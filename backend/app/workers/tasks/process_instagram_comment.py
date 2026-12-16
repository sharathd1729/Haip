"""
Celery task: process an inbound Instagram comment.

T1.2 — mirrors process_instagram_dm.py's structure (identity via
identity_service, deferred profile-name fetch, SSE publish with
guest_name/preview) with a comment-specific dedupe key and
channel_metadata tagging so comment-origin messages are distinguishable
from DMs within the same guest conversation.

Flow: dedupe by comment_id → resolve identity → find/create conversation
    → store message (tagged channel_metadata.source == "comment")
    → publish SSE → [Phase 2: keyword-match against automation_rules,
    reply + stop if matched] → else queue concierge_draft as fallback.

Phase 2 (keyword auto-reply) and Phase 3 (fallback gating) are not yet
built -- see Architecture Decision #3 in the Instagram module build
plan. Until then this always falls through to the AI concierge draft,
same as process_instagram_dm today.
"""

from __future__ import annotations
import logging
import uuid
from datetime import datetime, timezone
from sqlalchemy.orm import Session

from app.services import ai_mode_service
from app.core.database import SessionLocal
from app.models.integration import INSTAGRAM_INBOUND_STATUSES, Integration
from app.models.guest import Guest
from app.models.conversation import Conversation, Message, ChannelType, MessageDirection
from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(bind=True, max_retries=3, default_retry_delay=60, name="process_instagram_comment")
def process_instagram_comment(self, payload: dict) -> dict:
    """
    payload keys:
      ig_account_id  — the business Instagram account ID
      sender_id      — Instagram-scoped user ID of the commenter
      comment_id     — Meta comment ID
      text           — comment text
      media_id       — the post/reel the comment was made on
      media_ad_id    — present if the post is a running ad
      media_ad_title — ad title, if applicable
      sender_username — commenter's @handle, if Meta included one (free,
                        no separate Graph API call -- unlike DMs)
    """
    from app.core.database import set_tenant_context
    db: Session = SessionLocal()
    try:
        ig_account_id = payload.get("ig_account_id", "")
        sender_id = payload.get("sender_id", "")
        sender_username = payload.get("sender_username", "")
        comment_id = payload.get("comment_id", "")
        text = payload.get("text", "")
        media_id = payload.get("media_id", "")
        media_ad_id = payload.get("media_ad_id", "")
        media_ad_title = payload.get("media_ad_title", "")

        if not sender_id or not comment_id:
            return {"status": "skipped", "reason": "no sender_id or comment_id"}

        # ── Find the tenant's Instagram integration by ig_account_id ───────
        candidates = (
            db.query(Integration)
            .filter(Integration.kind == "instagram", Integration.status.in_(INSTAGRAM_INBOUND_STATUSES))
            .all()
        )
        integration = next(
            (c for c in candidates if (c.config or {}).get("instagram_business_account_id") == ig_account_id),
            None,
        )
        if not integration:
            # error, not warning: this drops a customer's message for good.
            logger.error("Instagram comment received but no matching integration for account %s", ig_account_id)
            return {"status": "skipped", "reason": "no integration"}

        tenant_id = integration.tenant_id
        set_tenant_context(db, tenant_id)

        # ── Dedup by comment_id ─────────────────────────────────────────────
        existing = db.query(Message).filter_by(channel_message_id=f"comment_{comment_id}").first()
        if existing:
            return {"status": "duplicate", "comment_id": comment_id}

        # ── Resolve or create guest via identity_service (T0.1 pattern) ─────
        # Same identity signal as DMs -- a commenter and a DM sender are the
        # same Instagram-scoped user ID, so they resolve to the same guest.
        # Meta hands us the commenter's username directly on the webhook
        # (public content, not consent-gated like a DM sender's profile) --
        # use it immediately instead of the numeric placeholder when present.
        display_name = f"@{sender_username}" if sender_username else f"IG User {sender_id[-6:]}"

        from app.services.identity_service import resolve_gid
        guest_id, created = resolve_gid(
            db=db,
            tenant_id=tenant_id,
            signal_type="instagram_user_id",
            value=sender_id,
            source="instagram_comment",
            guest_fields={"name": display_name},
        )
        guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
        if created:
            logger.info("Created new guest from Instagram comment: %s (%s)", guest_id, display_name)
        elif sender_username and guest and guest.name and guest.name.startswith("IG User "):
            # Guest already existed (e.g. created via an earlier DM, stuck on
            # the placeholder since DM sender profiles are consent-gated) --
            # this comment's free username resolves it immediately, no need
            # to queue the doomed API backfill below.
            guest.name = f"@{sender_username}"
            db.commit()
            logger.info("Resolved existing guest's name from Instagram comment: %s -> @%s", guest_id, sender_username)

        # T0.4 pattern: defer the profile-name fetch, never block ingest on it.
        # Not needed when we already have a real username from the webhook.
        if guest and guest.name and guest.name.startswith("IG User "):
            from app.workers.tasks.process_instagram_dm import backfill_instagram_guest_name
            backfill_instagram_guest_name.apply_async(
                kwargs={"tenant_id": tenant_id, "guest_id": guest_id, "sender_id": sender_id},
                countdown=1,
            )

        # ── Find or create open conversation (shared with DMs) ──────────────
        channel_val = ChannelType.INSTAGRAM if hasattr(ChannelType, "INSTAGRAM") else "instagram"
        conversation = (
            db.query(Conversation)
            .filter_by(tenant_id=tenant_id, guest_id=guest_id, is_open=True)
            .filter(Conversation.channel == channel_val)
            .first()
        )
        if not conversation:
            conversation = Conversation(
                id=str(uuid.uuid4()),
                tenant_id=tenant_id,
                guest_id=guest_id,
                channel=channel_val,
                is_open=True,
                # No ai_mode: NULL = follow the workspace's Instagram setting (ai_mode_service).
            )
            db.add(conversation)
            db.flush()

        # ── Store message, tagged as a comment (not a DM) ────────────────────
        channel_meta = {"source": "comment", "comment_id": comment_id, "media_id": media_id}
        if media_ad_id:
            channel_meta["media_ad_id"] = media_ad_id
            channel_meta["media_ad_title"] = media_ad_title

        message = Message(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            conversation_id=conversation.id,
            channel_message_id=f"comment_{comment_id}",
            direction=MessageDirection.INBOUND,
            channel=channel_val,
            body=text or "[comment]",
            channel_status="received",
            channel_metadata=channel_meta,
        )
        db.add(message)
        conversation.last_message_at = datetime.now(timezone.utc).isoformat()
        db.flush()
        db.commit()

        logger.info(
            "Stored Instagram comment: message=%s guest=%s conversation=%s comment=%s",
            message.id, guest_id, conversation.id, comment_id,
        )

        # Ad attribution -- a comment on a running ad post carries media_ad_id
        # (Dashboard Metrics Plan Phase 1). No inquiry-linking here: unlike
        # the DM/WhatsApp paths, this flow doesn't auto-create a lead, so
        # inquiry_id stays null until/unless a later message on the same
        # conversation creates one (out of scope to backfill retroactively).
        # Every comment records where it was made (16 Dec 2026, owner: track each comment and DM): the ad, else the
        # post / reel (media id; no extra Graph call). One row per conversation; an ad later replaces a post.
        if media_ad_id or media_id:
            try:
                from app.services.attribution_service import record_referral_attribution
                record_referral_attribution(
                    db, tenant_id,
                    conversation_id=conversation.id,
                    guest_id=guest_id,
                    destination_channel="instagram",
                    ad_id=media_ad_id or None,
                    source_type="ad" if media_ad_id else "comment",
                    headline=media_ad_title or None,
                    raw_referral={"via": "comment", "media_ad_id": media_ad_id, "media_ad_title": media_ad_title, "media_id": media_id},
                    first_message_at=message.created_at,
                )
                db.commit()
            except Exception as exc:
                db.rollback()
                logger.warning("ig_comment_attribution_capture_failed: %s", exc)

        # Notify SSE subscribers so the inbox updates without a page refresh
        try:
            import redis as _redis
            from app.core.config import settings as _settings
            _r = _redis.Redis.from_url(_settings.REDIS_URL, decode_responses=True, socket_connect_timeout=2)
            import json as _json
            _r.publish(f"sse:{tenant_id}", _json.dumps({
                "event": "message_received",
                "conversation_id": conversation.id,
                "channel": "instagram",
                "guest_name": guest.name if guest else display_name,
                "preview": (text or "[comment]")[:120],
            }))
            _r.close()
        except Exception as _sse_exc:
            logger.warning("sse_publish_failed: %s", _sse_exc)

        # Push notification (for staff with PWA on mobile / browser closed) --
        # same gap as process_instagram_dm.py: SSE alone only reaches an
        # already-open tab.
        if not payload.get("backfill"):  # an old comment read by "answer existing comments": no "new comment" push
            try:
                from app.services.push_service import send_to_tenant
                guest_name = guest.name if guest else display_name
                send_to_tenant(
                    db=db,
                    tenant_id=tenant_id,
                    title="New Instagram comment",
                    body=f"{guest_name}: {(text or '[comment]')[:80]}",
                    url=f"/dashboard/inbox?id={conversation.id}",
                    tag="haip-message",
                    user_id=conversation.assigned_to or None,
                )
            except Exception as _push_exc:
                logger.warning("push_send_failed: %s", _push_exc)

        # ── T2/T3: keyword-match first; AI concierge draft is fallback only ──
        matched_rule = None
        if text and text.strip():
            from app.services.ig_keyword_match import find_matching_rule
            trigger = "ig_live_comment_received" if payload.get("live") else "ig_comment_received"
            from app.services.ig_next_post import bind_next_post
            bind_next_post(db, tenant_id, media_id)
            from app.services.ig_automation_extras import caption_of
            matched_rule = find_matching_rule(db, tenant_id, trigger, text, media_id=media_id, ad_id=media_ad_id or None,
                                              caption=caption_of(db, tenant_id, media_id))

        if not matched_rule and not payload.get("backfill"):
            # No HAIP rule answers: another tool's private reply sends no echo webhook, so read the chat back from Meta.
            try:
                from app.workers.tasks.process_instagram_dm import sync_instagram_thread
                sync_instagram_thread.apply_async(args=[payload.get("ig_account_id", ""), sender_id], countdown=120)
            except Exception as exc:  # noqa: BLE001 -- best effort; the comment itself is stored
                logger.warning("sync_instagram_thread not queued: %s", exc)

        if matched_rule:
            from app.services.ig_quick_reply import dispatch_quick_reply
            dispatch_quick_reply(
                db, tenant_id, matched_rule,
                recipient_id=sender_id, guest_id=guest_id, conversation_id=conversation.id,
                comment_id=comment_id, media_id=media_id,
            )
        # Comments have their own reply mode (ig_comment_ai_mode_default, default off): the message carries source="comment".
        elif text and text.strip() and ai_mode_service.resolve_mode(integration.tenant, conversation, message) != "off":
            from app.services.ig_keyword_match import is_throwaway_comment
            if is_throwaway_comment(text, (integration.tenant.brand_config or {}).get("ig_comment_skip_words")):
                # "nice 😍" / "@friend": nothing to answer, so no intent call and no draft. It stays in the Inbox.
                message.automation_outcome = "throwaway_comment"
                db.commit()
            else:
                try:
                    from app.services.concierge_service import DEBOUNCE_SECONDS, mark_pending_draft
                    from app.workers.tasks.concierge_draft import concierge_draft
                    # Same burst debounce as DMs: several comments from one person in a few seconds = one draft.
                    mark_pending_draft(tenant_id, conversation.id, message.id)
                    concierge_draft.apply_async(
                        kwargs={
                            "message_id": message.id,
                            "conversation_id": conversation.id,
                            "tenant_id": tenant_id,
                        },
                        countdown=DEBOUNCE_SECONDS,
                    )
                except Exception as exc:
                    logger.error("Failed to queue Instagram comment concierge draft: %s", exc)

        return {
            "status": "ok",
            "message_id": message.id,
            "guest_id": guest_id,
            "conversation_id": conversation.id,
        }

    except Exception as exc:
        logger.error("process_instagram_comment failed: %s", exc)
        db.rollback()
        raise self.retry(exc=exc)
    finally:
        db.close()
