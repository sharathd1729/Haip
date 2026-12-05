"""Email Inbox channel (services/email_channel.py): connect a mailbox, bring new mail into the Inbox, reply from it.

The IMAP and SMTP servers are fakes; nothing leaves the test.
"""

import uuid
from email.message import EmailMessage

import pytest

from app.core.encryption import decrypt_credentials
from app.core.security import create_access_token
from app.models.audit_event import AuditEvent
from app.models.conversation import Conversation, Message, MessageDeliveryState
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import email_channel
from app.workers.tasks import email_channel as tasks
from tests.conftest import seed_capabilities

pytestmark = pytest.mark.usefixtures("capabilities_seeded")

ADDRESS = "hello@example-stays.in"
PASSWORD = "mailbox-test-password"


def _tid(tu):
    t = tu["tenant"]
    return t["id"] if isinstance(t, dict) else t.id


def _h(tu):
    return {"Authorization": f"Bearer {tu['access_token']}"}


class FakeImap:
    mailbox: dict = {}  # uid -> raw bytes
    uidvalidity = 7
    password = PASSWORD
    appended: list = []

    def __init__(self, host, port, ssl_context=None, timeout=None):
        self.host = host

    def login(self, user, password):
        if password != FakeImap.password:
            import imaplib

            raise imaplib.IMAP4.error("AUTHENTICATIONFAILED")

    def status(self, box, what):
        nxt = max(FakeImap.mailbox, default=0) + 1
        return "OK", [f"INBOX (UIDVALIDITY {FakeImap.uidvalidity} UIDNEXT {nxt})".encode()]

    def select(self, box, readonly=False):
        return "OK", [b"1"]

    def uid(self, cmd, *args):
        if cmd == "search":
            lo = int(args[1].split()[1].split(":")[0])
            return "OK", [" ".join(str(u) for u in sorted(FakeImap.mailbox) if u >= lo).encode()]
        if cmd == "fetch":
            return "OK", [(b"1 (BODY[] {n}", FakeImap.mailbox[int(args[0])]), b")"]
        raise AssertionError(cmd)

    def list(self):
        return "OK", [b'(\\HasNoChildren) "/" "INBOX"', b'(\\HasNoChildren \\Sent) "/" "Sent Items"']

    def append(self, folder, flags, when, data):
        FakeImap.appended.append((folder, data))
        return "OK", [b""]

    def logout(self):
        pass


class FakeSmtp:
    sent: list = []

    def __init__(self, host, port, context=None, timeout=None):
        pass

    def login(self, user, password):
        if password != FakeImap.password:
            import smtplib

            raise smtplib.SMTPAuthenticationError(535, b"bad")

    def send_message(self, msg):
        FakeSmtp.sent.append(msg)

    def quit(self):
        pass

    def close(self):
        pass


def _resolve_to(monkeypatch, ip):
    """Every host the SSRF check resolves comes back as `ip` (only inside url_safety: Redis etc. keep real DNS)."""
    from types import SimpleNamespace

    fake = SimpleNamespace(getaddrinfo=lambda host, port: [(None, None, None, None, (ip, port))], gaierror=OSError)
    monkeypatch.setattr("app.core.url_safety.socket", fake)


@pytest.fixture(autouse=True)
def fakes(monkeypatch, db):
    FakeImap.mailbox, FakeImap.appended, FakeSmtp.sent, FakeImap.password = {}, [], [], PASSWORD
    monkeypatch.setattr(email_channel.imaplib, "IMAP4_SSL", FakeImap)
    monkeypatch.setattr(email_channel.smtplib, "SMTP_SSL", FakeSmtp)
    _resolve_to(monkeypatch, "93.184.216.34")
    monkeypatch.setattr(
        "app.services.media_storage.upload_media", lambda t, m, data, ct, ext="": f"{t}/email/{m}.{ext}"
    )
    monkeypatch.setattr("app.services.push_service.send_to_tenant", lambda **kw: None)
    # The tasks open their own session: give them the test's connection so they see (and roll back with) its rows.
    from sqlalchemy.orm import Session as SASession

    monkeypatch.setattr(tasks, "SessionLocal", lambda: SASession(bind=db.connection()))


def _mail(
    uid,
    *,
    frm="Asha Rao <asha@guestmail.com>",
    subject="Caravan for 3 nights",
    body="Is it free on 12 Jan?\n\nOn Mon, someone wrote:\n> old text",
    headers=None,
    attachment=None,
    msg_id=None,
):
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = frm, ADDRESS, subject
    m["Message-ID"] = msg_id or f"<m{uid}-{uuid.uuid4().hex[:6]}@guestmail.com>"
    m["Date"] = "Wed, 03 Dec 2026 10:00:00 +0530"
    for k, v in (headers or {}).items():
        m[k] = v
    m.set_content(body)
    if attachment:
        m.add_attachment(b"%PDF-1.4 test", maintype="application", subtype="pdf", filename=attachment)
    FakeImap.mailbox[uid] = m.as_bytes()
    return m


