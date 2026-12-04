"""Email as an Inbox channel: a workspace connects its own mailbox (IMAP + SMTP, e.g. GoDaddy Professional Email).

- Receiving: every 2 minutes (beat `email.poll_all`) new mail in INBOX becomes Inbox messages. One open email conversation
  per guest; the guest is found by their email address through identity_service. Newsletters, auto-replies and the
  mailbox's own address are skipped. An email alone never makes a LEAD (a lead needs a phone number) and the AI never
  replies on email (conversation ai_mode "off").
- Replying: a staff reply goes out over the mailbox's own SMTP, threaded (In-Reply-To / References) on the guest's last
  email, and a copy is appended to the mailbox's Sent folder so the normal mail app shows it too.
- The password is stored encrypted in Integration.credentials_kms_blob and never returned. Hosts a workspace types are
  checked to be public (SSRF), and only TLS ports are used.

Integration kind "email"; config keys: address, imap_host, imap_port, smtp_host, smtp_port, uidvalidity, last_uid,
last_error.
"""

from __future__ import annotations

import html
import imaplib
import re
import smtplib
import ssl
import time
import uuid
from datetime import UTC, datetime
from email import message_from_bytes, policy
from email.message import EmailMessage
from email.utils import formataddr, getaddresses, make_msgid, parseaddr, parsedate_to_datetime

import structlog
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.encryption import decrypt_credentials, encrypt_credentials
from app.models.conversation import ChannelType, Conversation, Message, MessageDeliveryState, MessageDirection
from app.models.integration import Integration

log = structlog.get_logger()

KIND = "email"
GODADDY = {
    "imap_host": "imap.secureserver.net",
    "imap_port": 993,
    "smtp_host": "smtpout.secureserver.net",
    "smtp_port": 465,
}
IMAP_PORTS = {993}
SMTP_PORTS = {465, 587}
TIMEOUT = 20
MAX_PER_POLL = 50
MAX_ATTACHMENTS = 5
MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024
MAX_BODY_CHARS = 20_000
_NO_REPLY = re.compile(r"(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce)", re.I)
_QUOTE_START = re.compile(r"^(On .{5,200}wrote:|-{2,}\s*Original Message\s*-{2,}|From: .+)$", re.I)


class EmailChannelError(ValueError):
    """Something the person connecting the mailbox can fix (wrong password, host, port)."""


class EmailServerUnreachable(EmailChannelError):
    """The mail server could not be reached (network, DNS, TLS): worth trying again later."""


# ─── connection ──────────────────────────────────────────────────────────────


def _check_host(host: str, port: int, allowed: set[int]) -> None:
    from app.core.url_safety import UnsafeURLError, assert_public_url

    if port not in allowed:
        raise EmailChannelError(f"Port {port} isn't supported. Use {' or '.join(str(p) for p in sorted(allowed))}.")
    try:
        assert_public_url(f"https://{host}:{port}")
    except UnsafeURLError as exc:
        raise EmailChannelError(str(exc)) from None


def _imap(cfg: dict, password: str) -> imaplib.IMAP4_SSL:
    _check_host(cfg["imap_host"], int(cfg["imap_port"]), IMAP_PORTS)
    try:
        conn = imaplib.IMAP4_SSL(
            cfg["imap_host"], int(cfg["imap_port"]), ssl_context=ssl.create_default_context(), timeout=TIMEOUT
        )
    except (OSError, imaplib.IMAP4.error) as exc:
        raise EmailServerUnreachable(f"Couldn't reach the mail server {cfg['imap_host']}: {exc}") from None
    try:
        conn.login(cfg["address"], password)
    except imaplib.IMAP4.error:
        _close_imap(conn)
        raise EmailChannelError("The mailbox refused the address or password.") from None
    return conn


def _close_imap(conn) -> None:
    try:
        conn.logout()
    except Exception:  # noqa: BLE001 - closing a connection that may already be gone
        pass


