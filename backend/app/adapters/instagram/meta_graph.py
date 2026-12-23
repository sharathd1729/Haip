"""
Instagram Graph API adapter for sending DMs and managing conversations.

Uses the same Meta access token as WhatsApp (linked to the Instagram Business Account).
API version: v20.0
"""

from __future__ import annotations
import logging
from urllib.parse import urlparse
import httpx

logger = logging.getLogger(__name__)

GRAPH_BASE = "https://graph.instagram.com/v20.0"
# Instagram on the Meta Business (System User) connection: the same calls on Facebook's host, with the linked page's token.
FB_GRAPH_BASE = "https://graph.facebook.com/v20.0"


def base_for(access_token: str) -> str:
    """A Facebook token (EAA...) only works on graph.facebook.com, an Instagram Login token only on graph.instagram.com."""
    return FB_GRAPH_BASE if (access_token or "").startswith("EAA") else GRAPH_BASE


def subscribe_page(page_access_token: str, page_id: str) -> tuple[bool, str]:
    """Meta Business mode: switch on the linked Facebook page's subscription, without which Meta delivers no Instagram
    message webhooks for it. Returns (ok, error text); never raises."""
    try:
        resp = httpx.post(
            f"{FB_GRAPH_BASE}/{page_id}/subscribed_apps",
            data={"subscribed_fields": "messages,messaging_postbacks"},
            headers={"Authorization": f"Bearer {page_access_token}"},
            timeout=15,
        )
        body = resp.json() if resp.content else {}
    except Exception as exc:  # noqa: BLE001
        return False, type(exc).__name__
    if resp.status_code == 200 and body.get("success") is True:
        return True, ""
    return False, str((body.get("error") or {}).get("message") or body or resp.status_code)[:200]

# SSRF protection for inbound attachment media_url values (T0.2). Unlike
# Dograh's fixed hostnames, Meta's CDN serves media from many dynamically
# numbered subdomains (e.g. scontent-bom2-1.cdninstagram.com), so this is a
# domain-suffix allowlist rather than an exact-match set.
#
# NOTE: these are Meta's long-standing, documented CDN domains for
# Instagram/Messenger attachment delivery, but per the build plan this
# should be verified against a live webhook payload before being fully
# relied on for production media fetching -- flagged, not guessed blind.
_ALLOWED_MEDIA_HOST_SUFFIXES = (
    ".cdninstagram.com",
    "cdninstagram.com",
    ".fbcdn.net",
    "fbcdn.net",
    "lookaside.fbsbx.com",
)


# Webhook fields HAIP handles (webhooks_instagram.py): DMs, echoes (Meta's docs list `message_echoes` apart from
# `messages`; optional: Ratha's Meta app offers no such field and app replies never arrived, so
# services/instagram_app_replies reads waiting chats back instead, 13 Dec 2026), button taps, ad referrals, comments,
# Live comments, "seen" (automation DMs opened).
WEBHOOK_FIELDS = "messages,message_echoes,messaging_postbacks,messaging_referral,comments,live_comments,messaging_seen"
OPTIONAL_FIELDS = ("message_echoes", "live_comments", "messaging_seen")  # left out if Meta refuses them


def subscribe_webhooks(access_token: str) -> tuple[bool, str]:
    """Subscribe the connected account to HAIP's webhook fields (Instagram API with Instagram Login).

    Without this call Meta sends no DMs for the account even though the token works. Returns (ok, error text);
    never raises, so a failed subscribe never undoes a successful connect.
    """
    ok, err, _fields = subscribe_webhook_fields(access_token)
    return ok, err


def subscribe_webhook_fields(access_token: str) -> tuple[bool, str, str]:
    """subscribe_webhooks, also returning the fields Meta accepted ("" when none). A refused optional field is left out
    on its own first, so one refusal never costs the others (echoes above all); then all optional fields go."""
    fields = WEBHOOK_FIELDS.split(",")
    ok, err = _subscribe(access_token, ",".join(fields))
    if ok:
        return True, "", ",".join(fields)
    for optional in OPTIONAL_FIELDS:
        trial = [f for f in fields if f != optional]
        if _subscribe(access_token, ",".join(trial))[0]:
            return True, "", ",".join(trial)
    core = [f for f in fields if f not in OPTIONAL_FIELDS]
    ok, err = _subscribe(access_token, ",".join(core))
    return (True, "", ",".join(core)) if ok else (False, err, "")


