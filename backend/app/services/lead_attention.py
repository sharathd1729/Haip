"""What needs doing, as the Leads list shows it (Leads 360 design canvas, 13 Dec 2026).

Each lead on the list sits in a band: ``late`` (past the time we promise to reply or call), ``due_now`` (on time, but a
person should act now), ``due_today`` (on time, later today), or on track (not in the queue). The stage chips show how many
of their leads are late. A lead nobody has attended yet (the "New, not attended" list) counts under ``new``, not its stage,
because the stage columns leave it out until a person replies or calls (lead_list_extras view ``attended``). New is split
by the workspace's valid-lead rule (owner, 14 Dec 2026): ``new_valid`` (lead_validity says valid) and ``new_needs`` (something
the rule asks for is missing, e.g. the travel date), each {late, due}; ``new`` stays the sum. Everything is read from ``work_queue_service.build``, the ONE "what to do now" source behind My
day: this file only joins its items to the enquiries' stages (one query). No writes, no AI.
"""

from __future__ import annotations

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.inquiry import Inquiry
from app.models.pipeline_stage import PipelineStage
from app.models.tenant import Tenant
from app.services import work_queue_service

BANDS = ("late", "due_now", "due_today")


def band_for(item: dict) -> str:
    """Late once the item is past its first SLA step (work_queue_service.severity_for); else due now when My day puts it
    in the "Call now" lane, else due today."""
    if item.get("severity") not in (None, "fresh"):
        return "late"
    return "due_now" if item.get("lane") == "now" else "due_today"


def summary(db: Session, tenant: Tenant, scope_user_id: str | None) -> dict:
    res = work_queue_service.build(db, tenant, scope_user_id, with_touch=False)
    items = [i for i in res["items"] if i.get("inquiry_id") and i.get("kind") != "clash"]
    leads: dict[str, dict] = {}
    for i in items:
        band = band_for(i)
        prev = leads.get(i["inquiry_id"])
        # One person can carry a task and a waiting reply on the same enquiry: the more urgent band wins.
        if prev and BANDS.index(prev["band"]) <= BANDS.index(band):
            continue
        leads[i["inquiry_id"]] = {"band": band, "kind": i.get("kind"), "since": i.get("since")}

    stage_of: dict[str, str | None] = {}
    if leads:
        q = (
            db.query(Inquiry.id, PipelineStage.key)
            .outerjoin(PipelineStage, PipelineStage.id == Inquiry.stage_id)
            .filter(Inquiry.tenant_id == tenant.id, Inquiry.id.in_(list(leads)))
        )
        if scope_user_id:
            # The Leads list's one visibility rule (leads_service): own leads plus unclaimed ones. The queue judges a
            # chat by its conversation's assignee, so a colleague's lead could otherwise show through an unassigned chat.
            q = q.filter(or_(Inquiry.assigned_to == scope_user_id, Inquiry.assigned_to.is_(None)))
        stage_of = {r[0]: r[1] for r in q.all()}

    fresh = work_queue_service.new_lead_inquiry_ids(db, tenant.id) if leads else set()
    from app.services import lead_validity

    valid_fresh = lead_validity.valid_inquiry_ids(db, tenant.id, [i for i in leads if i in fresh]) if fresh else set()
    by_stage: dict[str, dict[str, int]] = {}
    new = {"late": 0, "due": 0}
    halves = {"new_valid": {"late": 0, "due": 0}, "new_needs": {"late": 0, "due": 0}}
    totals = {b: 0 for b in BANDS}
    for inquiry_id, info in leads.items():
        if inquiry_id not in stage_of:  # another person's lead, or not this workspace's (never trust the join)
            continue
        info["stage_key"] = stage_of[inquiry_id]
        totals[info["band"]] += 1
        key = stage_of[inquiry_id]
        if inquiry_id in fresh:
            info["new"] = True
            info["new_valid"] = inquiry_id in valid_fresh
            slot = "late" if info["band"] == "late" else "due"
            new[slot] += 1
            halves["new_valid" if info["new_valid"] else "new_needs"][slot] += 1
        elif key:
            row = by_stage.setdefault(key, {"late": 0, "due": 0})
            row["late" if info["band"] == "late" else "due"] += 1
    leads = {k: v for k, v in leads.items() if k in stage_of}

    return {
        "scope": "mine" if scope_user_id else "team",
        "totals": totals,
        "by_stage": by_stage,
        "new": new,
        **halves,
        "leads": leads,
        "lists": {
            "late": [k for k, v in leads.items() if v["band"] == "late"],
            # A Lost lead the guest wrote to again (My day's came_back kind, until a person contacts them).
            "came_back": [k for k, v in leads.items() if v["kind"] == "came_back"],
        },
    }
