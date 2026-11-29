import html
import uuid
import os
import httpx
import structlog
from datetime import datetime, timezone, timedelta
from urllib.parse import urlencode
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks, Request
from fastapi.responses import RedirectResponse, HTMLResponse
from sqlalchemy.orm import Session
from typing import List
from app.core.database import get_db
from app.core.config import settings
from app.core.encryption import encrypt_credentials, decrypt_credentials, get_credential
from app.core.security import create_access_token, decode_token
from app.api.v1.deps import get_current_user, require_roles
from app.models.user import User, UserRole
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.workers.tasks.meta_quality_poll import MetaQualitySnapshot   # module level so create_all sees the inline table
from app.core.audit import append_audit
from app.adapters.instagram.meta_graph import base_for as _ig_base
from app.services import integration_health, webhook_verify_service
from app.schemas.integration import IntegrationOut, IntegrationConnectRequest, IntegrationHealthResponse

router = APIRouter(prefix="/integrations", tags=["integrations"])
log = structlog.get_logger()

# ─── Catalog ─────────────────────────────────────────────────────────────────

CATALOG = [
    {
        "provider": "whatsapp_meta",
        "name": "WhatsApp Business",
        "description": "Connect your WhatsApp Cloud API account. Paste your Phone Number ID, WABA ID, and permanent access token from your Meta Business dashboard.",
        "category": "messaging",
        "auth_type": "manual",
        "logo": "whatsapp",
        "popular": True,
        "notes": "Get your credentials from Meta Business Suite → WhatsApp Manager → API Setup. Use a System User token (never expires) instead of a temporary token.",
    },
    {
        "provider": "instagram",
        "name": "Instagram DMs",
        "description": "Connect your Instagram Business Account using your Graph API access token to manage DMs and route leads into the pipeline.",
        "category": "messaging",
        "auth_type": "manual",
        "logo": "instagram",
        "popular": True,
        "notes": "Get your credentials from Meta Business Suite → Instagram → Settings → API Access. Requires instagram_manage_messages and pages_manage_metadata permissions.",
    },
    {
        "provider": "retalwise",
        "name": "RentalWise",
        "description": "Connect RentalWise channel manager / PMS to sync property availability, reservations, and guest folios directly into HAIP. Enables two-way rate updates and automated booking confirmations.",
        "category": "pms",
        "auth_type": "basic_auth",
        "logo": "hotel",
        "popular": True,
        "notes": "Your username, password, and API base URL are provided by your RentalWise Engagement Manager during onboarding. Contact support@rentalwise.com if you haven't received them.",
    },
    {
        "provider": "hostaway",
        "name": "Hostaway",
        "description": "Sync listings, reservations, and guest data from Hostaway. Auto-create inquiries on new bookings and push AI summaries back as reservation notes.",
        "category": "pms",
        "auth_type": "oauth2",
        "logo": "hotel",
        "popular": True,
        "notes": "You need your Hostaway Account ID and API Secret from Settings → API Access in Hostaway.",
    },
    {
        "provider": "staah",
        "name": "STAAH",
        "description": "Channel manager integration — pull availability, rates, and booking data for real-time sync with HAIP's CRM pipeline.",
        "category": "pms",
        "auth_type": "api_key",
        "logo": "hotel",
        "popular": False,
    },
    {
        "provider": "cloudbeds",
        "name": "Cloudbeds",
        "description": "Full PMS integration with Cloudbeds. Sync guests, reservations, and revenue data for unified reporting and AI concierge context.",
        "category": "pms",
        "auth_type": "api_key",
        "logo": "hotel",
        "popular": False,
        "notes": "Generate an API key from Cloudbeds → Settings → API Keys.",
    },
    {
        "provider": "haip_ivr",
        "name": "HAIP IVR",
        "description": "Route inbound calls across your team — round robin, parallel ring, or fixed order — with a greeting before the call connects.",
        "category": "telephony",
        "auth_type": "ivr_settings",
        "logo": "phone",
        "popular": True,
    },
    {
        "provider": "callerdesk",
        "name": "CallerDesk",
        "description": "Receive inbound call webhooks, trigger outbound calls, and pull recordings for AI analysis.",
        "category": "telephony",
        "auth_type": "api_key",
        "logo": "phone",
        "popular": True,
        "notes": "Whitelist your HAIP server IP in the CallerDesk portal before connecting.",
    },
    {
        "provider": "acefone",
        "name": "Acefone",
        "description": "Cloud telephony integration — inbound/outbound call routing, IVR, and recording retrieval.",
        "category": "telephony",
        "auth_type": "api_key",
        "logo": "phone",
        "popular": False,
    },
    {
        "provider": "mcube",
        "name": "Mcube",
        "description": "Receive inbound call webhooks and pull recordings for AI analysis.",
        "category": "telephony",
        "auth_type": "api_key",
        "logo": "phone",
        "popular": False,
        "notes": (
            "Mcube has no webhook-signing scheme — the webhook_secret you set here "
            "becomes part of the callback URL you paste into Mcube's dashboard "
            "(not a separate \"Secret\" field there)."
        ),
    },
    {
        "provider": "vobiz",
        "name": "Vobiz",
        "description": "SIP voice trunk — record every inbound call and bridge it to your agent's mobile.",
        "category": "telephony",
        "auth_type": "api_key",
        "logo": "phone",
        "popular": False,
        "notes": (
            "Vobiz has no webhook-signing scheme — the webhook_secret you set here "
            "becomes part of the Answer URL you paste into the Vobiz Console's XML "
            "Application (not a separate \"Secret\" field there)."
        ),
    },
    {
        "provider": "google_data_manager",
        "name": "Google Ads (bookings)",
        "description": "Send every booking to Google Ads with its value (Data Manager API), so Google learns which ads bring real stays.",
        "category": "marketing",
        "auth_type": "oauth2",
        "logo": "chart",
        "popular": False,
        "notes": "Sign in with Google. HAIP keeps only encrypted access tokens, never a password. Set the conversion ids in Website > Tracking.",
    },
]


# ─── Helpers ─────────────────────────────────────────────────────────────────

def _upsert_integration(db: Session, tenant_id: str, kind: str) -> Integration:
    row = db.query(Integration).filter_by(tenant_id=tenant_id, kind=kind).first()
    if not row:
        row = Integration(id=str(uuid.uuid4()), tenant_id=tenant_id, kind=kind)
        db.add(row)
    return row


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ─── Catalog ─────────────────────────────────────────────────────────────────

@router.get("/catalog")
def get_catalog():
    return CATALOG


