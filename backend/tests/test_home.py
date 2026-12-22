"""Home (GET /dashboard/home): one read built on the shared definitions; a salesperson sees only their own; another
workspace is never counted; money hidden without revenue.read."""

import uuid
from datetime import UTC, datetime, timedelta

from app.models.inquiry import InquirySource
from app.models.inquiry_360 import InquiryQuote
from app.models.user import UserRole
from tests.api.test_reports_leads import _headers, _lead, _tenant, _user

URL = "/api/v1/dashboard/home?preset=today"


def _seed(db):
    from app.models.guest import Guest

    t, other = _tenant(db), _tenant(db)
    owner, asha = _user(db, t.id, UserRole.OWNER, "Owner"), _user(db, t.id, UserRole.CONCIERGE, "Asha")
    now = datetime.now(UTC)
    mine = _lead(db, t.id, phone="+919845100001", source=InquirySource.WA_DIRECT, created_at=now)
    mine.assigned_to = asha.id
    theirs = _lead(db, t.id, phone="+919845100002", source=InquirySource.WA_DIRECT, created_at=now)
    elsewhere = _lead(db, other.id, phone="+919845100003", source=InquirySource.WA_DIRECT, created_at=now)
    for i in (mine, theirs, elsewhere):
        db.get(Guest, i.guest_id).lead_identified_at = now
    db.add(InquiryQuote(id=str(uuid.uuid4()), tenant_id=t.id, inquiry_id=mine.id, amount=64000, shared_at=now - timedelta(days=4)))
    db.commit()
    return t, other, owner, asha


def test_owner_sees_the_workspace_and_a_salesperson_their_own(client, db):
    _, _, owner, asha = _seed(db)
    o = client.get(URL, headers=_headers(owner))
    assert o.status_code == 200, o.text
    o = o.json()
    assert (o["scope"], o["summary"]["total"], o["summary"]["attended"]) == ("workspace", 2, 0)
    assert {a["name"] for a in o["attending"]} == {"Asha", "Nobody owns these"}
    assert o["booked"]["value"] == 0 and o["my_month"] is None
    a = client.get(URL, headers=_headers(asha)).json()
    assert (a["scope"], a["summary"]["total"], a["name"]) == ("own", 1, "Asha")
    assert a["quotes"]["count"] == 1 and a["quotes"]["median_days"] == 4
    assert a["my_month"]["leads"] == 1 and a["ads"] == [] and a["attending"] == []


def test_another_workspace_is_never_counted(client, db):
    _, other, _, _ = _seed(db)
    theirs = _user(db, other.id, UserRole.OWNER, "O2")
    db.commit()
    assert client.get(URL, headers=_headers(theirs)).json()["summary"]["total"] == 1
    assert client.get(URL).status_code in (401, 403)
