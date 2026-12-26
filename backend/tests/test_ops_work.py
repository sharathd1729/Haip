"""Operations > Jobs, Checklists and Reviews, and the lists a staff member gets on their phone (services/ops_work.py)."""

from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest

from app.models.ops_files import OpsJob, OpsJobItem
from app.models.user import UserRole
from app.services import staff_app
from app.services.booking_agenda_service import tenant_today
from tests.conftest import seed_capabilities
from tests.ops_helpers import prop, staff
from tests.test_increment1_defect_specs import _h, _user
from tests.test_ops_files import _tenant

API = "/api/v1/ops"


@pytest.fixture()
def w(db):
    t = _tenant(db)
    p, cleaner, other = prop(db, t.id, "Van 1"), staff(db, t.id, "Manju Swamy", "housekeeping"), staff(db, t.id, "Ravi Gowda", "maintenance")
    seed_capabilities(db, t.id)
    o, m = _h(_user(db, t.id, UserRole.OWNER)), _h(_user(db, t.id, UserRole.MARKETING))
    day = tenant_today(db, t.id)
    with (
        patch("app.api.v1.endpoints.ops_work.queue_list_given") as told,
        patch("app.api.v1.endpoints.ops_work.queue_delivery") as alerted,
        patch("app.api.v1.endpoints.ops.queue_delivery", create=True),
    ):
        yield type("W", (), dict(t=t, p=p, cleaner=cleaner, other=other, o=o, m=m, day=day, told=told, alerted=alerted))()


def _plan(client, w, kind="daily", **k):
    body = {"kind": kind, "property_id": w.p.id, "staff_id": w.cleaner.id, "day": w.day.isoformat(), "time": "17:00", **k}
    return client.post(f"{API}/jobs", headers=w.o, json=body)


def test_a_round_is_planned_ticked_and_finished(client, db, w):
    job = _plan(client, w).json()
    assert job["phase"] == "during" and job["helper"]["name"] == "Manju Swamy" and job["total"] > 0
    w.told.assert_called_once_with(w.t.id, job["id"], w.cleaner.id)
    assert _plan(client, w).status_code == 409  # the same round twice
    must = [i for i in job["items"] if i["critical"]]
    assert must and client.post(f"{API}/jobs/{job['id']}/done", headers=w.o).status_code == 409
    red = client.put(f"{API}/jobs/{job['id']}/items/{must[0]['key']}", headers=w.o, json={"status": "red", "note": "Broken"}).json()
    assert red["problems"] == 1
    for i in job["items"]:
        assert client.put(f"{API}/jobs/{job['id']}/items/{i['key']}", headers=w.o, json={"status": "green"}).status_code == 200
    assert client.post(f"{API}/jobs/{job['id']}/done", headers=w.o).json()["status"] == "done"
    got = client.get(f"{API}/work", headers=w.o).json()
    assert [(j["id"], j["status"]) for j in got["jobs"]] == [(job["id"], "done")]


def test_giving_changing_and_removing(client, db, w):
    job = _plan(client, w, "cleaning", staff_id=None).json()
    assert job["helper"] is None and job["items"] == []
    assert client.post(f"{API}/jobs/{job['id']}/give", headers=w.o, json={"staff_id": w.other.id}).json()["helper"]["name"] == "Ravi Gowda"
    assert client.post(f"{API}/jobs/{job['id']}/give", headers=w.o, json={"staff_id": None}).json()["helper"] is None
    assert client.delete(f"{API}/jobs/{job['id']}", headers=w.o).json()["status"] == "cancelled"
    assert client.get(f"{API}/work", headers=w.o).json()["jobs"] == []
    assert _plan(client, w, day=(w.day - timedelta(days=1)).isoformat()).status_code == 422


def test_a_ticket_is_raised_and_given(client, db, w):
    made = client.post(f"{API}/items", headers=w.o, json={"title": "Tap drips", "kind": "manual", "severity": "normal", "duty": "maintenance", "property_id": w.p.id})
    assert made.status_code in (200, 201), made.text
    [t] = client.get(f"{API}/work", headers=w.o).json()["tickets"]
    assert t["title"] == "Tap drips" and t["stage"] == "new" and t["unit"] == "Van 1"
    assert client.post(f"{API}/items/{t['id']}/give", headers=w.o, json={"staff_id": w.other.id}).status_code == 200
    assert client.get(f"{API}/work", headers=w.o).json()["tickets"][0]["helper"]["name"] == "Ravi Gowda"
    w.alerted.assert_called_once()