# ─── List connected integrations ─────────────────────────────────────────────

@router.get("", response_model=List[IntegrationOut])
def list_integrations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = db.query(Integration).filter_by(tenant_id=current_user.tenant_id).all()
    catalog_map = {c["provider"]: c for c in CATALOG}
    result = []
    for row in rows:
        cat = catalog_map.get(row.kind, {})
        # Build safe metadata (never expose credentials)
        creds = decrypt_credentials(row.credentials_kms_blob) if row.credentials_kms_blob else {}
        safe_meta = {**( row.config or {})}
        if creds.get("api_key"):
            k = creds["api_key"]
            safe_meta["api_key_preview"] = k[:6] + "…" + k[-4:] if len(k) > 10 else "****"
        if creds.get("phone_number_id"):
            safe_meta["phone_number_id"] = creds["phone_number_id"]
        if creds.get("waba_id"):
            safe_meta["waba_id"] = creds["waba_id"]

        result.append(IntegrationOut(
            id=row.id,
            tenant_id=row.tenant_id,
            kind=row.kind,
            status=row.status or "disconnected",
            config={
                **safe_meta,
                # Embed catalog metadata so the frontend can display it
                "provider_name": cat.get("name"),
                "provider_description": cat.get("description"),
                "provider_category": cat.get("category"),
                "provider_auth_type": cat.get("auth_type"),
                "provider_logo": cat.get("logo"),
                "last_error": (row.config or {}).get("last_error") or integration_health.pull_failure(row.config)[1],
                "health": integration_health.classify(row.kind, row.status or "", row.last_health_at, config=row.config),
            },
            installed_at=row.installed_at,
            last_health_at=row.last_health_at,
        ))
    return result


# ─── WhatsApp Cloud API — manual credentials ──────────────────────────────────

