"""
Shared object-storage helper for inbound media persisted server-side
(WhatsApp media, per WhatsApp module Phase 1 T1.2). Mirrors the existing
R2/S3 pattern already used for call recordings (workers/tasks/call_ingest.py,
api/v1/endpoints/calls.py's _get_recording_url) rather than inventing a
second convention -- same boto3-against-AWS_S3_ENDPOINT_URL client setup,
same tenant-scoped key prefix.
"""
import boto3
from botocore.config import Config
from app.core.config import settings
import structlog

log = structlog.get_logger()


def _s3_client():
    kwargs: dict = dict(
        aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
        aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
        region_name=settings.AWS_REGION,
    )
    if settings.AWS_S3_ENDPOINT_URL:
        kwargs["endpoint_url"] = settings.AWS_S3_ENDPOINT_URL
        # Path-style addressing -- virtual-hosted-style (boto3's default)
        # breaks TLS cert validation against R2's endpoint.
        kwargs["config"] = Config(s3={"addressing_style": "path"})
    return boto3.client("s3", **kwargs)


def upload_media(tenant_id: str, message_id: str, content: bytes, content_type: str, extension: str = "") -> str:
    """Upload inbound media bytes, return the storage key (not a URL --
    URLs must be generated on read via get_presigned_media_url, since
    Meta's own media URLs are short-lived and we don't want a second,
    accidentally-long-lived link floating around)."""
    suffix = f".{extension}" if extension else ""
    s3_key = f"{tenant_id}/whatsapp/{message_id}/media{suffix}"
    s3 = _s3_client()
    put_kwargs = dict(
        Bucket=settings.S3_BUCKET_NAME,
        Key=s3_key,
        Body=content,
        ContentType=content_type,
    )
    # SSE-KMS is an AWS S3 API feature R2 doesn't implement -- only send it
    # against real AWS S3, i.e. when no custom endpoint is configured.
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    s3.put_object(**put_kwargs)
    log.info("whatsapp_media_stored", tenant_id=tenant_id, message_id=message_id, s3_key=s3_key)
    return s3_key


def upload_personal_whatsapp_media(
    tenant_id: str, session_id: str, message_id: str, content: bytes, content_type: str, extension: str = "",
) -> str:
    """Store a photo/video/voice note/document that came through an agent's personal WhatsApp bridge, return the storage key.
    Same bucket and Cloudflare R2 endpoint as every other file (AWS_S3_ENDPOINT_URL), tenant-prefixed, one object per message
    so a re-delivered message simply overwrites itself. Read it back with get_presigned_media_url."""
    safe_id = "".join(c for c in message_id if c.isalnum() or c in "-_")[:80] or "msg"
    suffix = f".{extension}" if extension else ""
    s3_key = f"{tenant_id}/whatsapp_personal/{session_id}/{safe_id}{suffix}"
    put_kwargs = dict(Bucket=settings.S3_BUCKET_NAME, Key=s3_key, Body=content, ContentType=content_type)
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    _s3_client().put_object(**put_kwargs)
    log.info("whatsapp_personal_media_stored", tenant_id=tenant_id, session_id=session_id, s3_key=s3_key, bytes=len(content))
    return s3_key


def upload_ivr_greeting(
    tenant_id: str, content: bytes, content_type: str, extension: str = "mp3", kind: str = "greeting",
) -> str:
    """Upload a client-provided IVR audio recording, return the storage
    key. One file per tenant per `kind` -- a fixed key (no message/upload
    id in the path) so a re-upload/re-generate simply overwrites the old
    file rather than accumulating orphaned recordings that need separate
    cleanup. `kind` is "greeting" (plays before dialing agents) or
    "voicemail" (plays instead of dialing, see webhooks_vobiz.py)."""
    s3_key = f"{tenant_id}/ivr/{kind}.{extension}"
    s3 = _s3_client()
    put_kwargs = dict(
        Bucket=settings.S3_BUCKET_NAME,
        Key=s3_key,
        Body=content,
        ContentType=content_type,
    )
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    s3.put_object(**put_kwargs)
    log.info("ivr_greeting_stored", tenant_id=tenant_id, s3_key=s3_key)
    return s3_key


def upload_user_avatar(
    tenant_id: str, user_id: str, content: bytes, content_type: str, extension: str = "jpg",
) -> str:
    """Upload a staff member's avatar photo, return the storage key. Fixed
    key per (tenant, user) -- a re-upload overwrites the old file, same
    convention as upload_ivr_greeting. Guests have no equivalent -- no
    self-service mechanism for a guest to supply a photo."""
    s3_key = f"{tenant_id}/users/{user_id}/avatar.{extension}"
    s3 = _s3_client()
    put_kwargs = dict(
        Bucket=settings.S3_BUCKET_NAME,
        Key=s3_key,
        Body=content,
        ContentType=content_type,
    )
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    s3.put_object(**put_kwargs)
    log.info("user_avatar_stored", tenant_id=tenant_id, user_id=user_id, s3_key=s3_key)
    return s3_key


