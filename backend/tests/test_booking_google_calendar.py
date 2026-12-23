"""HAIP's calendar -> the workspace's Google Calendar: what is written, that no phone number or amount goes, edits and
cancellations carry over, and who may connect it."""
import json
from unittest.mock import patch

import httpx
import pytest

from app.core.config import settings
from app.models.property import BlockedDate
from app.models.tenant import Tenant
from app.services import booking_google_calendar as gcal
from tests.test_booking_compose import API, CI, body, caravan, quiet  # noqa: F401  (fixtures)
from tests.test_booking_holds import make, push  # noqa: F401
from tests.test_increment1_defect_specs import _h
from tests.test_quote_calculator_api import lead, w  # noqa: F401  (fixture)


class Google:
    """A stand-in for Google: remembers what each event id holds now."""

    def __init__(self):
        self.events, self.calls, self.fail = {}, [], None

    def __call__(self, request):
        self.calls.append((request.method, request.url.path))
        if request.url.host == "oauth2.googleapis.com":
            return httpx.Response(200, json={"access_token": "a", "refresh_token": "r", "expires_in": 3600})
        if self.fail:
            return httpx.Response(self.fail, json={})
        sent = json.loads(request.content) if request.content else {}
        if request.url.path.endswith("/calendars"):
            return httpx.Response(200, json={"id": "cal1@group.calendar.google.com"})
        if request.method == "POST":
            if sent["id"] in self.events:
                return httpx.Response(409, json={})
            self.events[sent["id"]] = sent
        elif request.method == "PUT":
            self.events[request.url.path.rsplit("/", 1)[1]] = sent
        elif request.method == "DELETE":
            self.events.pop(request.url.path.rsplit("/", 1)[1], None)
        return httpx.Response(200, json={})


@pytest.fixture
def google(monkeypatch):
    for k in ("GOOGLE_BUSINESS_CLIENT_ID", "GOOGLE_BUSINESS_CLIENT_SECRET"):
        monkeypatch.setattr(settings, k, "x")
    monkeypatch.setattr(settings, "API_BASE_URL", "http://api.test")
    fake = Google()
    return fake, httpx.Client(transport=httpx.MockTransport(fake))


def connect(db, w, http):
    with patch("app.services.marketing_channel_connections._take", return_value={"tenant_id": w.t.id, "user_id": w.res.id}):
        gcal.finish(db, "code", "state", http=http)
    db.commit()


def sync(db, w, http):
    out = gcal.sync(db, db.get(Tenant, w.t.id), http=http)
    db.expire_all()
    return out


def test_bookings_and_blocks_go_without_phone_or_money_and_changes_carry_over(client, db, w, google):
    fake, http = google
    stay, _ = make(client, db, w)
    db.add(BlockedDate(tenant_id=w.t.id, property_id=stay.property_id, blocked_from="2027-03-01", blocked_to="2027-03-03",
                       reason="maintenance", notes="AC repair, call 9886012345"))
    db.commit()
    connect(db, w, http)
    assert sync(db, w, http) == {"connected": True, "written": 2, "removed": 0, "error": None}
    summaries = sorted(e["summary"] for e in fake.events.values())
    assert any("Priya Nair" in s for s in summaries) and any(s.endswith("Maintenance") for s in summaries)
    sent = json.dumps(list(fake.events.values()))
    assert "98860" not in sent and "₹" not in sent and "AC repair" not in sent and str(int(stay.total_amount)) not in sent

    assert sync(db, w, http)["written"] == 0                       # nothing changed, nothing written
    stay.status = "cancelled"
    db.commit()
    assert sync(db, w, http)["removed"] == 1
    assert [e["summary"] for e in fake.events.values()] == [s for s in summaries if s.endswith("Maintenance")]
    stay.status = "confirmed"                                      # back again: same id, rewritten not duplicated
    db.commit()
    assert sync(db, w, http)["written"] == 1 and len(fake.events) == 2


def test_unpaid_hold_says_so(client, db, w, google):
    fake, http = google
    make(client, db, w, hold_hours=24)
    connect(db, w, http)
    sync(db, w, http)
    assert [e["summary"].startswith("Hold: ") for e in fake.events.values()] == [True]


def test_google_refusing_is_shown_and_nothing_is_lost(client, db, w, google):
    fake, http = google
    make(client, db, w)
    connect(db, w, http)
    fake.fail = 403
    assert "connect again" in sync(db, w, http)["error"]
    assert gcal.status(db, w.t.id)["error"]
    fake.fail = None
    assert sync(db, w, http)["written"] == 1 and gcal.status(db, w.t.id)["error"] is None


def test_only_owner_or_manager_and_each_workspace_sees_its_own(client, db, w, google):
    _, http = google
    connect(db, w, http)
    seen = client.get("/api/v1/calendar/google", headers=_h(w.owner))
    assert seen.status_code == 200 and seen.json()["connected"] is True
    assert client.get("/api/v1/calendar/google", headers=_h(w.res)).status_code == 403
    assert client.delete("/api/v1/calendar/google", headers=_h(w.res)).status_code == 403
    assert gcal.status(db, "another-tenant")["connected"] is False
    assert gcal.disconnect(db, "another-tenant", w.res.id) == {"disconnected": False}
    assert gcal.disconnect(db, w.t.id, w.res.id) == {"disconnected": True}