def _connect(client, tu, **over):
    return client.post(
        "/api/v1/integrations/email/connect", json={"address": ADDRESS, "password": PASSWORD, **over}, headers=_h(tu)
    )


def _row(db, tu):
    return db.query(Integration).filter_by(tenant_id=_tid(tu), kind="email").one()


# ─── connect ────────────────────────────────────────────────────────────────


def test_connect_tests_the_mailbox_stores_the_password_encrypted_and_never_returns_it(client, db, tenant_and_user):
    _mail(1)  # already in the mailbox: not imported
    r = _connect(client, tenant_and_user)
    assert r.status_code == 200, r.text
    assert r.json()["connected"] is True and r.json()["address"] == ADDRESS and PASSWORD not in r.text
    row = _row(db, tenant_and_user)
    assert decrypt_credentials(row.credentials_kms_blob) == {"password": PASSWORD}
    assert (
        row.config["imap_host"] == "imap.secureserver.net"
        and row.config["smtp_port"] == 465
        and row.config["last_uid"] == 1
    )
    assert db.query(AuditEvent).filter_by(target_id=row.id, action="integration.email.connected").count() == 1
    assert PASSWORD not in client.get("/api/v1/integrations/email", headers=_h(tenant_and_user)).text


def test_wrong_password_is_a_clear_422_and_nothing_is_saved(client, db, tenant_and_user):
    r = _connect(client, tenant_and_user, password="nope")
    assert r.status_code == 422 and "refused" in r.json()["detail"]
    assert db.query(Integration).filter_by(tenant_id=_tid(tenant_and_user), kind="email").count() == 0


def test_private_hosts_and_plain_ports_are_refused(client, db, tenant_and_user, monkeypatch):
    _resolve_to(monkeypatch, "10.0.0.5")
    r = _connect(client, tenant_and_user, imap_host="redis.internal")
    assert r.status_code == 422 and "private" in r.json()["detail"]
    assert _connect(client, tenant_and_user, imap_port=143).status_code == 422