@router.post("/whatsapp_meta/connect-key")
def connect_whatsapp_manual(
    body: dict,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    """
    Client provides their own WhatsApp Cloud API credentials:
      phone_number_id   — from Meta Business → WhatsApp Manager → API Setup
      waba_id           — WhatsApp Business Account ID
      access_token      — Permanent System User token (never expires)
      app_secret        — optional, used to verify incoming webhook signatures
    """
    phone_number_id = (body.get("phone_number_id") or "").strip()
    waba_id = (body.get("waba_id") or "").strip()
    access_token = (body.get("access_token") or "").strip()
    app_secret = (body.get("app_secret") or "").strip()

    if not phone_number_id:
        raise HTTPException(status_code=400, detail="phone_number_id is required")
    if not access_token:
        raise HTTPException(status_code=400, detail="access_token is required")
    if not waba_id:
        # The UI already requires this client-side (canSubmit), but nothing
        # enforced it server-side -- template submission needs waba_id and
        # fails opaquely later if a connect happened without one (e.g. via
        # direct API, or an integration saved before this field existed).
        raise HTTPException(status_code=400, detail="waba_id is required")

    # Soft validation — try to verify token with Meta, but don't block save on failure.
    # Users can use "Test Connection" after saving to confirm credentials are working.
    display_phone = ""
    verified_name = ""
    validation_warning = None
    try:
        resp = httpx.get(
            f"https://graph.facebook.com/v20.0/{phone_number_id}",
            params={"access_token": access_token, "fields": "display_phone_number,verified_name"},
            timeout=10,
        )
        data = resp.json()
        if "error" in data:
            err_meta = data["error"]
            code = err_meta.get("code", 0)
            msg = err_meta.get("message", "Token rejected by Meta")
            if code in (190, 102):
                validation_warning = "Token could not be verified with Meta — it may be expired. Use 'Test Connection' to confirm after saving."
            elif code == 200:
                validation_warning = "Token may be missing permissions (whatsapp_business_messaging / whatsapp_business_management). Credentials saved — use 'Test Connection' to verify."
            elif code == 100:
                validation_warning = "Phone Number ID may be incorrect. Credentials saved — use 'Test Connection' to confirm."
            else:
                validation_warning = f"Meta returned: {msg}. Credentials saved — use 'Test Connection' to verify."
        else:
            display_phone = data.get("display_phone_number", "")
            verified_name = data.get("verified_name", "")
    except Exception:
        validation_warning = "Could not reach Meta API to validate — credentials saved. Use 'Test Connection' once network is available."

    row = _upsert_integration(db, current_user.tenant_id, "whatsapp_meta")
    if not app_secret and row.credentials_kms_blob:
        # Reconnecting (say, to paste a new token) with the App Secret box left
        # blank used to overwrite the saved secret with an empty one. Sending
        # kept working, but Meta's webhook is refused without the secret, so
        # replies and delivery updates silently stopped.
        try:
            app_secret = decrypt_credentials(row.credentials_kms_blob).get("app_secret", "") or ""
        except Exception:
            app_secret = ""
    row.credentials_kms_blob = encrypt_credentials({
        "access_token": access_token,
        "app_secret": app_secret,
        "phone_number_id": phone_number_id,
        "waba_id": waba_id,
    })
    row.config = {
        "phone_number_id": phone_number_id,
        "waba_id": waba_id,
        "display_phone": display_phone,
        "verified_name": verified_name,
    }
    row.status = "active"
    row.installed_at = _now()
    db.commit()
    if not app_secret:
        validation_warning = (
            "No App Secret is saved, so WhatsApp will send messages but Meta's replies and delivery updates will be "
            "refused. Add the App Secret (Meta App Dashboard → Settings → Basic) and save again."
        )
    return {
        "status": "connected",
        "phone_number_id": phone_number_id,
        "waba_id": waba_id,
        "display_phone": display_phone,
        "verified_name": verified_name,
        "warning": validation_warning,
    }


def _webhook_info(db: Session, user: User, channel: str, path: str, steps: list[str], request: Request) -> dict:
    """URL + steps for the Meta app. The verify token itself is never in this response: it is hidden by
    default and only an owner can reveal it (POST .../verify-token/reveal)."""
    base = (settings.API_BASE_URL or str(request.base_url).rstrip("/")).rstrip("/")
    # Force HTTPS for publicly displayed URLs
    base = base.replace("http://", "https://", 1) if base.startswith("http://") else base
    token = webhook_verify_service.current_token(db, user.tenant_id, channel)
    return {
        "webhook_url": f"{base}/api/v1/webhooks/{path}",
        "verify_token_set": bool(token),
        "verify_token_hint": webhook_verify_service.hint(token),
        "legacy_token_active": bool(settings.ALLOW_LEGACY_WEBHOOK_VERIFY_TOKEN and settings.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN),
        "can_reveal": user.role == UserRole.OWNER,
        "instructions": steps,
    }


@router.get("/whatsapp_meta/webhook-info")
def get_whatsapp_webhook_info(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return the webhook URL to paste into the client's Meta App (the verify token is revealed separately)."""
    return _webhook_info(db, current_user, "whatsapp_meta", "whatsapp", [
        "Go to Meta Business Suite → Your App → WhatsApp → Configuration → Webhooks",
        "Click 'Edit' and paste the Webhook URL above",
        "Paste the Verify Token (an owner can show it above)",
        "Subscribe to: messages, message_deliveries, message_reads",
        "Click Verify and Save",
    ], request)


_VERIFY_CHANNELS = {"whatsapp_meta", "instagram"}


def _owner_token_action(db: Session, user: User, channel: str, rotate: bool) -> dict:
    if channel not in _VERIFY_CHANNELS:
        raise HTTPException(status_code=404, detail="Unknown channel")
    tenant = db.query(Tenant).filter_by(id=user.tenant_id).first()
    token = webhook_verify_service.issue_token(db, tenant, channel, rotate=rotate)
    if token is None:
        raise HTTPException(status_code=404, detail="Connect this channel first, then set up its webhook.")
    append_audit(db, tenant_id=user.tenant_id, actor_user_id=user.id,
                 action="integration.verify_token_rotated" if rotate else "integration.verify_token_revealed",
                 target_type="integration", target_id=channel, payload={"channel": channel})
    db.commit()
    return {"verify_token": token, "verify_token_hint": webhook_verify_service.hint(token), "rotated": rotate}


@router.post("/{channel}/verify-token/reveal")
def reveal_verify_token(channel: str, current_user: User = Depends(require_roles(UserRole.OWNER)), db: Session = Depends(get_db)):
    """Show this channel's verify token (created on first use). Owner only, and logged."""
    return _owner_token_action(db, current_user, channel, rotate=False)


@router.post("/{channel}/verify-token/rotate")
def rotate_verify_token(channel: str, current_user: User = Depends(require_roles(UserRole.OWNER)), db: Session = Depends(get_db)):
    """Replace this channel's verify token. The old one stops working at once; paste the new one into the
    Meta app the next time the callback is saved (Meta only asks for it then, so live messages are unaffected)."""
    return _owner_token_action(db, current_user, channel, rotate=True)


_IG_SUBSCRIBE_HELP = ("Connected, but Instagram did not confirm the message webhook, so DMs may not arrive. In Meta for "
                      "Developers open the app, Instagram > API setup with Instagram login, and switch on Webhook "
                      "subscription for this account.")


def _instagram_subscribe_result(access_token: str) -> dict:
    """Subscribe the account to DM/comment webhooks; the outcome is kept in Integration.config."""
    from app.adapters.instagram.meta_graph import subscribe_webhooks
    ok, err = subscribe_webhooks(access_token)
    if not ok:
        log.warning("instagram_webhook_subscribe_failed", error=err)
    return {"webhook_subscribed": ok, "webhook_subscribe_error": err or None,
            "webhook_subscribed_at": datetime.now(timezone.utc).isoformat() if ok else None}


# ─── Instagram Graph API — manual credentials ─────────────────────────────────

@router.post("/instagram/connect-key")
def connect_instagram_manual(
    body: dict,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    """
    Client provides their own Instagram Graph API credentials:
      instagram_business_account_id  — IG Business Account ID
      access_token                   — Page access token with instagram_manage_messages
      app_secret                     — optional, for webhook signature verification
    """
    ig_account_id = (body.get("instagram_business_account_id") or "").strip()
    access_token = (body.get("access_token") or "").strip()
    app_secret = (body.get("app_secret") or "").strip()

    if not app_secret:
        raise HTTPException(status_code=400, detail="app_secret is required")

    # access_token is optional here — this endpoint is primarily used to bootstrap
    # app_secret before the "Connect via Instagram Login" OAuth flow, which fully
    # replaces credentials_kms_blob with a correctly-audienced Instagram token.
    # A manually pasted token (typically a Facebook Page token) is NOT compatible
    # with graph.instagram.com and should only be used as a temporary placeholder.
    ig_username = ""
    if access_token:
        # Every Instagram call HAIP makes goes to graph.instagram.com, which only accepts an Instagram Login token.
        # A Facebook token (EAA...) used to be accepted here and marked active while no DM could ever arrive (Jade,
        # 7 Nov), so refuse it and check the token against Instagram itself.
        if access_token.startswith("EAA"):
            raise HTTPException(status_code=400, detail=(
                "This is a Facebook token, and Instagram needs an Instagram Login token. Leave Access token empty, "
                "save the App Secret, then click \"Connect via Instagram Login\"."))
        from app.adapters.instagram.meta_graph import GRAPH_BASE
        try:
            data = httpx.get(f"{GRAPH_BASE}/me", params={"fields": "user_id,username"},
                             headers={"Authorization": f"Bearer {access_token}"}, timeout=10).json()
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=502, detail=f"Could not reach Instagram to check the token: {exc}")
        if "error" in data or not data.get("user_id"):
            msg = (data.get("error") or {}).get("message", "Token rejected by Instagram")
            raise HTTPException(status_code=400, detail=f"Invalid credentials: {msg}")
        ig_account_id = ig_account_id or str(data["user_id"])
        ig_username = data.get("username", "")

    row = _upsert_integration(db, current_user.tenant_id, "instagram")
    if (row.config or {}).get("auth_mode") == "meta_business" and not access_token:
        # Instagram runs on the Meta Business token here: this form only replaces the App Secret, the connection stays.
        kept = decrypt_credentials(row.credentials_kms_blob) if row.credentials_kms_blob else {}
        row.credentials_kms_blob = encrypt_credentials({**kept, "app_secret": app_secret})
        db.commit()
        return {"status": "connected", "instagram_business_account_id": row.config.get("instagram_business_account_id"),
                "username": row.config.get("username", "")}
    row.credentials_kms_blob = encrypt_credentials({
        "access_token": access_token,
        "app_secret": app_secret,
        "instagram_business_account_id": ig_account_id,
    })
    row.config = {
        "instagram_business_account_id": ig_account_id,
        "username": ig_username,
    }
    row.status = "active" if access_token else "pending"
    row.installed_at = _now()
    if access_token:
        row.config = {**row.config, **_instagram_subscribe_result(access_token)}
    db.commit()
    result = {
        "status": "connected" if access_token else "pending",
        "instagram_business_account_id": ig_account_id,
        "username": ig_username,
    }
    if access_token and not row.config.get("webhook_subscribed"):
        result["warning"] = _IG_SUBSCRIBE_HELP
    if not access_token:
        result["warning"] = "App Secret saved. Now click \"Connect via Instagram Login\" to finish connecting."
    return result


@router.get("/instagram/oauth-start")
def start_instagram_oauth(token: str, db: Session = Depends(get_db)):
    """
    Redirects to Meta's Instagram Business Login consent screen.
    Meta redirects back to /instagram/oauth-callback with a `code`,
    which is exchanged server-side for a properly-scoped access token —
    no manual curl/copy-paste required.

    Accepts the HAIP JWT as a `?token=` query param (not an Authorization
    header) since this is opened as a plain browser link, not an API call.
    """
    decoded = decode_token(token)
    if not decoded or decoded.get("type") != "access":
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    current_user = db.query(User).filter_by(id=decoded["sub"], is_deleted=False, is_active=True).first()
    if not current_user:
        raise HTTPException(status_code=401, detail="User not found")
    if current_user.role.value not in (UserRole.OWNER.value, UserRole.MANAGER.value):
        raise HTTPException(status_code=403, detail="Insufficient permissions")

    if not settings.INSTAGRAM_APP_ID:
        raise HTTPException(status_code=500, detail="INSTAGRAM_APP_ID not configured")

    state = create_access_token(
        {"tenant_id": current_user.tenant_id, "purpose": "ig_oauth"},
        expires_delta=timedelta(minutes=10),
    )
    base = (settings.API_BASE_URL or "").rstrip("/")
    redirect_uri = f"{base}/api/v1/integrations/instagram/oauth-callback"
    scope = ",".join([
        "instagram_business_basic",
        "instagram_business_manage_messages",
        "instagram_business_manage_comments",
        "instagram_business_content_publish",
        "instagram_business_manage_insights",
    ])
    # Every parameter percent-encoded via urlencode rather than f-string
    # interpolation. Meta compares the redirect_uri from the dialog against
    # the one sent at token exchange byte-for-byte, and rejects any
    # difference with "Error validating verification code. Please make sure
    # your redirect_uri is identical to the one you used in the OAuth dialog
    # request" -- the exchange sends it form-encoded, so the dialog has to
    # carry the same encoding. `state` is a JWT and `scope` is a
    # comma-separated list; both contain characters that must not travel raw
    # in a query string either.
    auth_url = "https://www.instagram.com/oauth/authorize?" + urlencode({
        "force_reauth": "true",
        "client_id": settings.INSTAGRAM_APP_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": scope,
        "state": state,
    }, safe=",")  # commas in `scope` stay raw: Instagram rejects "%2C" as one invalid scope (Jade, 14 Nov)
    return RedirectResponse(auth_url)


@router.get("/instagram/oauth-callback")
def instagram_oauth_callback(
    code: str = "",
    state: str = "",
    error: str = "",
    db: Session = Depends(get_db),
):
    """Public callback — Meta redirects here after the user authorizes."""
    if error:
        return HTMLResponse(f"<h3>Instagram authorization failed: {html.escape(error)}</h3>", status_code=400)

    decoded = decode_token(state)
    if not decoded or decoded.get("purpose") != "ig_oauth":
        return HTMLResponse("<h3>Invalid or expired authorization state. Please retry.</h3>", status_code=400)
    tenant_id = decoded["tenant_id"]

    row = db.query(Integration).filter_by(tenant_id=tenant_id, kind="instagram").first()
    if row and (row.config or {}).get("auth_mode") == "meta_business":
        from app.services import meta_business_service
        if meta_business_service.instagram_chats_exist(db, tenant_id):
            return HTMLResponse(
                "<h3>Instagram here runs on the Meta Business token and already has chats.</h3>"
                "<p>Meta's two connection types do not share ids, so switching could split each guest in two. "
                "Ask HAIP to migrate the chats first.</p>", status_code=409)
    existing_creds = decrypt_credentials(row.credentials_kms_blob) if row and row.credentials_kms_blob else {}
    app_secret = existing_creds.get("app_secret", "")
    if not app_secret:
        return HTMLResponse(
            "<h3>No Instagram App Secret saved yet for this workspace. "
            "Save one via the manual connect form first, then retry.</h3>",
            status_code=400,
        )

    base = (settings.API_BASE_URL or "").rstrip("/")
    redirect_uri = f"{base}/api/v1/integrations/instagram/oauth-callback"

    try:
        short_resp = httpx.post(
            "https://api.instagram.com/oauth/access_token",
            data={
                "client_id": settings.INSTAGRAM_APP_ID,
                "client_secret": app_secret,
                "grant_type": "authorization_code",
                "redirect_uri": redirect_uri,
                "code": code,
            },
            timeout=15,
        )
        short_data = short_resp.json()
        if "access_token" not in short_data:
            return HTMLResponse(
                f"<h3>Token exchange failed: {html.escape(str(short_data))}</h3>"
                f"<p>redirect_uri sent: {html.escape(redirect_uri)}</p>"
                f"<p>client_id sent: {html.escape(str(settings.INSTAGRAM_APP_ID))}</p>"
                f"<p>code length: {len(code)}</p>",
                status_code=400,
            )

        long_resp = httpx.get(
            "https://graph.instagram.com/access_token",
            params={
                "grant_type": "ig_exchange_token",
                "client_secret": app_secret,
                "access_token": short_data["access_token"],
            },
            timeout=15,
        )
        long_data = long_resp.json()
        access_token = long_data.get("access_token", short_data["access_token"])
        # Meta returns the lifetime (~60 days) here and we used to drop it,
        # so nothing in the system knew when Instagram was going to stop
        # working -- Ratha's token died silently on 10-Sep-2026 and five
        # days of bot replies were rejected before anyone noticed. Recorded
        # so refresh_instagram_token can keep it alive and so the expiry is
        # visible rather than implicit.
        token_expires_in = int(long_data.get("expires_in") or 0)

        me_resp = httpx.get(
            "https://graph.instagram.com/me",
            params={"fields": "user_id,username", "access_token": access_token},
            timeout=15,
        )
        me_data = me_resp.json()
        ig_account_id = str(me_data.get("user_id", ""))
        username = me_data.get("username", "")
    except Exception as exc:
        return HTMLResponse(f"<h3>Instagram OAuth exchange error: {html.escape(str(exc))}</h3>", status_code=500)

    # _now() already returns an ISO string, so it must not be treated as a
    # datetime. Calling .isoformat() on it (AttributeError) or adding a
    # timedelta to it (TypeError) both raise here, outside the try above,
    # which surfaces to the browser as a bare "Internal Server Error" right
    # after a successful token exchange -- exactly the failure this flow hit
    # in production once expiry tracking was added.
    now_dt = datetime.now(timezone.utc)
    raw_perms = short_data.get("permissions")
    granted = [p.strip() for p in (raw_perms.split(",") if isinstance(raw_perms, str) else raw_perms or []) if str(p).strip()]
    try:
        row = _upsert_integration(db, tenant_id, "instagram")
        row.credentials_kms_blob = encrypt_credentials({
            "access_token": access_token,
            "app_secret": app_secret,
            "instagram_business_account_id": ig_account_id,
        })
        row.config = {
            "instagram_business_account_id": ig_account_id,
            "username": username,
            "token_refreshed_at": now_dt.isoformat(),
            # What Instagram actually granted (the person can untick scopes); Marketing Studio checks posting with it.
            **({"permissions": granted} if granted else {}),
            **(
                {"token_expires_at": (now_dt + timedelta(seconds=token_expires_in)).isoformat()}
                if token_expires_in else {}
            ),
        }
        row.config = {**row.config, **_instagram_subscribe_result(access_token)}
        row.status = "active"
        row.installed_at = _now()
        db.commit()
    except Exception as exc:
        # The token itself was minted successfully by this point, so a blank
        # 500 here is the worst possible outcome: it looks identical to an
        # auth failure while actually being a persistence bug.
        db.rollback()
        log.error("instagram_oauth_persist_failed", error=str(exc), exc_info=True)
        return HTMLResponse(
            f"<h3>Instagram authorized, but saving the connection failed: {html.escape(str(exc))}</h3>"
            "<p>The authorization itself succeeded — retry the connect, and if this "
            "repeats, the error above is the cause.</p>",
            status_code=500,
        )

    subscribed_note = "" if row.config.get("webhook_subscribed") else f"<p><b>{html.escape(_IG_SUBSCRIBE_HELP)}</b></p>"
    return HTMLResponse(
        f"<h3>Instagram connected: @{html.escape(username or ig_account_id)}</h3>"
        f"{subscribed_note}<p>You can close this tab and return to HAIP.</p>"
    )


@router.get("/instagram/webhook-info")
def get_instagram_webhook_info(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _webhook_info(db, current_user, "instagram", "instagram", [
        "Go to Meta Business Suite → Your App → Webhooks → instagram",
        "Paste the Webhook URL above",
        "Paste the Verify Token (an owner can show it above)",
        "Subscribe to: messages, messaging_referral (so HAIP can tell which ad a chat came from)",
        "Click Verify and Save",
    ], request)


_IVR_WEBHOOK_KINDS = {"callerdesk", "acefone", "mcube", "vobiz"}


@router.get("/{kind}/webhook-info", include_in_schema=False)
def get_ivr_webhook_info(
    kind: str,
    request: Request,
    # Owner / manager only, like every other integration setting: for Mcube and Vobiz the URL carries the webhook
    # secret (those providers sign nothing), so whoever reads it can forge call webhooks.
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    """
    Webhook URL to paste into an IVR provider's dashboard, including the
    tenant slug (all IVR webhooks route by /webhooks/{provider}/{tenant_slug})
    and, for Mcube specifically, the webhook_secret embedded directly in the
    URL path (Mcube has no signing scheme of its own -- see webhooks_mcube.py).
    Declared with a generic {kind} path param but only serves the IVR kinds;
    must stay AFTER the whatsapp_meta/instagram routes above (both literal
    paths) so those match first -- Starlette resolves routes in registration
    order, not by specificity.
    """
    if kind not in _IVR_WEBHOOK_KINDS:
        raise HTTPException(status_code=404, detail="Not found")

    base = (settings.API_BASE_URL or str(request.base_url).rstrip("/")).rstrip("/")
    base = base.replace("http://", "https://", 1) if base.startswith("http://") else base
    tenant = current_user.tenant
    slug = tenant.slug if tenant else current_user.tenant_id

    if kind == "mcube":
        integration = db.query(Integration).filter_by(
            tenant_id=current_user.tenant_id, kind="mcube"
        ).first()
        secret = get_credential(integration.credentials_kms_blob, "webhook_secret") if integration and integration.credentials_kms_blob else None
        if not secret:
            return {
                "webhook_url": None,
                "instructions": ["Connect Mcube with a webhook_secret first — the webhook URL is generated from it."],
            }
        return {
            "webhook_url": f"{base}/api/v1/webhooks/mcube/{slug}/{secret}",
            "instructions": [
                "Log into your Mcube account and find the callback/webhook setting for your DID number.",
                "Paste the Webhook URL above exactly — the trailing segment is your secret, not a placeholder.",
                "Mcube has no separate 'Secret' field to fill in — this URL is the entire auth mechanism.",
            ],
        }

    if kind == "vobiz":
        integration = db.query(Integration).filter_by(
            tenant_id=current_user.tenant_id, kind="vobiz"
        ).first()
        secret = get_credential(integration.credentials_kms_blob, "webhook_secret") if integration and integration.credentials_kms_blob else None
        if not secret:
            return {
                "webhook_url": None,
                "instructions": ["Connect Vobiz with a webhook_secret first — the webhook URL is generated from it."],
            }
        return {
            "webhook_url": f"{base}/api/v1/webhooks/vobiz/{slug}/{secret}/answer",
            "instructions": [
                "In the Vobiz Console, create (or edit) an XML Application.",
                "Paste the Webhook URL above into the Application's Answer URL field.",
                "Attach your Vobiz phone number to that Application (or set it as the Default Number App).",
                "The recording callback URL is generated automatically at call time — nothing else to configure.",
                "Vobiz has no separate 'Secret' field to fill in — this URL is the entire auth mechanism.",
            ],
        }

    return {
        "webhook_url": f"{base}/api/v1/webhooks/{kind}/{slug}",
        "instructions": [
            f"Paste the Webhook URL above into your {kind.title()} dashboard's webhook/callback settings.",
            "Make sure the webhook_secret you set when connecting here matches what you configure in "
            f"{kind.title()}'s own signing-secret field.",
        ],
    }


@router.patch("/vobiz/did-number")
def update_vobiz_did_number(
    body: dict,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    """
    Adds/updates just the DID number on an already-connected Vobiz
    integration, without touching auth_id/auth_token/forward_number/
    webhook_secret. Needed because the main connect form only appears
    pre-connection (see IntegrationCard's isConnected branching) --
    tenants connected before the DID field existed have no other way to
    add it short of disconnecting (which would rotate webhook_secret and
    break the live inbound Answer URL already pasted into their Vobiz
    Console).
    """
    did_number = (body.get("did_number") or "").strip()
    if not did_number:
        raise HTTPException(status_code=400, detail="did_number is required")

    integration = db.query(Integration).filter_by(
        tenant_id=current_user.tenant_id, kind="vobiz"
    ).first()
    if not integration or not integration.credentials_kms_blob:
        raise HTTPException(status_code=404, detail="Vobiz integration not connected yet")

    creds = decrypt_credentials(integration.credentials_kms_blob)
    creds["did_number"] = did_number
    integration.credentials_kms_blob = encrypt_credentials(creds)
    db.commit()
    return {"status": "updated"}


# ─── Retalwise ───────────────────────────────────────────────────────────────

@router.get("/retalwise/credentials")
def get_retalwise_credentials(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Server-to-server credential retrieval used by the Next.js proxy layer
    (src/app/api/rentalwise/_helpers.ts).

    Returns the decrypted RentalWise credentials so the Next.js API routes
    can make authenticated calls to the RentalWise API on behalf of the tenant.

    ⚠ Never call this endpoint from client-side (browser) code — it is only
    intended for server-side Next.js API routes where the response is never
    forwarded to the browser.
    """
    # Accept both "retalwise" (legacy typo) and "rentalwise"
    row = (
        db.query(Integration)
        .filter(
            Integration.tenant_id == current_user.tenant_id,
            Integration.kind.in_(["retalwise", "rentalwise"]),
        )
        .first()
    )

    if not row or row.status != "active":
        raise HTTPException(status_code=404, detail="RentalWise integration not connected")

    creds = decrypt_credentials(row.credentials_kms_blob) if row.credentials_kms_blob else {}
    cfg   = row.config or {}

    return {
        "api_token": creds.get("api_token") or None,
        "username":  creds.get("username")  or None,
        "password":  creds.get("password")  or None,
        "base_url":  cfg.get("base_url", "https://app.rentalwise.io"),
    }


@router.post("/retalwise/connect-key")
def connect_retalwise(
    body: dict,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    """
    RentalWise supports two auth modes:
      1. Bearer token (preferred): { "api_token": "14079|rw_production_..." }
      2. Basic auth (legacy):       { "username": "...", "password": "..." }
    Optional: { "base_url": "https://partners-api.rentalwise.com" }
    """
    # Prefer api_token (Bearer); fall back to username/password (Basic)
    api_token = (body.get("api_token") or "").strip()
    username  = (body.get("username") or body.get("api_key") or "").strip()
    password  = (body.get("password") or body.get("api_secret") or "").strip()
    base_url  = (body.get("base_url") or "").strip()

    # Validate base_url is actually a URL (not accidentally an API token)
    if base_url and not base_url.startswith(("http://", "https://")):
        raise HTTPException(
            status_code=400,
            detail=(
                "API Base URL must start with https:// (e.g. https://partners-api.rentalwise.com). "
                "Leave it blank to use the default production URL. "
                "If you have an API token, paste it into the 'API Token' field instead."
            ),
        )

    if base_url:
        from app.adapters.pms.retalwise import _check_base_url
        from app.core.url_safety import UnsafeURLError
        try:
            _check_base_url(base_url)
        except UnsafeURLError as exc:
            raise HTTPException(status_code=400, detail=f"API Base URL isn't allowed: {exc}")

    if not api_token and not username:
        raise HTTPException(status_code=400, detail="Either an API token or a username is required")
    if not api_token and not password:
        raise HTTPException(status_code=400, detail="password is required when using username/password auth")

    # Soft ping — save credentials regardless; user can Test Connection afterward
    ping_warning = None
    try:
        from app.adapters.pms.retalwise import RentalwiseAdapter
        adapter = RentalwiseAdapter(
            api_token=api_token,
            username=username,
            password=password,
            base_url=base_url or "https://app.rentalwise.io",
        )
        if not adapter.ping():
            ping_warning = "Could not reach RentalWise API — credentials saved. Use 'Test Connection' to verify once the API is accessible."
    except Exception:
        ping_warning = "RentalWise API unreachable — credentials saved. Use 'Test Connection' to verify."

    # Guard: give a clear 503 if ENCRYPTION_KEY is not configured, rather than a bare 500
    try:
        creds_blob = encrypt_credentials(
            {"api_token": api_token} if api_token else {"username": username, "password": password}
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=503,
            detail="Server configuration error: ENCRYPTION_KEY is not set. Contact your administrator.",
        ) from exc

    row = _upsert_integration(db, current_user.tenant_id, "retalwise")
    row.credentials_kms_blob = creds_blob
    row.config = {
        "base_url": base_url or "https://app.rentalwise.io",
        "auth_mode": "bearer" if api_token else "basic",
        "sync_properties": True,
        "sync_reservations": True,
        "sync_guests": True,
    }
    row.status = "active"
    row.installed_at = _now()
    db.commit()

    # Trigger initial sync in background
    try:
        from app.workers.tasks.sync_retalwise import sync_retalwise
        background_tasks.add_task(lambda: sync_retalwise.delay(current_user.tenant_id))
    except Exception:
        pass  # Celery not running — sync will happen on next beat tick

    return {"status": "connected", "provider": "retalwise", "warning": ping_warning}


# ─── Hostaway OAuth2 ─────────────────────────────────────────────────────────

@router.post("/hostaway/connect-key")
def connect_hostaway(
    body: dict,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    account_id = (body.get("account_id") or body.get("api_key") or "").strip()
    api_secret = (body.get("api_secret") or "").strip()
    if not account_id or not api_secret:
        raise HTTPException(status_code=400, detail="account_id and api_secret are required")

    row = _upsert_integration(db, current_user.tenant_id, "hostaway")
    row.credentials_kms_blob = encrypt_credentials({
        "account_id": account_id,
        "api_secret": api_secret,
    })
    row.config = {"sync_listings": True, "sync_reservations": True}
    row.status = "active"
    row.installed_at = _now()
    db.commit()

    from app.workers.tasks.sync_hostaway import sync_hostaway
    background_tasks.add_task(
        lambda: sync_hostaway.delay(current_user.tenant_id)
    )

    return {"status": "connected", "provider": "hostaway"}


# ─── Generic API-Key connect (fallback — keep AFTER all specific routes) ──────

@router.post("/{kind}/connect-key")
def connect_via_api_key(
    kind: str,
    body: dict,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    """
    Fallback handler for providers that only need a single API key (CallerDesk, Acefone, STAAH, Cloudbeds).
    For IVR providers (callerdesk, acefone), webhook_secret is required to enable per-tenant
    webhook signature verification. Set the same value in the provider's dashboard → Webhooks → Secret.
    """
    api_key = (body.get("api_key") or "").strip()
    api_secret = (body.get("api_secret") or "").strip()
    webhook_secret = (body.get("webhook_secret") or "").strip()
    forward_number = (body.get("forward_number") or "").strip()
    # Vobiz's own DID/virtual number -- not needed for inbound (Vobiz tells
    # us the number on every inbound webhook via "To"), but outbound
    # click-to-call has no inbound payload to read it from, so it must be
    # on file. Optional at connect time so existing inbound-only Vobiz
    # tenants aren't forced to reconnect; click-to-call itself 400s with a
    # clear message if it's missing when actually needed.
    did_number = (body.get("did_number") or "").strip()
    # Mcube pushes inbound calls to the webhook URL; its API key is only for outbound click-to-call.
    if not api_key and kind != "mcube":
        raise HTTPException(status_code=400, detail="api_key is required")

    _IVR_KINDS = {"callerdesk", "acefone", "mcube", "vobiz"}
    if kind in _IVR_KINDS and not webhook_secret:
        if kind == "mcube":
            raise HTTPException(
                status_code=400,
                detail=(
                    "webhook_secret is required for mcube. Generate any random string — "
                    "it becomes part of the webhook URL you paste into Mcube's dashboard "
                    "(Mcube has no separate signing/secret field of its own)."
                ),
            )
        if kind == "vobiz":
            raise HTTPException(
                status_code=400,
                detail=(
                    "webhook_secret is required for vobiz. Generate any random string — "
                    "it becomes part of the Answer URL you paste into the Vobiz Console's "
                    "XML Application (Vobiz has no separate signing/secret field of its own)."
                ),
            )
        raise HTTPException(
            status_code=400,
            detail=(
                f"webhook_secret is required for {kind}. "
                "Generate any random string, set it here, and paste the same value into "
                f"the {kind.title()} dashboard → Webhooks → Secret."
            ),
        )

    # Vobiz's Auth ID/Auth Secret/agent-forwarding number are the client's own
    # account, not a shared HAIP server credential — stored per-tenant here
    # (api_key -> auth_id, api_secret -> auth_token) rather than the
    # VOBIZ_AUTH_ID/VOBIZ_AUTH_TOKEN/VOBIZ_FORWARD_NUMBER server env vars an
    # earlier pass of this integration assumed.
    if kind == "vobiz":
        if not api_secret:
            raise HTTPException(status_code=400, detail="Auth Secret (api_secret) is required for vobiz")
        if not forward_number:
            raise HTTPException(status_code=400, detail="forward_number (agent's mobile, E.164) is required for vobiz")

    row = _upsert_integration(db, current_user.tenant_id, kind)
    creds: dict = {"api_key": api_key} if api_key else {}
    if api_secret:
        creds["api_secret"] = api_secret
    if webhook_secret:
        creds["webhook_secret"] = webhook_secret
    if forward_number:
        creds["forward_number"] = forward_number
    if did_number:
        creds["did_number"] = did_number
    row.credentials_kms_blob = encrypt_credentials(creds)
    row.status = "active"
    row.installed_at = _now()
    db.commit()
    return {"status": "connected", "provider": kind}


# ─── Manual sync trigger ─────────────────────────────────────────────────────

@router.post("/{kind}/sync")
def trigger_sync(
    kind: str,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    row = db.query(Integration).filter_by(tenant_id=current_user.tenant_id, kind=kind).first()
    if not row or row.status != "active":
        raise HTTPException(status_code=404, detail="Integration not connected")

    if kind == "retalwise":
        try:
            # Try Celery first; fall back to direct execution if worker not running
            from app.workers.tasks.sync_retalwise import sync_retalwise
            sync_retalwise.delay(current_user.tenant_id)
        except Exception:
            from app.workers.tasks.sync_retalwise import sync_retalwise
            sync_retalwise(current_user.tenant_id)
    elif kind == "hostaway":
        from app.workers.tasks.sync_hostaway import sync_hostaway
        sync_hostaway.delay(current_user.tenant_id)
    else:
        raise HTTPException(status_code=400, detail=f"No sync task for {kind}")

    return {"status": "sync_queued", "provider": kind}


# ─── Disconnect / Verify ─────────────────────────────────────────────────────

@router.delete("/{kind}")
def disconnect_integration(
    kind: str,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    row = db.query(Integration).filter_by(tenant_id=current_user.tenant_id, kind=kind).first()
    if not row:
        raise HTTPException(status_code=404, detail="Integration not found")
    row.status = "disconnected"
    row.credentials_kms_blob = None
    row.config = {}
    db.commit()
    return {"status": "disconnected"}


@router.post("/{kind}/verify")
def verify_integration(
    kind: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = db.query(Integration).filter_by(tenant_id=current_user.tenant_id, kind=kind).first()
    if not row or row.status != "active":
        raise HTTPException(status_code=404, detail="Integration not connected")
    row.last_health_at = _now()
    db.commit()
    return {"status": "ok", "last_verified": row.last_health_at}


# ─── Legacy endpoints (kept for backward compat) ─────────────────────────────

@router.post("/{kind}/connect", response_model=IntegrationOut)
def connect_integration(
    kind: str,
    body: IntegrationConnectRequest,
    current_user: User = Depends(require_roles(UserRole.OWNER, UserRole.MANAGER)),
    db: Session = Depends(get_db),
):
    row = _upsert_integration(db, current_user.tenant_id, kind)
    creds = {**(body.config or {}), **body.credentials}
    row.credentials_kms_blob = encrypt_credentials(creds)
    row.status = "active"
    row.installed_at = _now()
    db.commit()
    db.refresh(row)
    return row


@router.get("/meta/quality")
def get_meta_quality(
    days: int = 30,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    S7 — Return the last `days` of Meta WABA quality snapshots for the tenant.
    Frontend uses these to render the quality trend chart.
    """
    from datetime import timedelta
    from sqlalchemy import func

    cutoff = datetime.now(timezone.utc) - timedelta(days=days)

    snapshots = (
        db.query(MetaQualitySnapshot)
        .filter_by(tenant_id=current_user.tenant_id)
        .filter(MetaQualitySnapshot.created_at >= cutoff)
        .order_by(MetaQualitySnapshot.created_at.asc())
        .limit(720)  # 30 days × 24h = 720 hourly snapshots max
        .all()
    )

    # Latest snapshot = current state
    latest = snapshots[-1] if snapshots else None

    return {
        "current": {
            "quality_rating": latest.quality_rating if latest else None,
            "messaging_limit_tier": latest.messaging_limit_tier if latest else None,
            "polled_at": latest.created_at.isoformat() if latest and latest.created_at else None,
        },
        "snapshots": [
            {
                "ts": s.created_at.isoformat() if s.created_at else None,
                "quality_rating": s.quality_rating,
                "messaging_limit_tier": s.messaging_limit_tier,
            }
            for s in snapshots
        ],
    }


# Meta reports a dead token as HTTP 400 with one of these OAuthException codes
# (invalid / expired / session invalidated), not as a 401.
_META_AUTH_ERROR_CODES = {102, 190, 463, 467}


def _is_meta_auth_failure(resp) -> bool:
    """True only when Meta says the token itself is no good."""
    if resp.status_code in (401, 403):
        return True
    if resp.status_code == 400:
        try:
            code = (resp.json().get("error") or {}).get("code")
        except Exception:
            return False
        return code in _META_AUTH_ERROR_CODES
    return False


@router.post("/{kind}/test", response_model=IntegrationHealthResponse)
def test_integration(
    kind: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    O6 — Perform a live round-trip to verify the integration is working.
    Returns diagnostic message if it fails.
    Cached: updates last_health_at; caller should debounce on frontend (60s).
    """
    row = db.query(Integration).filter_by(tenant_id=current_user.tenant_id, kind=kind).first()
    if not row:
        return IntegrationHealthResponse(kind=kind, status="not_configured", message="Integration not configured yet.")

    creds = decrypt_credentials(row.credentials_kms_blob) if row.credentials_kms_blob else {}

    status = "active"
    message = "Connection verified successfully."

    try:
        if kind == "whatsapp_meta":
            # Call GET /{phone_number_id} on Graph API
            phone_number_id = creds.get("phone_number_id", "")
            access_token = creds.get("access_token", "")
            if not phone_number_id or not access_token:
                status = "error"
                message = "Missing phone_number_id or access_token in credentials."
            else:
                resp = httpx.get(
                    f"https://graph.facebook.com/v19.0/{phone_number_id}",
                    params={"access_token": access_token},
                    timeout=8,
                )
                if resp.status_code == 200:
                    data = resp.json()
                    display_name = data.get("display_phone_number", phone_number_id)
                    message = f"Connected: {display_name}"
                elif resp.status_code == 401:
                    status = "error"
                    message = "Token expired or invalid. Please reconnect with a fresh System User token."
                else:
                    status = "error"
                    err = resp.json().get("error", {})
                    message = f"Meta API error: {err.get('message', resp.text[:120])}"

        elif kind == "instagram":
            access_token = creds.get("access_token", "")
            ig_account_id = creds.get("instagram_business_account_id", "")
            if not access_token or not ig_account_id:
                status = "error"
                message = "Missing instagram_business_account_id or access_token."
            else:
                # Instagram Login tokens only work on graph.instagram.com. The
                # same token on graph.facebook.com is "Cannot parse access
                # token" (HTTP 400), which this check used to read as a dead
                # connection and write status="error" -- switching off inbound
                # DMs for a healthy integration.
                resp = httpx.get(
                    f"{_ig_base(access_token)}/{ig_account_id}",   # Facebook's host for a Meta Business page token
                    params={"fields": "id", "access_token": access_token},
                    timeout=8,
                )
                if resp.status_code == 200:
                    message = f"Connected: Instagram account {ig_account_id}"
                elif _is_meta_auth_failure(resp):
                    status = "error"
                    message = "Token expired or revoked. Please reconnect Instagram."
                else:
                    status = "unverified"
                    message = (
                        f"Instagram didn't give a clear answer (HTTP {resp.status_code}). "
                        "Nothing was changed — try again in a minute."
                    )

        elif kind in ("callerdesk", "acefone"):
            # For IVR: call the provider's health/account endpoint
            api_key = creds.get("api_key", "")
            if not api_key:
                status = "error"
                message = "Missing api_key in credentials."
            else:
                if kind == "callerdesk":
                    resp = httpx.get(
                        "https://api.callerdesk.io/v1/account",
                        headers={"Authorization": f"Bearer {api_key}"},
                        timeout=8,
                    )
                else:
                    resp = httpx.get(
                        "https://api.acefone.in/v1/account/details",
                        headers={"X-API-Key": api_key},
                        timeout=8,
                    )
                if resp.status_code == 200:
                    message = f"{kind.title()} account verified."
                elif resp.status_code in (401, 403):
                    status = "error"
                    message = "Invalid API key. Please check your credentials."
                else:
                    status = "error"
                    message = f"{kind.title()} API error ({resp.status_code})."

        elif kind == "mcube":
            # No documented account/health-check endpoint for Mcube --
            # accept-and-save rather than block connect on an undocumented
            # call. Real verification happens on the first inbound webhook.
            api_key = creds.get("api_key", "")
            if not api_key:
                status = "error"
                message = "Missing api_key in credentials."
            else:
                message = (
                    "Mcube credentials saved. Verification happens on the first "
                    "real inbound call — no account/health-check endpoint is documented."
                )

        else:
            # Generic: just mark health timestamp and return ok
            message = f"{kind} connection appears configured. No active test available."

    except (httpx.TimeoutException, httpx.TransportError):
        # Not being able to reach the provider says nothing about the
        # credentials. Report it, but don't write "error" onto a connection
        # that may be fine -- for Instagram and WhatsApp that status is what
        # lets inbound messages in.
        status = "unverified"
        message = "Couldn't reach the provider to check. Nothing was changed — try again in a minute."
    except Exception as exc:
        status = "unverified"
        message = f"Couldn't complete the check ({str(exc)[:120]}). Nothing was changed."

    # Persist test result — error_message is stored in config dict (no dedicated column).
    # "unverified" means the check itself failed, so it records nothing.
    row.last_health_at = _now()
    cfg = dict(row.config or {})
    if status in ("active", "error"):
        row.status = status  # type: ignore[assignment]
        if status == "error":
            cfg["last_error"] = message
        else:
            cfg.pop("last_error", None)
        row.config = cfg
    db.commit()

    return IntegrationHealthResponse(kind=kind, status=status, message=message)