def test_wrong_role_and_another_workspace_are_refused(client, db, w):
    job = _plan(client, w).json()
    for r in (client.get(f"{API}/work", headers=w.m), client.get(f"{API}/reviews", headers=w.m), client.post(f"{API}/jobs/{job['id']}/done", headers=w.m)):
        assert r.status_code == 403
    b = _tenant(db)
    seed_capabilities(db, b.id)
    theirs, stranger = _h(_user(db, b.id, UserRole.OWNER)), staff(db, b.id, "Someone")
    assert client.get(f"{API}/jobs/{job['id']}", headers=theirs).status_code == 404
    assert client.post(f"{API}/jobs/{job['id']}/give", headers=theirs, json={"staff_id": stranger.id}).status_code == 404
    assert client.get(f"{API}/work", headers=theirs).json()["jobs"] == []
    assert _plan(client, w, staff_id=stranger.id, time="18:00").status_code == 404
    out = client.post(f"{API}/jobs", headers=theirs, json={"kind": "daily", "property_id": w.p.id, "day": w.day.isoformat(), "time": "17:00"})
    assert out.status_code == 422


def test_the_person_ticks_their_own_list_on_their_phone(client, db, w):
    job = _plan(client, w).json()
    mine, not_mine = (f"/api/v1/public/team/{staff_app.url_for(db, s).rsplit('/', 1)[-1]}" for s in (w.cleaner, w.other))
    db.commit()
    [got] = client.get(mine).json()["lists"]
    assert got["id"] == job["id"] and got["file_id"] is None and got["done"] == 0
    assert client.get(not_mine).json()["lists"] == []
    line = f"lists/{job['id']}/items/{job['items'][0]['key']}"
    assert client.put(f"{not_mine}/{line}", json={"status": "green"}).status_code == 404
    assert client.put(f"{mine}/{line}", json={"status": "green"}).json()["lists"][0]["done"] == 1
    for i in job["items"][1:]:
        client.put(f"{mine}/lists/{job['id']}/items/{i['key']}", json={"status": "green"})
    assert client.post(f"{not_mine}/lists/{job['id']}/done").status_code == 404
    assert client.post(f"{mine}/lists/{job['id']}/done").json()["lists"][0]["status"] == "done"
    db.expire_all()
    assert db.get(OpsJob, job["id"]).completed_at is not None


def test_the_phone_alert_goes_to_the_person_who_has_it_now(client, db, w):
    from app.workers.tasks import ops_escalation as task

    job = _plan(client, w).json()
    with patch("app.services.push_service.send_to_tenant") as push, patch.object(task, "SessionLocal", return_value=db), patch.object(db, "close"):
        assert task.list_given(w.t.id, job["id"], w.cleaner.id) == {"told": True}
        assert push.call_args.kwargs["user_id"] == f"staff:{w.cleaner.id}"
        assert task.list_given(w.t.id, job["id"], w.other.id) == {"told": False}
    assert push.call_count == 1


def test_reviews_read_ratings_and_stay_in_the_workspace(client, db, w):
    from app.models.ops_files import OpsFile
    from app.services import guest_addons as ga
    from tests.test_ops_files import _stay

    s = _stay(db, w.t, w.p, start=-4, nights=2)
    db.add(OpsFile(tenant_id=w.t.id, stay_id=s.id, pack="caravan", state="returned")) if db.query(OpsFile).filter_by(stay_id=s.id).first() is None else None
    ga.ensure_link(db, s).rating = {"stars": 4, "words": "Good"}
    db.commit()
    r = client.get(f"{API}/reviews", headers=w.o).json()
    assert r["average"] == 4 and [(x["stars"], x["words"]) for x in r["left"]] == [(4, "Good")]
    b = _tenant(db)
    seed_capabilities(db, b.id)
    assert client.get(f"{API}/reviews", headers=_h(_user(db, b.id, UserRole.OWNER))).json()["left"] == []