def test_staff_cannot_connect_and_another_workspace_sees_nothing(client, db, tenant_and_user):
    staff = User(
        id=str(uuid.uuid4()),
        tenant_id=_tid(tenant_and_user),
        name="FOH",
        email=f"{uuid.uuid4().hex[:6]}@t.com",
        hashed_password="x",
        role=UserRole.FOH,
        is_active=True,
    )
    other = Tenant(id=str(uuid.uuid4()), name="Other", slug=f"o-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add_all([staff, other])
    db.commit()
    owner2 = User(
        id=str(uuid.uuid4()),
        tenant_id=other.id,
        name="O2",
        email=f"{uuid.uuid4().hex[:6]}@t.com",
        hashed_password="x",
        role=UserRole.OWNER,
        is_active=True,
    )
    db.add(owner2)
    db.commit()
    seed_capabilities(db, other.id)

    def tok(u):
        return {
            "Authorization": f"Bearer {create_access_token({'sub': u.id, 'tenant_id': u.tenant_id, 'role': u.role.value})}"
        }

    assert (
        client.post(
            "/api/v1/integrations/email/connect", json={"address": ADDRESS, "password": PASSWORD}, headers=tok(staff)
        ).status_code
        == 403
    )
    assert _connect(client, tenant_and_user).status_code == 200
    assert client.get("/api/v1/integrations/email", headers=tok(owner2)).json()["connected"] is False
    assert client.post("/api/v1/integrations/email/disconnect", headers=tok(owner2)).status_code == 404


# ─── receiving ──────────────────────────────────────────────────────────────


def test_new_mail_becomes_an_inbox_thread_matched_by_email_and_is_never_imported_twice(client, db, tenant_and_user):
    _connect(client, tenant_and_user)
    _mail(1, attachment="itinerary.pdf")
    _mail(2, subject="Re: Caravan for 3 nights", body="Also, do you allow pets?")
    assert tasks.poll_tenant.run(_tid(tenant_and_user)) == 2
    assert tasks.poll_tenant.run(_tid(tenant_and_user)) == 0  # nothing new, nothing doubled

    guest = db.query(Guest).filter_by(tenant_id=_tid(tenant_and_user), email="asha@guestmail.com").one()
    conv = db.query(Conversation).filter_by(tenant_id=_tid(tenant_and_user), guest_id=guest.id).one()
    assert conv.channel.value == "email" and conv.ai_mode == "off"
    first, second = sorted(
        db.query(Message).filter_by(conversation_id=conv.id).all(), key=lambda m: m.channel_metadata["subject"]
    )
    assert first.body == "Is it free on 12 Jan?" and first.channel_metadata["subject"] == "Caravan for 3 nights"
    assert first.media_type == "document" and first.channel_metadata["attachments"][0]["filename"] == "itinerary.pdf"
    assert second.body == "Also, do you allow pets?"
    assert _row(db, tenant_and_user).config["last_uid"] == 2
    # An email alone is not a lead: no phone, no lead card.
    assert guest.lead_identified_at is None
    assert db.query(Inquiry).filter_by(tenant_id=_tid(tenant_and_user), guest_id=guest.id).count() == 0


@pytest.mark.parametrize(
    "frm, headers",
    [
        ("News <news@brand.com>", {"List-Unsubscribe": "<mailto:u@brand.com>"}),
        ("Asha <asha@guestmail.com>", {"Auto-Submitted": "auto-replied"}),
        ("Bank <no-reply@bank.com>", {}),
        (f"Us <{ADDRESS}>", {}),
    ],
)
def test_newsletters_auto_replies_noreply_and_our_own_mail_are_skipped(client, db, tenant_and_user, frm, headers):
    _connect(client, tenant_and_user)
    _mail(1, frm=frm, headers=headers)
    assert tasks.poll_tenant.run(_tid(tenant_and_user)) == 0
    assert db.query(Message).filter_by(tenant_id=_tid(tenant_and_user), channel="email").count() == 0
    assert _row(db, tenant_and_user).config["last_uid"] == 1  # looked at once, never again


def test_a_changed_password_marks_the_mailbox_in_error_with_the_reason(client, db, tenant_and_user):
    _connect(client, tenant_and_user)
    FakeImap.password = "changed-on-godaddy"
    assert tasks.poll_tenant.run(_tid(tenant_and_user)) == 0
    row = _row(db, tenant_and_user)
    assert row.status == "error" and "refused" in row.config["last_error"]
    assert client.get("/api/v1/integrations/email", headers=_h(tenant_and_user)).json()["last_error"]


# ─── replying ───────────────────────────────────────────────────────────────


def test_a_staff_reply_goes_out_threaded_from_the_mailbox_and_is_filed_in_sent(
    client, db, tenant_and_user, monkeypatch
):
    _connect(client, tenant_and_user)
    original = _mail(1, msg_id="<first@guestmail.com>")
    tasks.poll_tenant.run(_tid(tenant_and_user))
    conv = db.query(Conversation).filter_by(tenant_id=_tid(tenant_and_user), channel="email").one()
    # The Inbox lets a person reply (can_send), but email never gets AI replies.
    detail = client.get(f"/api/v1/conversations/{conv.id}", headers=_h(tenant_and_user)).json()
    assert detail["can_send"] is True and detail["guest_channels"] == ["email"]
    from app.services import ai_mode_service

    assert ai_mode_service.can_send(conv) is False

    queued = []
    monkeypatch.setattr(tasks.send_email, "delay", lambda **kw: queued.append(kw))
    r = client.post(
        f"/api/v1/conversations/{conv.id}/messages", json={"body": "Yes, 12 Jan is free."}, headers=_h(tenant_and_user)
    )
    assert r.status_code == 201, r.text
    assert queued == [{"message_id": r.json()["id"], "tenant_id": _tid(tenant_and_user)}]

    assert tasks.send_email.run(message_id=r.json()["id"], tenant_id=_tid(tenant_and_user))["status"] == "sent"
    [out] = FakeSmtp.sent
    assert out["To"] == "asha@guestmail.com" and ADDRESS in out["From"]
    assert out["Subject"] == "Re: Caravan for 3 nights" and out["In-Reply-To"] == original["Message-ID"]
    assert out.get_content().strip() == "Yes, 12 Jan is free."
    assert [f for f, _ in FakeImap.appended] == ['"Sent Items"']  # the folder the server flags \Sent, quoted
    msg = db.query(Message).filter_by(id=r.json()["id"]).one()
    assert msg.delivery_state == MessageDeliveryState.SENT and msg.channel_message_id == out["Message-ID"]
    # Sending again (a retried task) never sends twice.
    assert tasks.send_email.run(message_id=msg.id, tenant_id=_tid(tenant_and_user))["status"] == "already_sent"
    assert len(FakeSmtp.sent) == 1


def test_a_reply_after_disconnecting_fails_with_a_reason_instead_of_hanging(client, db, tenant_and_user, monkeypatch):
    _connect(client, tenant_and_user)
    _mail(1)
    tasks.poll_tenant.run(_tid(tenant_and_user))
    conv = db.query(Conversation).filter_by(tenant_id=_tid(tenant_and_user), channel="email").one()
    monkeypatch.setattr(tasks.send_email, "delay", lambda **kw: None)
    r = client.post(f"/api/v1/conversations/{conv.id}/messages", json={"body": "Hi"}, headers=_h(tenant_and_user))
    assert client.post("/api/v1/integrations/email/disconnect", headers=_h(tenant_and_user)).status_code == 200
    assert tasks.send_email.run(message_id=r.json()["id"], tenant_id=_tid(tenant_and_user))["status"] == "failed"
    msg = db.query(Message).filter_by(id=r.json()["id"]).one()
    assert msg.delivery_state == MessageDeliveryState.FAILED and "isn't connected" in msg.delivery_error
    assert FakeSmtp.sent == [] and _row(db, tenant_and_user).credentials_kms_blob is None