def webhook_subscription_state(access_token: str) -> dict:
    """Subscribe the account and return what to keep in Integration.config. `webhook_fields` = the fields Meta accepted;
    anything other than WEBHOOK_FIELDS is subscribed again by the daily Instagram token job (refresh_instagram_token)."""
    from datetime import datetime, timezone

    ok, err, fields = subscribe_webhook_fields(access_token)
    return {"webhook_subscribed": ok, "webhook_subscribe_error": err or None,
            "webhook_subscribed_at": datetime.now(timezone.utc).isoformat() if ok else None,
            "webhook_fields": fields or None}


def _subscribe(access_token: str, fields: str) -> tuple[bool, str]:
    try:
        resp = httpx.post(
            f"{GRAPH_BASE}/me/subscribed_apps",
            data={"subscribed_fields": fields},
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=15,
        )
        body = resp.json() if resp.content else {}
    except Exception as exc:  # noqa: BLE001
        return False, str(exc)[:200]
    if resp.status_code == 200 and body.get("success") is True:
        return True, ""
    return False, str((body.get("error") or {}).get("message") or body or resp.status_code)[:200]


def validate_media_url(url: str) -> bool:
    """
    Return True only for HTTPS URLs whose host is on Meta's CDN allowlist.
    Prevents SSRF via an attacker-controlled attachment payload URL.
    """
    if not url:
        return False
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        return False
    host = parsed.netloc.split("@")[-1].split(":")[0].lower()
    return any(host == s.lstrip(".") or host.endswith(s) for s in _ALLOWED_MEDIA_HOST_SUFFIXES)


def _meta_error(resp: httpx.Response) -> str:
    """Meta's own reason ("(#10) ...", code, subcode) from an error body, without anything secret."""
    try:
        err = (resp.json() or {}).get("error") or {}
    except ValueError:
        return resp.text[:200]
    parts = [str(err.get("message") or "").strip()]
    if err.get("code") is not None:
        parts.append(f"code {err.get('code')}" + (f"/{err.get('error_subcode')}" if err.get("error_subcode") else ""))
    return " ".join(p for p in parts if p) or resp.text[:200]


# Meta's rate-limit codes (4 app, 17 user, 32 page, 613 call rate) and 368 ("temporarily blocked for policy reasons").
LIMIT_CODES = {4, 17, 32, 368, 613}
LIMIT_PHRASES = ("limit how often", "temporarily blocked", "rate limit", "spam", "abusive")


def limit_reason(exc_or_response) -> str | None:
    """Plain words when Instagram's error answer means "slow down" or "blocked", else None (outside the 24 h window,
    a bad parameter, a person who left: those are not limits)."""
    resp = getattr(exc_or_response, "response", exc_or_response)
    status = getattr(resp, "status_code", None)
    if status is None or status < 400:
        return None
    try:
        err = (resp.json() or {}).get("error") or {}
    except Exception:  # noqa: BLE001 -- not JSON: only the status can tell
        err = {}
    code = err.get("code")
    message = str(err.get("message") or "").strip()
    if status == 429 or code in LIMIT_CODES or any(p in message.lower() for p in LIMIT_PHRASES):
        said = f": {message[:160]}" if message else ""
        return f"Instagram limited this account (Meta code {code if code is not None else status}){said}"
    return None


def _raise_for_status(resp: httpx.Response, method: str, path: str) -> None:
    """Like raise_for_status (callers still catch httpx.HTTPStatusError and read .response), but the message is
    Meta's reason and the path, never the full URL."""
    try:
        resp.raise_for_status()
    except httpx.HTTPStatusError as exc:
        reason = _meta_error(exc.response)
        logger.error("Instagram %s %s → %s %s", method, path, exc.response.status_code, reason)
        raise httpx.HTTPStatusError(
            f"Instagram {exc.response.status_code}: {reason}", request=exc.request, response=exc.response
        ) from None


class InstagramSendPaused(Exception):
    """A message send refused before calling Meta: the workspace's Instagram automations are paused because Instagram
    limited the account (services/ig_send_guard.py)."""