def upload_knowledge_file(
    tenant_id: str, upload_id: str, content: bytes, content_type: str, filename: str,
) -> str:
    """Upload a document a tenant provided to train the AI concierge's
    knowledge base (rate card, brochure, T&Cs, etc.), return the storage
    key. One key per upload (upload_id, not a fixed per-tenant path like
    the avatar/IVR helpers above) -- a tenant can upload many documents
    over time and each must stay individually retrievable, not overwrite
    the last one."""
    safe_name = filename.replace("/", "_").replace("\\", "_")[:200] or "document"
    s3_key = f"{tenant_id}/knowledge/{upload_id}/{safe_name}"
    s3 = _s3_client()
    put_kwargs = dict(
        Bucket=settings.S3_BUCKET_NAME,
        Key=s3_key,
        Body=content,
        ContentType=content_type,
    )
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    s3.put_object(**put_kwargs)
    log.info("knowledge_file_stored", tenant_id=tenant_id, upload_id=upload_id, s3_key=s3_key)
    return s3_key


def upload_wa_template_media(tenant_id: str, content: bytes, content_type: str, extension: str) -> str:
    """Upload the image/video/PDF a WhatsApp template header uses, return the
    storage key. One key per upload (a template can be edited to use a
    different file without overwriting one another template still points at)."""
    import uuid
    s3_key = f"{tenant_id}/wa_templates/{uuid.uuid4().hex}.{extension}"
    s3 = _s3_client()
    put_kwargs = dict(
        Bucket=settings.S3_BUCKET_NAME,
        Key=s3_key,
        Body=content,
        ContentType=content_type,
    )
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    s3.put_object(**put_kwargs)
    log.info("wa_template_media_stored", tenant_id=tenant_id, s3_key=s3_key)
    return s3_key


def upload_wa_reply_file(tenant_id: str, content: bytes, content_type: str, extension: str) -> str:
    """The PDF/photo a WhatsApp keyword reply sends (wa_keyword_replies.FILE_FOLDER); one key per upload."""
    import uuid
    s3_key = f"{tenant_id}/wa_replies/{uuid.uuid4().hex}.{extension}"
    _put(s3_key, content, content_type)
    return s3_key


def upload_wa_flow_media(tenant_id: str, content: bytes, content_type: str, extension: str) -> str:
    """The photo/video/audio/PDF a WhatsApp flow canvas "media" step sends (flow_nodes.FILE_FOLDER); one key per upload."""
    import uuid
    s3_key = f"{tenant_id}/wa_flows/{uuid.uuid4().hex}.{extension}"
    _put(s3_key, content, content_type)
    return s3_key


def upload_ig_automation_media(tenant_id: str, content: bytes, content_type: str, extension: str) -> str:
    """The photo/video an Instagram automation sends (schemas/ig_automation.IgAttachment); one key per upload."""
    import uuid
    s3_key = f"{tenant_id}/ig_automations/{uuid.uuid4().hex}.{extension}"
    _put(s3_key, content, content_type)
    return s3_key


def _put(s3_key: str, content: bytes, content_type: str) -> None:
    put_kwargs = dict(Bucket=settings.S3_BUCKET_NAME, Key=s3_key, Body=content, ContentType=content_type)
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    _s3_client().put_object(**put_kwargs)


def upload_call_recording(s3_key: str, content: bytes, content_type: str) -> None:
    """Store a call recording a staff phone uploaded (Calls app). Same bucket, key prefix ("{tenant_id}/calls/") and
    encryption rule as an IVR recording (call_ingest._do_fetch_recording: SSE-KMS whenever this is real AWS S3), so the
    same playback, transcription and DPDP erasure apply."""
    put_kwargs = dict(Bucket=settings.S3_BUCKET_NAME, Key=s3_key, Body=content, ContentType=content_type)
    if not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        if settings.KMS_KEY_ID:
            put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    _s3_client().put_object(**put_kwargs)


def upload_lead_evidence(tenant_id: str, import_id: str, name: str, content: bytes, content_type: str) -> str:
    """Store one file a person uploaded onto a lead (a call recording, or a photo/voice note from a WhatsApp chat export
    zip; lead_evidence_service), return the key. Tenant-prefixed, one folder per upload, file name reduced to safe
    characters. Read it back with get_presigned_media_url."""
    safe_import = "".join(c for c in import_id if c.isalnum() or c == "-")[:64] or "upload"
    safe_name = "".join(c for c in name if c.isalnum() or c in "-_.")[-120:].lstrip(".") or "file"
    s3_key = f"{tenant_id}/lead_evidence/{safe_import}/{safe_name}"
    _put(s3_key, content, content_type)
    log.info("lead_evidence_stored", tenant_id=tenant_id, import_id=import_id, bytes=len(content))
    return s3_key