def _smtp(cfg: dict, password: str) -> smtplib.SMTP:
    port = int(cfg["smtp_port"])
    _check_host(cfg["smtp_host"], port, SMTP_PORTS)
    ctx = ssl.create_default_context()
    try:
        if port == 465:
            conn = smtplib.SMTP_SSL(cfg["smtp_host"], port, context=ctx, timeout=TIMEOUT)
        else:
            conn = smtplib.SMTP(cfg["smtp_host"], port, timeout=TIMEOUT)
            conn.starttls(context=ctx)
    except (OSError, smtplib.SMTPException) as exc:
        raise EmailServerUnreachable(f"Couldn't reach the sending server {cfg['smtp_host']}: {exc}") from None
    try:
        conn.login(cfg["address"], password)
    except smtplib.SMTPException:
        conn.close()
        raise EmailChannelError("The sending server refused the address or password.") from None
    return conn


def _uid_status(conn) -> tuple[int, int]:
    """(UIDVALIDITY, UIDNEXT) of INBOX."""
    typ, data = conn.status("INBOX", "(UIDVALIDITY UIDNEXT)")
    text = (data[0] or b"").decode() if typ == "OK" and data else ""
    validity = re.search(r"UIDVALIDITY (\d+)", text)
    nxt = re.search(r"UIDNEXT (\d+)", text)
    return int(validity.group(1)) if validity else 0, int(nxt.group(1)) if nxt else 1


def get(db: Session, tenant_id: str) -> Integration | None:
    return db.query(Integration).filter_by(tenant_id=tenant_id, kind=KIND).first()


def connect(
    db: Session,
    tenant_id: str,
    user_id: str,
    *,
    address: str,
    password: str,
    imap_host: str | None = None,
    imap_port: int | None = None,
    smtp_host: str | None = None,
    smtp_port: int | None = None,
) -> Integration:
    """Test both servers with these details, then save them. Only mail that arrives from now on is brought in."""
    address = (address or "").strip().lower()
    if "@" not in address or not password:
        raise EmailChannelError("Enter the mailbox address and its password.")
    cfg = {
        "address": address,
        "imap_host": (imap_host or GODADDY["imap_host"]).strip().lower(),
        "imap_port": int(imap_port or GODADDY["imap_port"]),
        "smtp_host": (smtp_host or GODADDY["smtp_host"]).strip().lower(),
        "smtp_port": int(smtp_port or GODADDY["smtp_port"]),
    }
    conn = _imap(cfg, password)
    try:
        validity, uidnext = _uid_status(conn)
    finally:
        _close_imap(conn)
    _smtp(cfg, password).quit()

    row = get(db, tenant_id)
    if row is None:
        row = Integration(id=str(uuid.uuid4()), tenant_id=tenant_id, kind=KIND)
        db.add(row)
    row.credentials_kms_blob = encrypt_credentials({"password": password})
    row.config = {**cfg, "uidvalidity": validity, "last_uid": uidnext - 1, "connected_by": user_id}
    row.status = "active"
    row.installed_at = row.last_health_at = datetime.now(UTC).isoformat()
    from app.core.audit import append_audit

    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=user_id,
        action="integration.email.connected",
        target_type="integration",
        target_id=row.id,
        payload={"address": address, "imap_host": cfg["imap_host"], "smtp_host": cfg["smtp_host"]},
    )
    db.commit()
    log.info("email_channel_connected", tenant_id=tenant_id, imap_host=cfg["imap_host"])
    return row


def disconnect(db: Session, tenant_id: str, user_id: str) -> bool:
    row = get(db, tenant_id)
    if row is None:
        return False
    row.status = "disconnected"
    row.credentials_kms_blob = None
    from app.core.audit import append_audit

    append_audit(
        db,
        tenant_id=tenant_id,
        actor_user_id=user_id,
        action="integration.email.disconnected",
        target_type="integration",
        target_id=row.id,
        payload={"address": (row.config or {}).get("address")},
    )
    db.commit()
    return True


def _save_config(row: Integration, **changes) -> None:
    row.config = {**(row.config or {}), **changes}
    flag_modified(row, "config")


# ─── receiving ───────────────────────────────────────────────────────────────