class InstagramGraphAdapter:
    # services/ig_send_guard.adapter_for sets these: on_limit(reason) when Meta answers a POST with a rate-limit or
    # block error; paused() -> reason while the automatic pause lasts (a message send then raises InstagramSendPaused).
    on_limit = None
    paused = None

    def __init__(self, access_token: str, ig_account_id: str):
        self._token = access_token
        self._account_id = ig_account_id
        self._base = base_for(access_token)
        # Messages hang off the Instagram account with an Instagram Login token, off the page ("me") with a page token.
        self._inbox = "me" if self._base == FB_GRAPH_BASE else ig_account_id

    # The token goes in the Authorization header, never the URL: httpx puts the URL in every error message, and those
    # messages end up in logs and in automation_runs (shown on screen). A leaked ?access_token= was seen there.
    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self._token}"}

    def _post(self, path: str, payload: dict) -> dict:
        sends = "message" in payload or path.rstrip("/").endswith("/replies")  # a DM or a public comment reply
        if sends and self.paused is not None:
            reason = self.paused()
            if reason:
                raise InstagramSendPaused(f"Not sent: Instagram automations are paused. {reason}")
        url = f"{self._base}/{path.lstrip('/')}"
        resp = httpx.post(url, json=payload, headers=self._headers(), timeout=15)
        if resp.status_code >= 400 and self.on_limit is not None:
            reason = limit_reason(resp)
            if reason:
                try:
                    self.on_limit(reason)
                except Exception:  # noqa: BLE001 -- the send's own error below is what the caller needs
                    logger.exception("instagram_on_limit_failed")
        _raise_for_status(resp, "POST", path)
        return resp.json()

    def _get(self, path: str, params: dict | None = None) -> dict:
        url = f"{self._base}/{path.lstrip('/')}"
        resp = httpx.get(url, params=params or {}, headers=self._headers(), timeout=15)
        _raise_for_status(resp, "GET", path)
        return resp.json()

    # ── Sending ────────────────────────────────────────────────────────────────

    def send_text(self, recipient_id: str, text: str) -> dict:
        """Send a plain-text DM to a user by their Instagram-scoped user ID."""
        result = self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": recipient_id},
            "message": {"text": text},
            "messaging_type": "RESPONSE",
        })
        return result  # {"message_id": "mid.xxx", "recipient_id": "..."}

    def send_quick_replies(self, recipient_id: str, text: str, quick_replies: list[dict]) -> dict:
        """Send a message with quick reply buttons."""
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": recipient_id},
            "message": {
                "text": text,
                "quick_replies": quick_replies,  # [{"content_type":"text","title":"Yes","payload":"YES"}]
            },
            "messaging_type": "RESPONSE",
        })

    def send_private_reply(self, comment_id: str, text: str, quick_replies: list[dict] | None = None) -> dict:
        """DM someone in response to their comment on our post or ad
        ("private reply"). A plain send_text to a person who has only
        commented is rejected by Meta as "outside of allowed window" -- the
        comment itself is what opens this one reply. Meta allows one private
        reply per comment, within 7 days of it. quick_replies: a tap on one opens the normal 24h window."""
        message: dict = {"text": text}
        if quick_replies:
            message["quick_replies"] = quick_replies
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"comment_id": comment_id},
            "message": message,
        })

    def send_media(self, recipient_id: str, kind: str, url: str) -> dict:
        """A photo ("image": png/jpeg, 8 MB) or video ("video": 25 MB) by public URL; Instagram downloads it. The Instagram
        Login API documents a single image under "attachments" and a video under "attachment"; the page API uses
        "attachment" for both."""
        key = "attachments" if kind == "image" and self._base == GRAPH_BASE else "attachment"
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": recipient_id},
            "message": {key: {"type": kind, "payload": {"url": url}}},
        })

    def send_post(self, recipient_id: str, media_id: str) -> dict:
        """Share one of the account's own posts or reels in the DM (MEDIA_SHARE; Instagram refuses anyone else's post)."""
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": recipient_id},
            "message": {"attachment": {"type": "MEDIA_SHARE", "payload": {"id": media_id}}},
        })

    def list_comments(self, media_id: str, limit: int = 50, after: str | None = None) -> tuple[list[dict], str | None]:
        """One page of a post's comments, newest first: (items with id, text, timestamp, from{id, username}; next cursor).
        Paging with the `after` cursor against our own base, never Meta's `paging.next` URL (the token stays on our host)."""
        params = {"fields": "id,text,timestamp,username,from", "limit": max(1, min(int(limit), 50))}
        if after:
            params["after"] = after
        data = self._get(f"/{media_id}/comments", params=params)
        paging = data.get("paging") or {}
        cursor = (paging.get("cursors") or {}).get("after") if paging.get("next") else None
        return data.get("data", []), cursor

    def send_link_button(self, recipient_id: str, text: str, button_title: str, url: str) -> dict:
        """A message with one link button (generic template; its title holds at most 80 characters, so a longer text goes
        first as its own message). Raises like _post; callers fall back to plain text + link."""
        title = text if len(text) <= 80 else button_title
        if len(text) > 80:
            self.send_text(recipient_id, text)
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": recipient_id},
            "message": {"attachment": {"type": "template", "payload": {
                "template_type": "generic",
                "elements": [{"title": title, "buttons": [{"type": "web_url", "url": url, "title": button_title}]}],
            }}},
            "messaging_type": "RESPONSE",
        })

    def send_cards(self, recipient_id: str, elements: list[dict]) -> dict:
        """Swipeable cards (generic template, up to 10). Each element: title (<=80), subtitle (<=80), optional https
        image_url, buttons (<=3: web_url or postback). Raises like _post."""
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": recipient_id},
            "message": {"attachment": {"type": "template", "payload": {
                "template_type": "generic", "elements": elements[:10],
            }}},
            "messaging_type": "RESPONSE",
        })

    def set_chat_profile(self, ice_breakers: list[dict], menu: list[dict]) -> None:
        """Welcome questions (ice breakers, <=4) and the chat menu (persistent menu) on the Instagram account.
        An empty list removes that part. Raises like _post."""
        body: dict = {"platform": "instagram"}
        if ice_breakers:
            body["ice_breakers"] = [{"call_to_actions": ice_breakers, "locale": "default"}]
        if menu:
            body["persistent_menu"] = [{"locale": "default", "call_to_actions": menu}]
        if len(body) > 1:
            self._post(f"/{self._inbox}/messenger_profile", body)
        gone = [f for f, items in (("ice_breakers", ice_breakers), ("persistent_menu", menu)) if not items]
        if gone:
            url = f"{self._base}/{self._inbox}/messenger_profile"
            resp = httpx.request("DELETE", url, json={"fields": gone, "platform": "instagram"},
                                 headers=self._headers(), timeout=15)
            _raise_for_status(resp, "DELETE", f"/{self._inbox}/messenger_profile")

    def follows_us(self, user_id: str) -> bool | None:
        """True/False when Meta says whether this person follows the account (is_user_follow_business), None when it
        will not say (Meta needs the person to have messaged us first; any error)."""
        try:
            data = self._get(f"/{user_id}", params={"fields": "is_user_follow_business"})
        except Exception:  # noqa: BLE001
            return None
        value = data.get("is_user_follow_business")
        return value if isinstance(value, bool) else None

    def reply_to_comment(self, comment_id: str, message: str) -> dict:
        """Post a public reply to a comment (T2.3 — comment-sourced quick replies)."""
        return self._post(f"/{comment_id}/replies", {"message": message})

    def typing_on(self, sender_id: str) -> dict:
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": sender_id},
            "sender_action": "typing_on",
        })

    def mark_seen(self, sender_id: str) -> dict:
        """Mark the person's latest message as seen. ONLY for a chat a PERSON has answered (instagram_app_replies._keep_read):
        sent after an automatic reply it hid messages nobody had read (owner, 21 Dec 2026)."""
        return self._post(f"/{self._inbox}/messages", {
            "recipient": {"id": sender_id},
            "sender_action": "mark_seen",
        })

    # ── Profile fetch ──────────────────────────────────────────────────────────

    def get_user_profile(self, user_id: str) -> dict:
        """Fetch name + username + profile_pic for an Instagram user (requires
        instagram_manage_messages permission). Meta's Send API user-profile
        endpoint no longer reliably returns "name" for most business
        integrations (platform restriction, not something we control) --
        "username" (the @handle) is still returned and is what callers should
        fall back to when "name" is empty."""
        return self._get(f"/{user_id}", params={"fields": "name,username,profile_pic"})

    # ── Conversation listing ───────────────────────────────────────────────────

    def get_conversations(self, limit: int = 20) -> list[dict]:
        """List recent IG DM conversations for the account."""
        data = self._get(
            f"/{self._account_id}/conversations",
            params={"platform": "instagram", "limit": limit, "fields": "id,participants,updated_time"},
        )
        return data.get("data", [])

    def get_thread_with(self, user_id: str, limit: int = 20) -> list[dict]:
        """The latest messages (newest first) of the account's chat with one person, both directions."""
        data = self._get(
            f"/{self._inbox}/conversations",
            params={"platform": "instagram", "user_id": user_id,
                    "fields": f"messages.limit({limit}){{id,message,from,created_time}}"},
        )
        convs = data.get("data") or []
        return (convs[0].get("messages") or {}).get("data", []) if convs else []

    def get_messages_in_conversation(self, conversation_id: str, limit: int = 20) -> list[dict]:
        data = self._get(
            f"/{conversation_id}/messages",
            params={"fields": "id,message,from,created_time", "limit": limit},
        )
        return data.get("data", [])

    # ── Account insights ──────────────────────────────────────────────────────

    def get_account_insights(self, metrics: list[str], period: str = "day") -> list[dict]:
        """Organic account-level time-series insights (reach, follower_count,
        profile_views) -- requires instagram_manage_insights. Confirmed live:
        Meta silently omits a metric from the response instead of erroring
        the whole call when that metric isn't available for this
        account/period, so callers must not assume every requested metric
        comes back."""
        data = self._get(
            f"/{self._account_id}/insights",
            params={"metric": ",".join(metrics), "period": period},
        )
        return data.get("data", [])

    def get_account_engagement_totals(self, metrics: list[str]) -> dict[str, int]:
        """Confirmed live: engagement-style metrics (likes, comments, shares,
        saves, replies, accounts_engaged, total_interactions,
        profile_links_taps) return empty/omitted under the plain time-series
        call above -- they need metric_type=total_value instead. Returns
        {metric_name: value}, only for metrics Meta actually returned."""
        data = self._get(
            f"/{self._account_id}/insights",
            params={"metric": ",".join(metrics), "metric_type": "total_value", "period": "day"},
        )
        return {
            m["name"]: m.get("total_value", {}).get("value")
            for m in data.get("data", [])
            if m.get("total_value", {}).get("value") is not None
        }

    def get_follower_demographics(self, breakdown: str) -> list[dict]:
        """breakdown: one of city|country|age|gender. Confirmed live: needs
        Ratha's real follower count (5000+) comfortably clears whatever
        minimum-audience threshold Meta enforces before returning data --
        not independently confirmed what that minimum is, so a small/new
        account may get an empty result here, which is a real "not enough
        data yet" case, not a bug. Returns the raw
        [{"dimension_values": [...], "value": N}, ...] result list."""
        data = self._get(
            f"/{self._account_id}/insights",
            params={
                "metric": "follower_demographics", "metric_type": "total_value",
                "period": "lifetime", "breakdown": breakdown,
            },
        )
        try:
            return data["data"][0]["total_value"]["breakdowns"][0]["results"]
        except (KeyError, IndexError):
            return []

    def get_account_fields(self) -> dict:
        """followers_count, follows_count (following), media_count, name, biography, username, website -- plain
        object fields, not the /insights sub-endpoint (username/website feed the profile score, phase 3)."""
        return self._get(f"/{self._account_id}", params={
            "fields": "followers_count,follows_count,media_count,name,biography,username,website",
        })

    def get_recent_media(self, limit: int = 12) -> list[dict]:
        data = self._get(f"/{self._account_id}/media", params={
            "fields": "id,caption,media_type,media_product_type,media_url,permalink,thumbnail_url,timestamp,like_count,"
                      "comments_count",
            "limit": limit,
        })
        return data.get("data", [])

    def list_media_page(self, limit: int = 25, after: str | None = None) -> tuple[list[dict], str | None]:
        """One page of the account's own posts and reels, newest first: (items, next cursor or None).

        Only the fields the knowledge base needs (id, caption, media_type, permalink, timestamp). Paging uses the `after` cursor
        against GRAPH_BASE, never the `paging.next` URL Meta returns, so the token is only ever sent to graph.instagram.com."""
        params = {"fields": "id,caption,media_type,permalink,timestamp", "limit": max(1, min(int(limit), 50))}
        if after:
            params["after"] = after
        data = self._get(f"/{self._account_id}/media", params=params)
        paging = data.get("paging") or {}
        cursor = (paging.get("cursors") or {}).get("after") if paging.get("next") else None
        return data.get("data", []), cursor

    def get_media_insights(self, media_id: str, metrics: list[str]) -> dict[str, int]:
        """Per-post insights (reach, saved, shares, total_interactions).
        Confirmed live against a real recent post: reach=5115. NOT confirmed:
        whether a metric unsupported for a given media_type (e.g. a
        video-only metric requested against a photo) gets silently omitted
        (like account insights do) or raises for the whole call -- callers
        should catch httpx.HTTPStatusError per-post rather than assume
        either behavior, since this is called once per post in a loop and
        one bad metric/media_type combination must not abort the rest."""
        data = self._get(f"/{media_id}/insights", params={"metric": ",".join(metrics)})
        return {
            m["name"]: m["values"][0]["value"]
            for m in data.get("data", [])
            if m.get("values")
        }
