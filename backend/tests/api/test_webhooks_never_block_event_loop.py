"""Meta webhooks are async handlers: their DB lookups must run in the thread pool, never on the event loop.

11 Dec 2026: the Instagram webhook queried the DB on the event loop. When the pool (3 + 2) was busy it waited up to 30 s for a
connection with the loop frozen, so finished requests could not hand their connections back, every request timed out and the
portal showed 504 until the API was restarted (and Meta's retries froze it again)."""
import asyncio
import json

from fastapi import HTTPException

from app.api.v1.endpoints import webhooks_whatsapp
from app.core import database
from app.core.config import settings


def _fake_session_factory(seen: list):
    def factory():
        try:
            asyncio.get_running_loop()
            seen.append("event_loop")
        except RuntimeError:
            seen.append("thread_pool")
        raise HTTPException(status_code=418, detail="stop here")
    return factory


def test_instagram_webhook_looks_up_secrets_off_the_event_loop(client, monkeypatch):
    seen: list = []
    monkeypatch.setattr(settings, "META_APP_SECRET", "x")
    monkeypatch.setattr(database, "SessionLocal", _fake_session_factory(seen))
    body = json.dumps({"object": "instagram", "entry": [{"id": "17841400000000000", "messaging": []}]})
    client.post("/api/v1/webhooks/instagram", content=body,
                headers={"Content-Type": "application/json", "X-Hub-Signature-256": "sha256=bad"})
    assert seen == ["thread_pool"]


def test_whatsapp_webhook_looks_up_the_tenant_off_the_event_loop(client, monkeypatch):
    seen: list = []
    monkeypatch.setattr(webhooks_whatsapp, "SessionLocal", _fake_session_factory(seen))
    body = json.dumps({"object": "whatsapp_business_account",
                       "entry": [{"id": "1", "changes": [{"value": {"metadata": {"phone_number_id": "123"}}}]}]})
    r = client.post("/api/v1/webhooks/whatsapp", content=body,
                    headers={"Content-Type": "application/json", "X-Hub-Signature-256": "sha256=bad"})
    assert r.status_code == 418
    assert seen == ["thread_pool"]