def poll(db: Session, row: Integration) -> int:
    """Bring in mail that arrived since the last check. Returns how many messages were stored."""
    cfg = row.config or {}
    password = decrypt_credentials(row.credentials_kms_blob).get("password", "")
    try:
        conn = _imap(cfg, password)
    except EmailChannelError as exc:
        row.status = "error"
        _save_config(row, last_error=str(exc))
        db.commit()
        log.warning("email_poll_failed", tenant_id=row.tenant_id, error=str(exc))
        return 0
    stored = 0
    try:
        validity, uidnext = _uid_status(conn)
        last_uid = int(cfg.get("last_uid") or 0)
        if validity != cfg.get("uidvalidity"):
            # The server renumbered the mailbox: start again from now rather than re-import everything.
            last_uid = uidnext - 1
        conn.select("INBOX", readonly=True)
        typ, data = conn.uid("search", None, f"UID {last_uid + 1}:*")
        uids = sorted(int(u) for u in (data[0] or b"").split() if int(u) > last_uid) if typ == "OK" else []
        for uid in uids[:MAX_PER_POLL]:
            typ, parts = conn.uid("fetch", str(uid), "(BODY.PEEK[])")
            raw = next((p[1] for p in parts or [] if isinstance(p, tuple)), None) if typ == "OK" else None
            if raw and ingest(db, row, raw, uid=uid, uidvalidity=validity) is not None:
                stored += 1
            last_uid = uid
        row.status = "active"
        row.last_health_at = datetime.now(UTC).isoformat()
        _save_config(row, uidvalidity=validity, last_uid=last_uid, last_error=None)
        db.commit()
    finally:
        _close_imap(conn)
    if stored:
        log.info("email_poll_stored", tenant_id=row.tenant_id, count=stored)
    return stored


def _is_automatic(msg) -> bool:
    auto = (msg.get("Auto-Submitted") or "no").strip().lower()
    prec = (msg.get("Precedence") or "").strip().lower()
    return auto != "no" or prec in ("bulk", "list", "junk") or bool(msg.get("List-Unsubscribe") or msg.get("List-Id"))


def _text_of(msg) -> str:
    part = msg.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    try:
        text = part.get_content()
    except (LookupError, ValueError):
        text = (part.get_payload(decode=True) or b"").decode("utf-8", "replace")
    if part.get_content_type() == "text/html":
        text = re.sub(r"(?is)<(script|style).*?</\1>", "", text)
        text = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", text)
        text = html.unescape(re.sub(r"<[^>]+>", "", text))
    lines = []
    for line in text.replace("\r\n", "\n").split("\n"):
        if _QUOTE_START.match(line.strip()):
            break  # the quoted earlier thread: the Inbox already has it
        if not line.lstrip().startswith(">"):
            lines.append(line.rstrip())
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()[:MAX_BODY_CHARS]


def _media_type(content_type: str) -> str:
    major = content_type.split("/", 1)[0]
    return {"image": "image", "video": "video", "audio": "audio"}.get(major, "document")


def _store_attachments(tenant_id: str, message_id: str, msg) -> list[dict]:
    from app.services.media_storage import upload_media

    out = []
    for i, part in enumerate(msg.iter_attachments()):
        if len(out) >= MAX_ATTACHMENTS:
            break
        data = part.get_payload(decode=True) or b""
        if not data or len(data) > MAX_ATTACHMENT_BYTES:
            continue
        name = (part.get_filename() or f"attachment-{i + 1}")[:200]
        ext = name.rsplit(".", 1)[-1][:8] if "." in name else ""
        try:
            key = upload_media(tenant_id, f"{message_id}-{i}", data, part.get_content_type(), ext)
        except Exception as exc:  # noqa: BLE001 - a lost attachment must not lose the email itself
            log.warning("email_attachment_store_failed", tenant_id=tenant_id, error=str(exc)[:200])
            continue
        out.append(
            {
                "key": key,
                "filename": name,
                "content_type": part.get_content_type(),
                "media_type": _media_type(part.get_content_type()),
            }
        )
    return out


