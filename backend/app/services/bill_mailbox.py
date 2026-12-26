"""Bills by email (plan Phase 3): the business connects a mailbox of its OWN (e.g. bills@theirdomain.com, set up at their
mail host, forwarded to by vendors or by the team) and HAIP reads it every 10 minutes. HAIP issues no mail address.

Each PDF / JPG / PNG attachment of a new mail becomes a DRAFT bill (``account_expenses.bill_state = "draft"``, not
counted anywhere) with the file kept as its receipt; HAIP then reads the file (services/bill_receipts.py) and fills the
vendor, number, dates, total and GST, and links the vendor by GSTIN or exact name. A person checks it on Bills ›
Drafts and confirms it (counted, or sent for approval). Mail without such a file is ignored; nothing is ever sent.

Integration kind ``email_bills`` (password Fernet-encrypted, never returned); IMAP only (port 993, host SSRF-checked:
the email channel's helpers). Only mail that arrives after connecting is read (UIDNEXT); a renumbered mailbox
(UIDVALIDITY change) restarts from now. Dedupe = ``source_ref`` "mail:<sha of Message-ID>#<n>".
"""

from __future__ import annotations

import email
import hashlib
import uuid
from datetime import UTC, date, datetime
from email.utils import parseaddr, parsedate_to_datetime

import structlog
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import append_audit
from app.core.encryption import decrypt_credentials, encrypt_credentials
from app.models.account_expense import AccountExpense
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.services import email_channel as ec

log = structlog.get_logger()
KIND = "email_bills"
MAX_FILES = 5
MAX_BYTES = 10 * 1024 * 1024
_TYPES = {"application/pdf": "pdf", "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png"}
_MAGIC = {"pdf": (b"%PDF",), "jpg": (b"\xff\xd8\xff",), "png": (b"\x89PNG",)}


def get(db: Session, tenant_id: str) -> Integration | None:
    return db.query(Integration).filter_by(tenant_id=tenant_id, kind=KIND).first()


def view(row: Integration | None) -> dict:
    if row is None or row.status == "disconnected":
        return {"connected": False}
    cfg = row.config or {}
    return {
        "connected": True,
        "status": row.status,
        "address": cfg.get("address"),
        "imap_host": cfg.get("imap_host"),
        "last_checked": row.last_health_at,
        "last_error": cfg.get("last_error"),
        "bills_made": int(cfg.get("bills_made") or 0),
    }


def connect(db: Session, tenant: Tenant, user_id: str, body) -> Integration:
    cfg = {
        "address": body.address,
        "imap_host": (body.imap_host or ec.GODADDY["imap_host"]).strip().lower(),
        "imap_port": int(body.imap_port or ec.GODADDY["imap_port"]),
    }
    conn = ec._imap(cfg, body.password)
    try:
        validity, uidnext = ec._uid_status(conn)
    finally:
        ec._close_imap(conn)
    row = get(db, tenant.id)
    if row is None:
        row = Integration(id=str(uuid.uuid4()), tenant_id=tenant.id, kind=KIND)
        db.add(row)
    row.credentials_kms_blob = encrypt_credentials({"password": body.password})
    row.config = {**cfg, "uidvalidity": validity, "last_uid": uidnext - 1, "connected_by": user_id, "bills_made": 0}
    row.status = "active"
    row.installed_at = row.last_health_at = datetime.now(UTC).isoformat()
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=user_id, action="accounts.bill_mailbox_connected", target_type="integration",
        target_id=row.id, payload={"imap_host": cfg["imap_host"]},
    )
    return row


def disconnect(db: Session, tenant: Tenant, user_id: str) -> bool:
    row = get(db, tenant.id)
    if row is None or row.status == "disconnected":
        return False
    row.status = "disconnected"
    row.credentials_kms_blob = None
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=user_id, action="accounts.bill_mailbox_disconnected",
        target_type="integration", target_id=row.id, payload={},
    )
    return True


def _save(row: Integration, **changes) -> None:
    row.config = {**(row.config or {}), **changes}
    flag_modified(row, "config")