def upload_ops_photo(tenant_id: str, file_id: str, message_id: str, content: bytes) -> str:
    """Store a staff member's ops photo (odometer, bill, checklist; ops_photo_intake), already re-encoded as JPEG. One
    object per WhatsApp message id, so a redelivered message overwrites itself. Read back with get_presigned_media_url."""
    safe_file = "".join(c for c in file_id if c.isalnum() or c == "-")[:64] or "file"
    safe_msg = "".join(c for c in message_id if c.isalnum() or c in "-_.=")[-120:].lstrip(".") or "photo"
    s3_key = f"{tenant_id}/ops/{safe_file}/{safe_msg}.jpg"
    _put(s3_key, content, "image/jpeg")
    log.info("ops_photo_stored", tenant_id=tenant_id, file_id=file_id, bytes=len(content))
    return s3_key


def upload_sop_evidence(tenant_id: str, instance_id: str, step_key: str, sha256: str, content: bytes, content_type: str,
                        extension: str) -> str:
    """Store an SOP step's screenshot (services/sops/service.py, type and size already checked). Keyed by content hash, so
    the same file uploaded twice is one object. Read back with get_presigned_media_url."""
    safe = "".join(c for c in f"{instance_id}-{step_key}" if c.isalnum() or c in "-_")[:100] or "step"
    s3_key = f"{tenant_id}/sops/{safe}-{sha256[:16]}.{extension}"
    _put(s3_key, content, content_type)
    log.info("sop_evidence_stored", tenant_id=tenant_id, instance_id=instance_id, bytes=len(content))
    return s3_key


def upload_ops_paper(tenant_id: str, paper_id: str, content: bytes, content_type: str, extension: str) -> str:
    """Store a scanned vehicle/staff paper (ops_fleet_service.attach_file, type and size already checked). One object per
    paper id and extension: uploading again replaces it. Read back with get_presigned_media_url."""
    safe = "".join(c for c in paper_id if c.isalnum() or c == "-")[:64] or "paper"
    s3_key = f"{tenant_id}/ops/papers/{safe}.{extension}"
    _put(s3_key, content, content_type)
    log.info("ops_paper_stored", tenant_id=tenant_id, paper_id=paper_id, bytes=len(content))
    return s3_key


def upload_bill_receipt(tenant_id: str, receipt_id: str, content: bytes, content_type: str, extension: str) -> str:
    """Store a vendor bill's receipt (Accounts › Bills, type and size already checked by ops_fleet_service.check_file).
    Read back with get_presigned_media_url."""
    safe = "".join(c for c in receipt_id if c.isalnum() or c == "-")[:64] or "receipt"
    s3_key = f"{tenant_id}/accounts/receipts/{safe}.{extension}"
    _put(s3_key, content, content_type)
    log.info("bill_receipt_stored", tenant_id=tenant_id, bytes=len(content))
    return s3_key


def upload_ops_guest_doc(tenant_id: str, form_id: str, upload_id: str, content: bytes, content_type: str,
                         extension: str) -> str:
    """Store a passport or visa photo a guest uploaded on their private guest form (ops_guest_form.add_photo, type and
    size already checked by ops_fleet_service.check_file). Private like every object here: read back only through
    get_presigned_media_url, behind the audited reveal. Deleted with the guest (DPDP) or when the guest replaces it."""
    safe_form = "".join(c for c in form_id if c.isalnum() or c == "-")[:64] or "form"
    safe_up = "".join(c for c in upload_id if c.isalnum())[:40] or "doc"
    s3_key = f"{tenant_id}/ops/guest_forms/{safe_form}/{safe_up}.{extension}"
    _put(s3_key, content, content_type)
    log.info("ops_guest_doc_stored", tenant_id=tenant_id, form_id=form_id, bytes=len(content))
    return s3_key


def upload_invoice_pdf(tenant_id: str, invoice_id: str, content: bytes) -> str:
    """Store an issued invoice/receipt PDF, return the key. One object per invoice id: re-rendering the same issued
    document overwrites itself, a reissue is a new invoice id and so a new object."""
    safe_id = "".join(c for c in invoice_id if c.isalnum() or c == "-")[:64]
    s3_key = f"{tenant_id}/invoices/{safe_id}.pdf"
    _put(s3_key, content, "application/pdf")
    log.info("invoice_pdf_stored", tenant_id=tenant_id, invoice_id=invoice_id, bytes=len(content))
    return s3_key


