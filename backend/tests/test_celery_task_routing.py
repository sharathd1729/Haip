"""
Regression test for the celery_app.py task-routing bug found in
production (July 2026): tasks registered with a short name (e.g.
name="tasks.send_whatsapp") instead of the full dotted module path don't
match the "app.workers.tasks.X.*" glob patterns in task_routes, silently
fall through to Celery's implicit default "celery" queue, and never run
since the worker's --queues flag doesn't include it. ~9800 tasks were
found stuck in that unconsumed queue in production before this was found
and fixed.

This test enumerates every task actually registered on the Celery app
(after importing every module in the `include` list) and asserts each one
resolves, via Celery's real router, to one of the queues this codebase's
worker actually consumes.
"""
import pytest

# Every queue name the production worker is configured to consume
# (docker-compose.prod.yml's `--queues=` flag). "celery" (Colery's
# built-in default) is deliberately NOT in this set -- that's the queue
# this test exists to make sure nothing silently falls into.
_CONSUMED_QUEUES = {"transcription", "ai_scoring", "whatsapp", "call_ingest", "default",
                    # consumed only by the worker_replies service (guest replies, docker-compose.prod.yml)
                    "replies",
                    # Ask Yaad, also consumed by worker_replies (docker-compose.prod.yml)
                    "personal",
                    # consumed only by the opt-in research_collector service (docker-compose.prod.yml profile "research")
                    "research_collect"}

# Celery's own housekeeping/internal task names, not app tasks -- excluded
# since they're never expected to be routed by this app's task_routes.
_CELERY_INTERNAL_PREFIXES = ("celery.",)


@pytest.fixture(scope="module")
def celery_app_instance():
    from app.workers.celery_app import celery_app
    return celery_app


def _import_every_task_module():
    """Register every task in the codebase, not just the ones other tests happened to import.

    The sweep below used to depend on which modules the rest of the suite had loaded, so it
    passed when run alone and failed in the full run -- the failure was real (tasks that never
    run in production), it just only showed up sometimes.
    """
    import importlib
    import pkgutil

    import app.workers.tasks as tasks_pkg

    for mod in pkgutil.iter_modules(tasks_pkg.__path__):
        importlib.import_module(f"app.workers.tasks.{mod.name}")


def _queue_of(app, task_name):
    queue = app.amqp.router.route({}, task_name).get("queue")
    return queue.name if hasattr(queue, "name") else queue


# Registered tasks that currently route to the unconsumed "celery" queue. Each is a production bug
# found by the Phase 0 audit (docs/HAIP_Phase0_Failure_Register.md). They are listed so that the
# guard stays strict for everything else; the test also fails when an entry is fixed, so the list
# can only shrink. Do not add to it -- route the new task instead.
_KNOWN_UNROUTED: set[str] = set()   # classify_intent was routed on 20 Oct 2026 (owner OK)


def test_every_registered_task_routes_to_a_consumed_queue(celery_app_instance):
    _import_every_task_module()
    app = celery_app_instance
    unrouted = {}

    for task_name in sorted(app.tasks.keys()):
        if task_name.startswith(_CELERY_INTERNAL_PREFIXES):
            continue
        queue_name = _queue_of(app, task_name)
        if queue_name not in _CONSUMED_QUEUES:
            unrouted[task_name] = queue_name

    new = set(unrouted) - _KNOWN_UNROUTED
    assert not new, (
        f"{len(new)} task(s) route to a queue no worker consumes -- "
        f"they will silently never run: {sorted((n, unrouted[n]) for n in new)}"
    )
    fixed = _KNOWN_UNROUTED - set(unrouted)
    assert not fixed, f"now routed -- remove from _KNOWN_UNROUTED: {sorted(fixed)}"


# Beat entries whose task name is not a registered task. The worker discards these with
# "Received unregistered task", so the job never runs. Each maps to the name it is registered
# under. Fixing the beat entry activates the job in production, which for most of these changes
# data (purges), sends messages (owner digest) or writes PMS rows -- so it needs an explicit
# decision, not a drive-by edit. The test fails if an entry is fixed (shrink this dict) or if a
# new broken entry appears.
_KNOWN_DEAD_BEAT = {
    "app.workers.tasks.retention_purge.nightly_purge": "retention.nightly_purge",
}


def test_beat_schedule_names_are_registered_tasks(celery_app_instance):
    _import_every_task_module()
    app = celery_app_instance
    dead = {entry["task"] for entry in app.conf.beat_schedule.values() if entry["task"] not in app.tasks}

    assert dead - set(_KNOWN_DEAD_BEAT) == set(), (
        f"beat schedules task names that are not registered (they will never run): "
        f"{sorted(dead - set(_KNOWN_DEAD_BEAT))}"
    )
    assert set(_KNOWN_DEAD_BEAT) - dead == set(), (
        f"fixed -- remove from _KNOWN_DEAD_BEAT: {sorted(set(_KNOWN_DEAD_BEAT) - dead)}"
    )
    for beat_name, real_name in _KNOWN_DEAD_BEAT.items():
        assert real_name in app.tasks, f"{beat_name} should be {real_name}, which is not registered either"