def ingest(db: Session, row: Integration, raw: bytes, *, uid: int = 0, uidvalidity: int = 0) -> Message | None:
    """One raw email from INBOX. Returns the stored Message, or None when it was skipped or already stored."""
    from app.services.identity_service import resolve_gid

    tenant_id, own = row.tenant_id, (row.config or {}).get("address", "")
    msg = message_from_bytes(raw, policy=policy.default)
    name, sender = parseaddr(str(msg.get("From") or ""))
    sender = sender.strip().lower()
    if not sender or "@" not in sender or sender == own or _NO_REPLY.search(sender.split("@")[0]) or _is_automatic(msg):
        return None
    message_id = (str(msg.get("Message-ID") or "").strip() or f"<imap-{uidvalidity}-{uid}@{own.split('@')[-1]}>")[:255]
    if (
        db.query(Message.id)
        .filter_by(tenant_id=tenant_id, channel=ChannelType.EMAIL, channel_message_id=message_id)
        .first()
    ):
        return None

    guest_id, _ = resolve_gid(
        db=db,
        tenant_id=tenant_id,
        signal_type="email",
        value=sender,
        source="email",
        guest_fields={"name": name or sender.split("@")[0], "email": sender},
    )
    conversation = (
        db.query(Conversation)
        .filter_by(tenant_id=tenant_id, guest_id=guest_id, channel=ChannelType.EMAIL, is_open=True)
        .first()
    )
    if conversation is None:
        conversation = Conversation(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            guest_id=guest_id,
            channel=ChannelType.EMAIL,
            source="email",
            channel_conversation_id=sender,
            is_open=True,
            ai_mode="off",
        )
        db.add(conversation)
        db.flush()

    try:
        when = parsedate_to_datetime(str(msg.get("Date"))) if msg.get("Date") else None
    except (TypeError, ValueError):
        when = None
    if when is None or when.tzinfo is None:
        when = datetime.now(UTC)
    if not conversation.last_message_at or conversation.last_message_at < when.isoformat():
        conversation.last_message_at = when.isoformat()

    subject = str(msg.get("Subject") or "").strip()[:300]
    text = _text_of(msg)
    new_id = str(uuid.uuid4())
    files = _store_attachments(tenant_id, new_id, msg)
    if not text and files:
        text = "Attachment: " + ", ".join(f["filename"] for f in files)
    references = str(msg.get("References") or "").split()
    message = Message(
        id=new_id,
        tenant_id=tenant_id,
        conversation_id=conversation.id,
        direction=MessageDirection.INBOUND,
        channel=ChannelType.EMAIL,
        body=text,
        channel_message_id=message_id,
        channel_status="received",
        created_at=when,
        media_url=files[0]["key"] if files else None,
        media_type=files[0]["media_type"] if files else None,
        channel_metadata={
            "source": "email",
            "subject": subject,
            "message_id": message_id,
            "references": references[-20:],
            "from": sender,
            "to": [a for _, a in getaddresses([str(msg.get("To") or "")]) if a][:10],
            "attachments": files,
            **({"filename": files[0]["filename"]} if files else {}),
        },
    )
    db.add(message)
    db.flush()

    from app.services import lead_reopen

    lead_reopen.on_contact(db, tenant_id, guest_id, trigger="email", by_guest=True)
    try:
        from app.services.push_service import send_to_tenant

        send_to_tenant(
            db=db,
            tenant_id=tenant_id,
            title="New email",
            body=f"{name or sender}: {subject or text[:80]}"[:120],
            url=f"/dashboard/inbox?id={conversation.id}",
            tag="haip-message",
        )
    except Exception as exc:  # noqa: BLE001 - a push failure must not lose the email
        log.warning("email_push_notify_failed", tenant_id=tenant_id, error=str(exc)[:200])
    db.commit()
    return message


# ─── replying ────────────────────────────────────────────────────────────────


def _sent_folder(conn) -> str:
    typ, rows = conn.list()
    names = []
    for raw in (rows or []) if typ == "OK" else []:
        line = raw.decode(errors="replace") if isinstance(raw, bytes) else str(raw)
        folder = line.rsplit(' "', 1)[-1].rstrip('"') if line.endswith('"') else line.split(" ")[-1]
        if "\\Sent" in line:
            return folder
        names.append(folder)
    for candidate in ("Sent", "INBOX.Sent", "Sent Items", "Sent Messages"):
        if candidate in names:
            return candidate
    return "Sent"


