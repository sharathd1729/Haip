"""The AI business analyst's Celery tasks (all exact-name routes to queue ``ai_scoring``: they may call the LLM router).

  analyst.tick              beat every 15 min: for each workspace with ``brand_config.analyst.enabled``, queue the kinds whose
                            local time has passed and whose period has no report yet (analyst.settings.is_due)
  analyst.run_report        compute facts, write the brief (router ``analyst_brief``, fallback deterministic), propose changes,
                            then deliver (email / WhatsApp when switched on)
  analyst.answer_followup   answer one "ask a follow-up" question from the report's facts (Ask HAIP summary route)
  analyst.ask_haip          answer one free-form Ask HAIP question (POST /analyst/ask-haip, services/analyst/ask_haip_jobs)

Never retried automatically: a run that already e-mailed people must not e-mail them twice; the next tick or a manual run
picks up anything left.
"""
from __future__ import annotations

from typing import Optional

import structlog
from celery import shared_task

from app.core.database import SessionLocal, set_tenant_context
from app.models.tenant import Tenant
from app.adapters.llm.scope import scoped_task

log = structlog.get_logger()


@shared_task(name="analyst.run_report")
@scoped_task("analyst", prompt_key="analyst_brief")
def run_report(tenant_id: str, kind: str, actor_id: Optional[str] = None, force: bool = False, deliver: bool = True) -> dict:
    from app.services.analyst import delivery, reports
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        tenant = db.query(Tenant).filter_by(id=tenant_id).first()
        if tenant is None:
            return {"status": "no_tenant"}
        row = reports.generate(db, tenant, kind, actor_id=actor_id, force=force)
        # Scheduled runs deliver once per report; a manual re-run (force) only recomputes, it never e-mails people again.
        if deliver and not force and not (row.delivery or {}).get("at"):
            delivery.deliver(db, tenant, row)
        return {"status": "ok", "report_id": row.id, "source": row.brief_source}
    except Exception:
        db.rollback()
        log.exception("analyst_run_failed", tenant_id=tenant_id, kind=kind)
        raise
    finally:
        db.close()


@shared_task(name="analyst.answer_followup")
@scoped_task("analyst", ref_type="analyst_report", ref_arg="report_id", prompt_key="analyst_followup")
def answer_followup(tenant_id: str, report_id: str, followup_id: str) -> dict:
    from app.services.analyst import ask, reports
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        r = reports.get(db, tenant_id, report_id)
        if r is None:
            return {"status": "no_report"}
        return ask.answer(db, r, followup_id)
    finally:
        db.close()


def _switch_answer(db, tenant_id: str, question: str, pick: bool = True) -> dict | None:
    """A request to switch an automation on or off becomes a card to approve; anything else is a normal question."""
    import asyncio

    from app.services import automation_asks

    try:
        found = asyncio.run(automation_asks.match(db, db.get(Tenant, tenant_id), question, pick))
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        log.error("ask_haip_switch_failed", tenant_id=tenant_id, error=str(exc)[:300])
        return None
    if not found:
        return None
    if "list" in found:
        return {"narrative": "Here is what I can switch on. Nothing changes until you approve.", "switch_list": found["list"]}
    return {"narrative": "Here is what would happen. Nothing changes until you approve.", "switch_card": found["card"]}


def _agent_answer(db, tenant_id: str, job_id: str, user_id: str, job: dict) -> dict | None:
    """The step-by-step agent's answer, or None so the question is still answered the old way (numbers only)."""
    import asyncio

    from app.models.user import User
    from app.services import ask_haip_agent
    from app.services.analyst import ask_haip_jobs as jobs

    user = db.query(User).filter(User.id == user_id, User.tenant_id == tenant_id).first()
    if user is None:
        return None
    try:
        return asyncio.run(ask_haip_agent.run(
            db, user, job["question"], job.get("session_id"),
            on_step=lambda steps: jobs.finish(tenant_id, job_id, {**job, "steps": steps})))
    except ask_haip_agent.AgentUnavailable:
        return None
    except Exception as exc:  # noqa: BLE001 -- fall back rather than leave the owner waiting
        log.error("ask_haip_agent_failed", tenant_id=tenant_id, error=str(exc)[:300])
        db.rollback()
        set_tenant_context(db, tenant_id)
        return None


@shared_task(name="analyst.ask_haip")
@scoped_task("ask_haip", prompt_key="ask_haip_freeform_sql")
def ask_haip(tenant_id: str, job_id: str, user_id: str) -> dict:
    """Answer one Ask HAIP question (POST /analyst/ask-haip) with the free-form analyst and store it on the job."""
    import asyncio

    from app.services.analyst import ask_haip_jobs as jobs
    from app.services.ask_haip_freeform_service import answer_freeform_question

    job = jobs.get(tenant_id, job_id)
    if not job or job.get("status") != "pending":
        return {"status": "skipped"}
    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        # The list and its buttons need no model; anything worded freely goes to the agent, which may do several things
        # in one request. Only when the agent gives nothing is a single switch picked out of the words.
        agent = None
        switch = _switch_answer(db, tenant_id, job["question"], pick=False)
        if not switch:
            agent = _agent_answer(db, tenant_id, job_id, user_id, job)
        if not switch and not agent:
            switch = _switch_answer(db, tenant_id, job["question"])
        if switch:
            jobs.finish(tenant_id, job_id, {"status": "done", "question": job["question"],
                                            "session_id": job.get("session_id"), **switch})
            return {"status": "done"}
        if agent:
            jobs.finish(tenant_id, job_id, {**job, "status": "done", **agent})
            return {"status": "done"}
        try:
            out = asyncio.run(answer_freeform_question(db=db, tenant_id=tenant_id, user_id=user_id, question=job["question"],
                                                       session_id=job.get("session_id")))
        except Exception as exc:  # noqa: BLE001 -- the owner sees a plain failure and can ask again
            log.error("ask_haip_job_failed", tenant_id=tenant_id, error=str(exc)[:300])
            out = {}
        result = {**jobs.result_of(job["question"], out), "session_id": job.get("session_id")}
        jobs.finish(tenant_id, job_id, result)
        return {"status": result["status"]}
    finally:
        db.close()


@shared_task(name="analyst.tick")
def tick() -> dict:
    from app.models.analyst import AnalystReport
    from app.services.analyst import settings as s
    from app.services.analyst.periods import local_now, windows
    local = local_now()
    queued = 0
    db = SessionLocal()
    try:
        for tenant in db.query(Tenant).all():
            cfg = s.get(tenant)
            if not cfg.enabled:
                continue
            for kind in s.SCHEDULE_FIELD:
                if not s.is_due(cfg, kind, local):
                    continue
                start = windows(kind, local.date())[0].d_from
                if db.query(AnalystReport.id).filter_by(tenant_id=tenant.id, kind=kind, period_start=start).first():
                    continue
                run_report.delay(tenant.id, kind)
                queued += 1
    finally:
        db.close()
    return {"queued": queued}