def poll(db: Session, row: Integration) -> list[str]:
    """Read mail since the last check; returns the draft bill ids made (the caller queues their reads)."""
    cfg = row.config or {}
    password = decrypt_credentials(row.credentials_kms_blob).get("password", "")
    try:
        conn = ec._imap(cfg, password)
    except ec.EmailChannelError as exc:
        row.status = "error"
        _save(row, last_error=str(exc))
        db.commit()
        log.warning("bill_mailbox_poll_failed", tenant_id=row.tenant_id, error=type(exc).__name__)
        return []
    made: list[str] = []
    try:
        validity, uidnext = ec._uid_status(conn)
        last_uid = int(cfg.get("last_uid") or 0)
        if validity != cfg.get("uidvalidity"):
            last_uid = uidnext - 1
        conn.select("INBOX", readonly=True)
        typ, data = conn.uid("search", None, f"UID {last_uid + 1}:*")
        uids = sorted(int(u) for u in (data[0] or b"").split() if int(u) > last_uid) if typ == "OK" else []
        for uid in uids[: ec.MAX_PER_POLL]:
            typ, parts = conn.uid("fetch", str(uid), "(BODY.PEEK[])")
            raw = next((p[1] for p in parts or [] if isinstance(p, tuple)), None) if typ == "OK" else None
            if raw:
                made += ingest(db, row, raw)
            last_uid = uid
        row.status = "active"
        row.last_health_at = datetime.now(UTC).isoformat()
        _save(row, uidvalidity=validity, last_uid=last_uid, last_error=None,
              bills_made=int((row.config or {}).get("bills_made") or 0) + len(made))
        db.commit()
    finally:
        ec._close_imap(conn)
    if made:
        log.info("bill_mailbox_drafts", tenant_id=row.tenant_id, count=len(made))
    return made


def _files(msg) -> list[tuple[str, bytes, str]]:
    out = []
    for part in msg.walk():
        if part.is_multipart():
            continue
        ctype = (part.get_content_type() or "").lower()
        name = part.get_filename() or ""
        ext = _TYPES.get(ctype)
        if ext is None and name.lower().endswith(".pdf"):
            ext, ctype = "pdf", "application/pdf"
        if ext is None:
            continue
        data = part.get_payload(decode=True) or b""
        if not data or len(data) > MAX_BYTES or not any(data.startswith(m) for m in _MAGIC[ext]):
            continue
        if ext != "pdf" and len(data) < 8 * 1024:  # logos and signatures, not bills
            continue
        out.append((ext, data, ctype))
        if len(out) >= MAX_FILES:
            break
    return out


def ingest(db: Session, row: Integration, raw: bytes, today: date | None = None) -> list[str]:
    from app.services import media_storage

    msg = email.message_from_bytes(raw)
    sender_name, sender = parseaddr(msg.get("From") or "")
    if sender.lower() == ((row.config or {}).get("address") or "").lower():
        return []
    mid = (msg.get("Message-ID") or "").strip() or hashlib.sha256(raw).hexdigest()
    base = "mail:" + hashlib.sha256(mid.encode()).hexdigest()[:40]
    try:
        sent = parsedate_to_datetime(msg.get("Date")).date() if msg.get("Date") else None
    except (TypeError, ValueError):
        sent = None
    day = min(sent or date.today(), today or date.today())
    subject = " ".join((msg.get("Subject") or "").split())[:200]
    made = []
    for n, (ext, data, ctype) in enumerate(_files(msg)):
        ref = f"{base}#{n}"
        if db.query(AccountExpense.id).filter(AccountExpense.tenant_id == row.tenant_id, AccountExpense.source_ref == ref).first():
            continue
        key = media_storage.upload_bill_receipt(row.tenant_id, uuid.uuid4().hex, data, ctype, ext)
        e = AccountExpense(
            tenant_id=row.tenant_id, label=subject or f"Bill from {sender_name or sender}"[:200], category="other",
            amount=0, spent_on=day, repeats="none", vendor=(sender_name or sender or None) and (sender_name or sender)[:120],
            settle="owed", receipt_key=key, bill_state="draft", source_ref=ref,
            note=f"From the bills mailbox: {sender}"[:1000],
        )
        db.add(e)
        db.flush()
        made.append(e.id)
    return made


def apply_read(db: Session, tenant: Tenant, e: AccountExpense, fields: dict) -> None:
    """Fill a draft from HAIP's read of its file (only what the person has not changed; it stays a draft)."""
    from app.models.payables import MoneyParty

    if e.bill_state != "draft":
        return
    if fields.get("amount"):
        e.amount = fields["amount"]
        e.receipt_amount = fields["amount"]
    if fields.get("gst_amount") is not None:
        e.gst_amount = fields["gst_amount"]
    if fields.get("bill_date"):
        try:
            d = date.fromisoformat(fields["bill_date"])
            if d <= date.today():
                e.spent_on = d
        except ValueError:
            pass
    if fields.get("due_on"):
        try:
            e.due_on = date.fromisoformat(fields["due_on"])
        except ValueError:
            pass
    e.bill_number = fields.get("bill_number") or e.bill_number
    e.category = fields.get("category") or e.category
    if fields.get("label"):
        e.label = fields["label"][:200]
    q = db.query(MoneyParty).filter(MoneyParty.tenant_id == tenant.id, MoneyParty.is_vendor.is_(True), MoneyParty.is_active.is_(True))
    party = q.filter(MoneyParty.gstin == fields["gstin"]).first() if fields.get("gstin") else None
    if party is None and fields.get("vendor"):
        party = next((p for p in q if p.name.strip().lower() == fields["vendor"].strip().lower()), None)
    if party is not None:
        e.party_id, e.vendor = party.id, party.name
    elif fields.get("vendor"):
        e.vendor = fields["vendor"][:120]
    db.flush()