def build_reply(db: Session, message: Message, row: Integration) -> EmailMessage:
    """The outgoing email for a staff reply: threaded on the guest's last email."""
    from app.models.guest_identity import GuestIdentity, IdentityType
    from app.models.tenant import Tenant

    conv = db.query(Conversation).filter_by(id=message.conversation_id, tenant_id=message.tenant_id).first()
    to = (conv.channel_conversation_id if conv else None) or (
        db.query(GuestIdentity.identity_value)
        .filter_by(
            tenant_id=message.tenant_id, guest_id=conv.guest_id if conv else None, identity_type=IdentityType.EMAIL
        )
        .scalar()
    )
    if not to:
        raise EmailChannelError("This guest has no email address.")
    last_in = (
        db.query(Message)
        .filter_by(conversation_id=message.conversation_id, tenant_id=message.tenant_id, direction="inbound")
        .order_by(Message.created_at.desc())
        .first()
    )
    meta = (last_in.channel_metadata or {}) if last_in else {}
    subject = meta.get("subject") or "Your enquiry"
    own = row.config["address"]
    tenant = db.query(Tenant).filter_by(id=message.tenant_id).first()
    out = EmailMessage()
    out["From"] = formataddr(((tenant.brand_name or tenant.name) if tenant else "", own))
    out["To"] = to
    out["Subject"] = subject if subject.lower().startswith("re:") else f"Re: {subject}"
    out["Message-ID"] = make_msgid(domain=own.split("@")[-1])
    out["Date"] = datetime.now(UTC).strftime("%a, %d %b %Y %H:%M:%S +0000")
    if meta.get("message_id"):
        out["In-Reply-To"] = meta["message_id"]
        out["References"] = " ".join([*meta.get("references", []), meta["message_id"]][-20:])
    out.set_content(message.body or "")
    if message.media_url and not message.media_url.startswith(("http://", "https://")):
        import mimetypes

        from app.services.media_storage import download_media

        name = (message.channel_metadata or {}).get("filename") or message.media_url.rsplit("/", 1)[-1]
        maintype, _, subtype = (mimetypes.guess_type(name)[0] or "application/octet-stream").partition("/")
        out.add_attachment(download_media(message.media_url), maintype=maintype, subtype=subtype, filename=name)
    return out


def send(db: Session, message: Message) -> str:
    """Send a staff reply and file a copy in Sent. Returns the email's Message-ID. Raises EmailChannelError on a problem
    the workspace has to fix; network errors propagate so the task can retry."""
    row = get(db, message.tenant_id)
    if row is None or row.status == "disconnected" or not row.credentials_kms_blob:
        raise EmailChannelError("Email isn't connected. Connect the mailbox in Settings > Email.")
    password = decrypt_credentials(row.credentials_kms_blob).get("password", "")
    out = build_reply(db, message, row)
    smtp = _smtp(row.config, password)
    try:
        smtp.send_message(out)
    finally:
        try:
            smtp.quit()
        except smtplib.SMTPException:
            pass
    try:
        conn = _imap(row.config, password)
        try:
            folder = _sent_folder(conn)
            conn.append(
                f'"{folder}"' if " " in folder else folder,
                "\\Seen",
                imaplib.Time2Internaldate(time.time()),
                out.as_bytes(),
            )
        finally:
            _close_imap(conn)
    except Exception as exc:  # noqa: BLE001 - the guest got the email; only the Sent copy is missing
        log.warning("email_sent_copy_failed", tenant_id=message.tenant_id, error=str(exc)[:200])
    message.channel_message_id = out["Message-ID"]
    message.channel_status = "sent"
    message.delivery_state = MessageDeliveryState.SENT
    message.delivery_error = None
    message.channel_metadata = {
        **(message.channel_metadata or {}),
        "source": "email",
        "subject": str(out["Subject"]),
        "message_id": out["Message-ID"],
        "to": [str(out["To"])],
    }
    conv = db.query(Conversation).filter_by(id=message.conversation_id, tenant_id=message.tenant_id).first()
    if conv is not None and not conv.first_response_at:
        conv.first_response_at = datetime.now(UTC).isoformat()
    db.commit()
    return out["Message-ID"]