def test_scheduled_registered_tasks_land_on_a_consumed_queue(celery_app_instance):
    """Every beat entry that does name a real task must reach a queue the worker consumes."""
    _import_every_task_module()
    app = celery_app_instance
    stuck = sorted(
        (entry["task"], _queue_of(app, entry["task"]))
        for entry in app.conf.beat_schedule.values()
        if entry["task"] in app.tasks and _queue_of(app, entry["task"]) not in _CONSUMED_QUEUES
    )
    assert {name for name, _ in stuck} <= _KNOWN_UNROUTED, f"scheduled but unconsumed: {stuck}"


def test_inbox_rewrite_tasks_land_on_a_consumed_queue(celery_app_instance):
    """The inbox 'rewrite' buttons enqueue these on every click; they sat unconsumed until routed."""
    import app.workers.tasks.composer_rewrite  # noqa: F401
    import app.workers.tasks.rewrite_draft  # noqa: F401

    for name, queue in (("tasks.rewrite_draft", "replies"), ("tasks.composer_rewrite", "whatsapp")):
        assert name in celery_app_instance.tasks
        assert _queue_of(celery_app_instance, name) == queue


_REPLY_TASKS = ("whatsapp.process_message", "tasks.concierge_draft", "tasks.rewrite_draft", "process_instagram_dm",
                "tasks.send_whatsapp", "tasks.send_whatsapp_template", "send_instagram_dm",
                "concierge.recover_missed_replies", "concierge.recover_missed_replies_all_tenants")


def test_guest_reply_tasks_run_on_their_own_queue(celery_app_instance):
    """Guest replies never wait behind campaigns, Meta Ads syncs or marketing runs (PHASE1_AI_RELIABILITY_SPEC Step 3)."""
    _import_every_task_module()
    app = celery_app_instance
    for name in _REPLY_TASKS:
        assert name in app.tasks, name
        assert app.conf.task_routes.get(name) == {"queue": "replies"}, f"{name} needs an exact-name route"
        assert _queue_of(app, name) == "replies", name
    # Bulk work stays off the replies queue: a campaign blast must never hold up a guest's reply.
    for name in ("tasks.run_campaign", "tasks.launch_due_campaigns", "meta_ads.sync_tenant", "meta_ads.backfill_tenant",
                 "tasks.sync_wa_templates.sync_tenant", "tasks.automation_engine.fire_trigger"):
        assert _queue_of(app, name) == "whatsapp", name
    replies = {n for n in app.tasks if not n.startswith(_CELERY_INTERNAL_PREFIXES) and _queue_of(app, n) == "replies"}
    assert replies == set(_REPLY_TASKS)


def test_staff_assistant_task_has_an_exact_route_off_the_replies_queue(celery_app_instance):
    """Staff questions on WhatsApp (ops_staff_assistant) call an LLM: ai_scoring, never the guest replies queue."""
    _import_every_task_module()
    app = celery_app_instance
    assert "ops.staff_assistant_answer" in app.tasks
    assert app.conf.task_routes.get("ops.staff_assistant_answer") == {"queue": "ai_scoring"}


def test_replies_queue_has_its_own_worker_in_production():
    import pathlib
    import re

    compose = (pathlib.Path(__file__).resolve().parents[2] / "docker-compose.prod.yml").read_text(encoding="utf-8")
    assert re.search(r"--queues=replies,personal\s", compose), "worker_replies must consume replies + personal (Ask Yaad)"
    assert "--queues=transcription,ai_scoring,whatsapp,call_ingest,default" in compose  # main worker keeps its five


def test_draft_expiry_sweep_is_scheduled_and_consumed(celery_app_instance):
    """The 30-minute sweep that closes AI drafts nobody acted on (services/ai_draft_expiry.py)."""
    import app.workers.tasks.draft_expiry  # noqa: F401

    app = celery_app_instance
    assert app.conf.beat_schedule["ai-drafts-expire-stale-30min"]["task"] == "ai_drafts.expire_stale_all_tenants"
    for name in ("ai_drafts.expire_stale", "ai_drafts.expire_stale_all_tenants"):
        assert name in app.tasks
        assert _queue_of(app, name) == "whatsapp"


def test_lead_assignment_tick_lands_on_a_consumed_queue(celery_app_instance):
    """The 5-minute automatic-assignment tick shipped with no queue route, so it
    fell through to the unconsumed "celery" queue and never ran in production.
    Unlike the sweep above, this imports the task itself first, so it gives the
    same answer whatever other tests have already loaded."""
    import app.workers.tasks.lead_assignment  # noqa: F401  (registers the task)

    app = celery_app_instance
    assert app.conf.beat_schedule["lead-assignment-5min"]["task"] == "lead_assignment.tick"
    assert "lead_assignment.tick" in app.tasks
    queue = app.amqp.router.route({}, "lead_assignment.tick").get("queue")
    queue_name = queue.name if hasattr(queue, "name") else queue
    assert queue_name in _CONSUMED_QUEUES, f"lead_assignment.tick routes to {queue_name!r}"


def test_daily_jobs_tasks_and_morning_beat_land_on_a_consumed_queue(celery_app_instance):
    import app.workers.tasks.ops_files  # noqa: F401

    app = celery_app_instance
    entry = app.conf.beat_schedule["ops-daily-jobs-morning"]
    assert entry["task"] == "ops.daily_jobs_all"
    for name in ("ops.daily_jobs_all", "ops.daily_jobs_tenant"):
        assert name in app.tasks
        assert _queue_of(app, name) == "default"
    assert "ops-follow-files-5min" in app.conf.beat_schedule
