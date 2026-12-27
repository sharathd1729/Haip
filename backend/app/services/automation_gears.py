"""Automation gears: one manual / suggest / autopilot dial per AI area, as a thin facade over each module's OWN config.
Nothing is stored here: reading maps native state to a gear, writing calls the module's own update function (so each keeps
its own validation and audit row), plus one summary audit row `automation_gears.updated`.

  concierge_replies  tenant reply-mode columns   off / shadow / autonomous   (highest of the three channels shows)
  lead_autopilot     brand_config.lead_autopilot off / suggest / autopilot
  marketing_agency   marketing agency "publish" role: off / suggest, never autopilot: a person says yes to every post (the ads cap and other roles are untouched)
  ops_auto_work      ops_settings.auto_work_on   on / off only (no suggest step)
  learning_loop      learning areas replies, prices, routes: watch / suggest / act (the other areas keep their ceilings)
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.ops import OpsSettings
from app.models.tenant import Tenant
from app.services import ai_features, lead_autopilot_service, marketing_agency_service
from app.services import ops_escalation_service as esc
from app.services.learning import settings as learning_settings

GEARS = ("manual", "suggest", "autopilot")
LEARNING_AREAS = ("replies", "prices", "routes")  # the only learning areas whose ceiling is "act"

_REPLY = {"manual": "off", "suggest": "shadow", "autopilot": "autonomous"}
_LEAD = {"manual": "off", "suggest": "suggest", "autopilot": "autopilot"}
_LEARN = {"manual": "watch", "suggest": "suggest", "autopilot": "act"}


def _inverse(m: dict) -> dict:
    return {v: k for k, v in m.items()}


ROWS = {
    "concierge_replies": ("AI Concierge replies", "Manual: no AI replies. Suggest: the AI drafts, a person sends. Autopilot: the AI replies on its own.", GEARS),
    "lead_autopilot": ("Lead stages", "Manual: no automatic stage moves. Suggest: the AI suggests moves. Autopilot: it moves leads itself and you can undo.", GEARS),
    "marketing_agency": ("Marketing publishing", "Manual: nothing is published by the AI. Suggest: the AI prepares posts and you approve each one before it goes out.", ("manual", "suggest")),
    "ops_auto_work": ("Operations auto-work", "Daily checks and follow-up checks run by themselves. This one is simply on or off.", ("manual", "autopilot")),
    "learning_loop": ("Learning loop", "How freely the AI changes reply wording, prices on your published list and routes. Payments, policy and ad budget always wait for a person.", GEARS),
}


def _concierge(tenant: Tenant) -> tuple[str, dict]:
    back = _inverse(_REPLY)
    per = {k: back.get((getattr(tenant, col, None) or "shadow").lower(), "manual") for k, col in ai_features.REPLY_MODES.items()}
    top = max(per.values(), key=GEARS.index)
    return top, {"channels": per}


def _lead(db: Session, tenant: Tenant) -> tuple[str, dict]:
    return _inverse(_LEAD).get(lead_autopilot_service.get_settings(db, tenant.id).get("mode"), "suggest"), {}


def _marketing(tenant: Tenant) -> tuple[str, dict]:
    agency = marketing_agency_service.get_agency(tenant)
    return _inverse(_LEAD).get(agency["roles"].get("publish"), "manual"), {"paused": agency["paused"]}


def _ops(db: Session, tenant: Tenant) -> tuple[str, dict]:
    row = esc.get_settings_row(db, tenant.id)
    return ("autopilot" if row and row.auto_work_on else "manual"), {}


def _learning(tenant: Tenant) -> tuple[str, dict]:
    s = learning_settings.get(tenant)
    back = _inverse(_LEARN)
    per = {a: back.get(s.areas.get(a, "act"), "manual") for a in LEARNING_AREAS}
    return max(per.values(), key=GEARS.index), {"areas": per}


def _current(db: Session, tenant: Tenant) -> dict[str, tuple[str, dict]]:
    return {
        "concierge_replies": _concierge(tenant),
        "lead_autopilot": _lead(db, tenant),
        "marketing_agency": _marketing(tenant),
        "ops_auto_work": _ops(db, tenant),
        "learning_loop": _learning(tenant),
    }


def read_gears(db: Session, tenant: Tenant) -> dict:
    cur = _current(db, tenant)
    return {
        "gears": [
            {"key": k, "label": label, "description": desc, "gear": cur[k][0], "choices": list(choices), "meta": cur[k][1]}
            for k, (label, desc, choices) in ROWS.items()
        ],
        "changed": [],
    }


def update_gears(db: Session, tenant: Tenant, actor_user_id: str, patch: dict[str, str]) -> dict:
    """Move gears. Validates every key and value first, then writes through each module's own update. Caller commits and
    calls ai_features.forget(tenant.id) when "concierge_replies" is in ``changed``."""
    for key, gear in patch.items():
        if key not in ROWS:
            raise ValueError(f"Unknown automation: {key}")
        if gear not in ROWS[key][2]:
            raise ValueError(f"{ROWS[key][0]} can be set to: {', '.join(ROWS[key][2])}")
    before = {k: v[0] for k, v in _current(db, tenant).items()}
    for key, gear in patch.items():
        if before[key] == gear:
            continue
        if key == "concierge_replies":
            ai_features.apply(db, tenant, actor_user_id, {}, {k: _REPLY[gear] for k in ai_features.REPLY_MODES})
        elif key == "lead_autopilot":
            lead_autopilot_service.update_settings(db, tenant.id, actor_user_id, {"mode": _LEAD[gear]})
        elif key == "marketing_agency":
            marketing_agency_service.update_agency(db, tenant, actor_user_id, roles={"publish": _LEAD[gear]})
        elif key == "ops_auto_work":
            row = esc.get_settings_row(db, tenant.id)
            if row is None:
                row = OpsSettings(tenant_id=tenant.id)
                db.add(row)
            old, new = bool(row.auto_work_on), gear == "autopilot"
            row.auto_work_on = new
            append_audit(db, tenant_id=tenant.id, actor_user_id=actor_user_id, action="ops.settings_changed",
                         target_type="tenant", target_id=tenant.id, payload={"field": "auto_work_on", "old": old, "new": new})
        elif key == "learning_loop":
            cur = learning_settings.get(tenant)
            areas = {**cur.areas, **{a: _LEARN[gear] for a in LEARNING_AREAS}}
            learning_settings.update(db, tenant, actor_user_id, cur.model_copy(update={"areas": areas}))
    db.flush()
    after = {k: v[0] for k, v in _current(db, tenant).items()}
    changed = [k for k in patch if before[k] != after[k]]
    if changed:
        append_audit(db, tenant_id=tenant.id, actor_user_id=actor_user_id, action="automation_gears.updated",
                     target_type="tenant", target_id=tenant.id, payload={"before": before, "after": after, "changed": changed})
    return {**read_gears(db, tenant), "changed": changed}