def _phone(db, s):
    return f"/api/v1/public/team/{staff_app.url_for(db, s).rsplit('/', 1)[-1]}"


def test_a_problem_on_the_phone_becomes_an_issue_once(client, db, w):
    job = _plan(client, w).json()
    must = next(i for i in job["items"] if i["critical"])
    path = f"{_phone(db, w.cleaner)}/lists/{job['id']}/items/{must['key']}"
    db.commit()
    with patch("app.api.v1.endpoints.guest_app.queue_delivery"):
        for _ in range(2):
            assert client.put(path, json={"status": "red", "note": "Hot water is off"}).status_code == 200
        [t] = client.get(f"{API}/work", headers=w.o).json()["tickets"]
        assert t["title"] == "Hot water is off" and t["unit"] == "Van 1" and "Manju Swamy" in t["summary"]


def test_old_bookings_never_push_new_lists_out(client, db, w):
    from app.models.ops_files import OpsFile
    from tests.test_ops_files import _stay

    def booking(start, state, kind="readiness"):
        s = _stay(db, w.t, w.p, start=start, nights=2)
        db.query(OpsJob).filter(OpsJob.tenant_id == w.t.id, OpsJob.file_id.in_(db.query(OpsFile.id).filter_by(stay_id=s.id))).delete()
        db.query(OpsFile).filter_by(stay_id=s.id).delete()
        f = OpsFile(tenant_id=w.t.id, stay_id=s.id, pack="caravan_rv", state=state)
        db.add(f)
        db.flush()
        j = OpsJob(tenant_id=w.t.id, file_id=f.id, kind=kind, status="open")
        db.add(j)
        db.flush()
        return f, j

    old, _ = booking(-9, "closed")
    db.add_all([OpsJob(tenant_id=w.t.id, file_id=old.id, kind="daily", status="open") for _ in range(501)])
    booking(-4, "settling", "inspection")  # settled: its list cannot be ticked any more
    _, new = booking(1, "readiness")
    db.commit()
    assert [j["id"] for j in client.get(f"{API}/work", headers=w.o).json()["jobs"]] == [new.id]


def test_the_office_note_and_the_guests_surname_stay_private(client, db, w):
    from app.services import ops_escalation_service as esc
    from app.services import ops_requests as req

    item, _ = esc.create_item(db, w.t.id, title="Van 1: Towels", severity="normal", duty="housekeeping", property_id=w.p.id, source="guest_app")
    req.add_message(db, item, "guest", "Sample Guest", "Towels please")
    req.accept(db, item, staff_id=w.cleaner.id)
    db.commit()
    with patch("app.api.v1.endpoints.guest_app.queue"):
        r = client.post(f"{_phone(db, w.cleaner)}/jobs/{item.id}/fixed", data={"note": "Guest was rude"})
    assert r.status_code == 200, r.text
    assert [m["author"] for m in r.json()["messages"] if m["side"] == "guest"] == ["Sample"]
    db.refresh(item)
    assert [m["body"] for m in req.messages(db, item, True)] == ["Towels please"]
    assert "Guest was rude" in [m["body"] for m in req.messages(db, item, False)]


def test_the_live_board_reads_the_same_number_of_times_for_many_requests(client, db, w):
    from sqlalchemy import event

    from app.services import ops_escalation_service as esc
    from app.services import ops_requests as req

    def add(n):
        for k in range(n):
            esc.create_item(db, w.t.id, title=f"Van 1: Ask {k}", severity="normal", duty="housekeeping", property_id=w.p.id, source="guest_app")
        db.commit()

    def reads():
        db.expire_all()
        seen = []
        event.listen(db.get_bind(), "before_cursor_execute", lambda *a: seen.append(a[2]) if counting else None)
        got = req.board(db, w.t.id, w.day)
        return len(got["requests"]), len(seen)

    counting = True
    add(2)
    few, a = reads()
    add(12)
    many, b = reads()
    counting = False
    assert (few, many) == (2, 14) and b <= a * 2 + 4, (a, b)


