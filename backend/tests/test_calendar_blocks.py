"""Blocking dates from the calendar (maintenance, owner use, held for someone, other) and removing the block again.
Only a hand-made block can be removed: a synced calendar's hold and an open defect's block belong to their source."""
from datetime import timedelta

import pytest

from app.models.audit_event import AuditEvent
from app.models.ops_fleet import OpsDefect
from app.models.property import BlockedDate, Stay
from app.models.user import UserRole
from app.services import date_presets
from tests.conftest import seed_capabilities
from tests.test_calendar_holds import _user
from tests.test_ical_feeds import _prop, _tenant

pytestmark = pytest.mark.usefixtures("capabilities_seeded")

API = "/api/v1/calendar/blocked-dates"
FROM = date_presets.today_ist() + timedelta(days=30)
TO = FROM + timedelta(days=3)


@pytest.fixture()
def c(db, tenant_and_user):
    tid = tenant_and_user["tenant"].id
    return {"tid": tid, "prop": _prop(db, tid, "Unit One"), "h": _user(db, tid, UserRole.RESERVATIONS)}


def _body(c, **over):
    return {"property_id": c["prop"].id, "blocked_from": FROM.isoformat(), "blocked_to": TO.isoformat(),
            "reason": "held", "notes": "For Priya", **over}


def test_block_then_remove(client, db, c):
    r = client.post(API, json=_body(c), headers=c["h"])
    assert r.status_code == 200, r.text
    bid = r.json()["id"]
    grid = client.get(f"/api/v1/calendar?from_date={FROM}&to_date={TO}", headers=c["h"]).json()
    [b] = grid["properties"][0]["blocks"]
    assert (b["reason"], b["notes"], b["removable"]) == ("held", "For Priya", True)

    assert client.delete(f"{API}/{bid}", headers=c["h"]).status_code == 200
    assert db.get(BlockedDate, bid).is_active is False
    assert client.delete(f"{API}/{bid}", headers=c["h"]).status_code == 404
    actions = {a.action for a in db.query(AuditEvent).filter_by(tenant_id=c["tid"])}
    assert {"calendar.dates_blocked", "calendar.dates_unblocked"} <= actions


def test_refused_over_a_booking_and_on_bad_dates(client, db, c):
    from app.models.guest import Guest
    g = Guest(tenant_id=c["tid"], name="Manisha")
    db.add(g)
    db.flush()
    db.add(Stay(tenant_id=c["tid"], guest_id=g.id, property_id=c["prop"].id, check_in=FROM, check_out=TO, status="confirmed"))
    db.commit()
    r = client.post(API, json=_body(c), headers=c["h"])
    assert r.status_code == 409 and "Manisha" in r.json()["detail"]
    assert client.post(API, json=_body(c, blocked_to=FROM.isoformat()), headers=c["h"]).status_code == 422
    assert client.post(API, json=_body(c, reason="whatever"), headers=c["h"]).status_code == 422
    assert db.query(BlockedDate).count() == 0


def test_synced_and_defect_blocks_stay(client, db, c):
    synced = BlockedDate(tenant_id=c["tid"], property_id=c["prop"].id, blocked_from=FROM.isoformat(),
                         blocked_to=TO.isoformat(), reason="offline_booking", notes="ical:feed:uid", is_active=True)
    broken = BlockedDate(tenant_id=c["tid"], property_id=c["prop"].id, blocked_from=FROM.isoformat(),
                         blocked_to=TO.isoformat(), reason="maintenance", notes="Defect: brakes", is_active=True)
    db.add_all([synced, broken])
    db.flush()
    db.add(OpsDefect(tenant_id=c["tid"], property_id=c["prop"].id, title="brakes", severity="critical", status="open",
                     block_id=broken.id))
    db.commit()
    for b in (synced, broken):
        assert client.delete(f"{API}/{b.id}", headers=c["h"]).status_code == 409


def test_wrong_role_and_other_workspace(client, db, c):
    foh = _user(db, c["tid"], UserRole.FOH)
    assert client.post(API, json=_body(c), headers=foh).status_code == 403
    bid = client.post(API, json=_body(c), headers=c["h"]).json()["id"]
    assert client.delete(f"{API}/{bid}", headers=foh).status_code == 403
    other = _tenant(db)
    seed_capabilities(db, other)
    theirs = _user(db, other, UserRole.OWNER)
    assert client.delete(f"{API}/{bid}", headers=theirs).status_code == 404
    assert client.post(API, json=_body(c), headers=theirs).status_code == 404