def upload_quote_pdf(tenant_id: str, quote_id: str, content: bytes) -> str:
    """Store a sent quote's PDF (both options), return the key. One object per quote group: re-rendering overwrites it."""
    safe_id = "".join(c for c in quote_id if c.isalnum() or c == "-")[:64]
    s3_key = f"{tenant_id}/quotes/{safe_id}.pdf"
    _put(s3_key, content, "application/pdf")
    log.info("quote_pdf_stored", tenant_id=tenant_id, quote_id=quote_id, bytes=len(content))
    return s3_key


def upload_invoice_logo(tenant_id: str, content: bytes) -> str:
    """Store the (already re-encoded PNG) logo printed on invoices. A new key per upload, so an invoice rendered
    earlier never changes when the logo is replaced."""
    import uuid
    s3_key = f"{tenant_id}/invoice_logo/{uuid.uuid4().hex}.png"
    _put(s3_key, content, "image/png")
    log.info("invoice_logo_stored", tenant_id=tenant_id, bytes=len(content))
    return s3_key


def download_media(s3_key: str) -> bytes:
    """Read a stored object back (e.g. the invoice logo when rendering a PDF). Raises on failure."""
    obj = _s3_client().get_object(Bucket=settings.S3_BUCKET_NAME, Key=s3_key)
    return obj["Body"].read()


def get_presigned_download_url(s3_key: str, filename: str, content_type: str = "application/pdf",
                               expires_in: int = 900) -> str | None:
    """A short-lived link that opens the file in the browser under a readable name. None on failure."""
    if not s3_key:
        return None
    safe = "".join(c for c in filename if c.isalnum() or c in " ._-")[:120] or "document.pdf"
    try:
        return _s3_client().generate_presigned_url(
            "get_object",
            Params={"Bucket": settings.S3_BUCKET_NAME, "Key": s3_key, "ResponseContentType": content_type,
                    "ResponseContentDisposition": f'inline; filename="{safe}"'},
            ExpiresIn=expires_in,
        )
    except Exception as exc:
        log.warning("media_presign_failed", s3_key=s3_key, error=str(exc))
        return None


def get_presigned_media_url(s3_key: str, expires_in: int = 3600) -> str | None:
    """Generate a time-limited download URL for a stored media object.
    Returns None on any failure -- never let a presign error break message
    rendering, the caller falls back to showing no media."""
    if not s3_key:
        return None
    try:
        s3 = _s3_client()
        return s3.generate_presigned_url(
            "get_object",
            Params={"Bucket": settings.S3_BUCKET_NAME, "Key": s3_key},
            ExpiresIn=expires_in,
        )
    except Exception as exc:
        log.warning("media_presign_failed", s3_key=s3_key, error=str(exc))
        return None


def delete_tenant_objects(tenant_id: str, keys: list[str]) -> int:
    """Delete stored files (call recordings, WhatsApp media) for a DPDP erasure. Only keys inside this tenant's own
    prefix ("{tenant_id}/...") are touched, so a bad key can never reach another workspace's files. Best-effort and
    batched (1,000 per call); failures are logged, never raised. Returns how many keys were sent for deletion."""
    own = sorted({k for k in keys if k and isinstance(k, str) and k.startswith(f"{tenant_id}/")})
    if not own:
        return 0
    try:
        s3 = _s3_client()
        for i in range(0, len(own), 1000):
            s3.delete_objects(Bucket=settings.S3_BUCKET_NAME,
                              Delete={"Objects": [{"Key": k} for k in own[i:i + 1000]], "Quiet": True})
    except Exception as exc:  # noqa: BLE001 -- the rows are already erased; a storage hiccup is logged for a re-run
        log.error("dpdp_file_delete_failed", tenant_id=tenant_id, files=len(own), error=str(exc)[:300])
        return 0
    log.info("dpdp_files_deleted", tenant_id=tenant_id, files=len(own))
    return len(own)


def upload_marketing_media(tenant_id: str, content: bytes, content_type: str, extension: str) -> str:
    """Store a Marketing Studio library image (an upload or a rendered creative), return the storage key.
    One key per asset; the media_assets row holds the metadata. Read back with get_presigned_media_url."""
    import uuid
    s3_key = f"{tenant_id}/marketing/{uuid.uuid4().hex}.{extension}"
    s3 = _s3_client()
    put_kwargs = dict(
        Bucket=settings.S3_BUCKET_NAME,
        Key=s3_key,
        Body=content,
        ContentType=content_type,
    )
    if settings.KMS_KEY_ID and not settings.AWS_S3_ENDPOINT_URL:
        put_kwargs["ServerSideEncryption"] = "aws:kms"
        put_kwargs["SSEKMSKeyId"] = settings.KMS_KEY_ID
    s3.put_object(**put_kwargs)
    log.info("marketing_media_stored", tenant_id=tenant_id, s3_key=s3_key)
    return s3_key