def test_an_office_alert_opens_the_right_screen():
    from app.models.ops import OpsItem
    from app.services.ops_alert_sender import office_url

    assert office_url(OpsItem(id="x", source="guest_app")) == "/dashboard/ops/live/x"
    assert office_url(OpsItem(id="x", source="staff", source_ref="line:1:1")) == "/dashboard/ops/jobs"
    assert office_url(OpsItem(id="x", source="staff", source_ref="gao-paid:1")) == "/dashboard/ops/extras"


# ── Phase 1 Step 6: daily jobs, services, turnovers, found items, call list ──


def _inhouse(db, w, **k):
    from app.models.ops_files import OpsFile
    from tests.test_ops_files import _stay

    s = _stay(db, w.t, w.p, start=-1, nights=3, **k)
    f = OpsFile(tenant_id=w.t.id, stay_id=s.id, pack="caravan_rv", state="on_trip", details={"driver_staff_id": w.cleaner.id})
    db.add(f)
    db.flush()
    return s, f


def test_daily_jobs_follow_the_switch_and_never_double(db, w):
    from app.models.ops import OpsSettings
    from app.services import ops_jobs

    s, f = _inhouse(db, w)
    assert ops_jobs.spawn_daily_jobs(db, w.t.id, w.day) == 0  # no settings row: automatic work is off
    cfg = OpsSettings(tenant_id=w.t.id, auto_work_on=True, auto_work_from=w.day + timedelta(days=1))
    db.add(cfg)
    db.flush()
    assert ops_jobs.spawn_daily_jobs(db, w.t.id, w.day) == 0  # this stay arrived before the switch date
    cfg.auto_work_from = None
    assert ops_jobs.spawn_daily_jobs(db, w.t.id, w.day) == 1
    assert ops_jobs.spawn_daily_jobs(db, w.t.id, w.day) == 0
    [j] = db.query(OpsJob).filter_by(tenant_id=w.t.id, kind="daily").all()
    assert j.source_key == f"daily:{s.property_id}:{w.day.isoformat()}" and j.file_id == f.id and j.staff_id == w.cleaner.id
    assert j.title == "Daily check" and j.status == "open"
    assert ops_jobs.spawn_daily_jobs(db, w.t.id, w.day + timedelta(days=1)) == 1  # tomorrow is a new day
    j.status = "cancelled"
    db.flush()
    assert ops_jobs.spawn_daily_jobs(db, w.t.id, w.day) == 1 and j.status == "open"  # a cancelled one is reopened, not copied


def test_services_become_jobs_inside_the_lead_window_and_repeat(db, w):
    from app.models.ops_fleet import OpsService
    from app.services import ops_jobs

    _, f = _inhouse(db, w)
    f.details = {"start_odometer": 9600}
    soon = OpsService(tenant_id=w.t.id, property_id=w.p.id, name="Oil", due_on=w.day + timedelta(days=7), status="open", staff_id=w.other.id,
                      checklist=[{"label": "Drain"}], repeat_days=90)
    far = OpsService(tenant_id=w.t.id, property_id=w.p.id, name="Tyres", due_on=w.day + timedelta(days=8), status="open")
    by_km = OpsService(tenant_id=w.t.id, property_id=w.p.id, name="Brakes", due_km=10000, status="open")
    far_km = OpsService(tenant_id=w.t.id, property_id=w.p.id, name="Belt", due_km=10200, status="open")
    db.add_all([soon, far, by_km, far_km])
    db.flush()
    assert ops_jobs.spawn_due_services(db, w.t.id, w.day) == 2
    assert ops_jobs.spawn_due_services(db, w.t.id, w.day) == 0
    jobs = {j.title: j for j in db.query(OpsJob).filter_by(tenant_id=w.t.id, kind="service")}
    assert set(jobs) == {"Oil", "Brakes"} and jobs["Oil"].staff_id == w.other.id
    assert [i.label for i in db.query(OpsJobItem).filter_by(job_id=jobs["Oil"].id)] == ["Drain"]
    nxt = ops_jobs.reschedule_repeating_service(db, soon, done_on=w.day, done_km=None)
    assert nxt.status == "open" and nxt.due_on == w.day + timedelta(days=90) and nxt.name == "Oil" and nxt.staff_id == w.other.id
    assert ops_jobs.reschedule_repeating_service(db, far, done_on=w.day, done_km=None) is None
    assert ops_jobs.sync_tenant_jobs(db, w.t.id, w.day) == {"daily": 0, "services": 0}


