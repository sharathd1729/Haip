"""sync_instagram_thread: a reply another tool sent to a commenter (no echo webhook) is read back from Meta and filed."""
import os
import uuid
from datetime import timezone
from unittest.mock import patch

from cryptography.fernet import Fernet

os.environ.setdefault("ENCRYPTION_KEY", Fernet.generate_key().decode())

from app.core.encryption import encrypt_credentials
from app.models.conversation import Message
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.workers.tasks import process_instagram_dm as mod


class _NoClose:
    def __init__(self, db):
        self._db = db

    def __getattr__(self, name):
        return getattr(self._db, name)

    def close(self):
        pass


def _setup(db, account="ig-biz-sync"):
    t = Tenant(id=str(uuid.uuid4()), name="T", slug=f"t-{uuid.uuid4().hex[:8]}", plan="growth")
    db.add(t)
    db.flush()
    db.add(Integration(id=str(uuid.uuid4()), tenant_id=t.id, kind="instagram", status="active",
                       credentials_kms_blob=encrypt_credentials({"access_token": "IGtok"}),
                       config={"instagram_business_account_id": account}))
    db.flush()
    return t


THREAD = [
    {"id": "mid-guest", "message": "Details please", "from": {"id": "user-1"}, "created_time": "2026-12-04T10:43:15+0000"},
    {"id": "mid-reply", "message": "Prices start from Rs.15,000", "from": {"id": "ig-biz-sync"},
     "created_time": "2026-12-04T10:43:18+0000"},
]


def test_files_only_the_business_messages_haip_lacks(db):
    from app.models.guest import Guest
    from app.models.guest_identity import GuestIdentity
    t = _setup(db)
    # The commenter is already a guest (the comment made them one); an echo never invents a person.
    g = Guest(id=str(uuid.uuid4()), tenant_id=t.id, name="Commenter")
    db.add(g)
    db.flush()
    db.add(GuestIdentity(id=str(uuid.uuid4()), tenant_id=t.id, guest_id=g.id, identity_type="instagram_user_id",
                         identity_value="user-1", source="instagram", confidence=0.70))
    db.flush()
    queued = []
    with patch.object(mod, "SessionLocal", return_value=_NoClose(db)), \
         patch("app.adapters.instagram.meta_graph.InstagramGraphAdapter.get_thread_with", return_value=THREAD), \
         patch.object(mod.process_instagram_echo, "delay", side_effect=queued.append):
        out = mod.sync_instagram_thread.run("ig-biz-sync", "user-1")
    assert out == {"status": "ok", "queued": 1}
    assert queued[0]["message_id"] == "mid-reply" and queued[0]["recipient_id"] == "user-1"
    assert queued[0]["timestamp"] == 1796380998000

    # The echo task files it at its real time; a second sync finds it and queues nothing.
    with patch.object(mod, "SessionLocal", return_value=_NoClose(db)):
        res = mod.process_instagram_echo.run(queued[0])
    assert res["status"] == "ok"
    msg = db.query(Message).filter_by(channel_message_id="mid-reply").one()
    assert msg.tenant_id == t.id and msg.direction.value.lower() == "outbound"
    sent = msg.created_at if msg.created_at.tzinfo else msg.created_at.replace(tzinfo=timezone.utc)
    assert sent.astimezone(timezone.utc).isoformat().startswith("2026-12-04T10:43:18")  # whatever the server's own zone
    queued.clear()
    with patch.object(mod, "SessionLocal", return_value=_NoClose(db)), \
         patch("app.adapters.instagram.meta_graph.InstagramGraphAdapter.get_thread_with", return_value=THREAD), \
         patch.object(mod.process_instagram_echo, "delay", side_effect=queued.append):
        assert mod.sync_instagram_thread.run("ig-biz-sync", "user-1")["queued"] == 0


def test_another_tenants_account_is_not_read(db):
    _setup(db, account="ig-biz-other")
    with patch.object(mod, "SessionLocal", return_value=_NoClose(db)), \
         patch("app.adapters.instagram.meta_graph.InstagramGraphAdapter.get_thread_with") as fetch:
        out = mod.sync_instagram_thread.run("ig-biz-unknown", "user-1")
    assert out["status"] == "skipped" and not fetch.called