def test_a_same_day_turnover_is_due_before_the_next_arrival_and_otherwise_next_morning(db, w):
    from app.services import ops_switch, roster_service
    from tests.test_ops_files import _stay

    a, f = _inhouse(db, w)
    b = _stay(db, w.t, w.p, start=2, nights=2)  # arrives the day A leaves
    assert b.check_in == a.check_out
    b.check_in_time = "15:00"
    db.flush()
    tz = roster_service.tenant_tz(db, w.t.id)
    assert ops_switch.buffer_hours(db, w.t.id, "caravan_rv") == 3 and ops_switch.buffer_hours(db, w.t.id, "villa") == 1
    out = ops_switch.schedule_clean_after(db, f)
    job = db.get(OpsJob, out["job_id"])
    assert out["same_day"] is True and job.title == "Turnover clean (same-day arrival)"
    local = job.due_at.replace(tzinfo=job.due_at.tzinfo or UTC).astimezone(tz)
    assert (local.date(), local.hour, local.minute) == (b.check_in, 12, 0)
    assert ops_switch.schedule_clean_after(db, f)["job_id"] == job.id  # twice: one job
    b.check_in = b.check_out = a.check_out + timedelta(days=5)
    job.status = "cancelled"
    db.flush()
    out = ops_switch.schedule_clean_after(db, f)
    local = db.get(OpsJob, out["job_id"]).due_at.replace(tzinfo=UTC).astimezone(tz)
    assert out["same_day"] is False and (local.date(), local.hour) == (a.check_out + timedelta(days=1), 11)
    assert ops_switch.latest_clean_status(db, w.t.id, w.p.id) == {"cleaned": False, "at": None, "by": None}
    done = db.get(OpsJob, out["job_id"])
    done.status, done.completed_at, done.staff_id = "done", datetime.now(UTC), w.cleaner.id
    db.flush()
    st = ops_switch.latest_clean_status(db, w.t.id, w.p.id)
    assert st["cleaned"] is True and st["by"] == "Manju Swamy"


def test_found_items_and_the_call_list_over_the_api(client, db, w):
    ask = {"property_id": w.p.id, "title": "Blue scarf", "note": "Under the seat"}
    r = client.post(f"{API}/found", headers=w.o, json=ask)
    assert r.status_code == 201, r.text
    assert r.json()["kind"] == "found" and r.json()["title"] == "Blue scarf" and sorted(i["key"] for i in r.json()["items"]) == ["kept_where", "returned_to", "where_found"]
    assert [x["id"] for x in client.get(f"{API}/found", headers=w.o).json()] == [r.json()["id"]]
    assert [j["kind"] for j in client.get(f"{API}/work", headers=w.o).json()["jobs"]] == ["found"]
    assert client.get(f"{API}/calls", headers=w.o).json() == []
    db.add(OpsJob(tenant_id=w.t.id, property_id=w.p.id, kind="call", status="open", title="Call guest: Leak", source_key="call:x:y"))
    db.commit()
    assert [x["title"] for x in client.get(f"{API}/calls", headers=w.o).json()] == ["Call guest: Leak"]
    assert client.get(f"{API}/calls?status=done", headers=w.o).json() == []
    # wrong role
    assert client.post(f"{API}/found", headers=w.m, json=ask).status_code == 403
    assert client.get(f"{API}/found", headers=w.m).status_code == 403
    assert client.get(f"{API}/calls", headers=w.m).status_code == 403
    # another workspace sees none of it and cannot log against this one's place
    t2 = _tenant(db)
    seed_capabilities(db, t2.id)
    other = _h(_user(db, t2.id, UserRole.OWNER))
    assert client.post(f"{API}/found", headers=other, json=ask).status_code == 404
    assert client.get(f"{API}/found", headers=other).json() == [] and client.get(f"{API}/calls", headers=other).json() == []
