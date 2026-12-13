"""Which phone lines make leads: the client's choice, per workspace (owner, 13 Dec 2026: "sometimes leads land on a personal
number too ... give the client the option"). Nothing about it is fixed in code.

  brand_config["call_leads"] = {"office_line": bool, "team_phones": bool}
    office_line   calls on the office line (the IVR: Vobiz, Mcube) count as leads
    team_phones   calls on team members' own phones (the Calls app) count as leads
  A missing key = on, which is how HAIP behaved before the switches existed.

Off = a call on that line is saved only when the other person is ALREADY a lead (a guest with ``lead_identified_at``, not
erased): it lands on their record as before (call history, callback reminders, My day). A number that is not a lead yet makes
nothing: no guest, enquiry, voice conversation or Call row (IVR ingest answers ``skipped_line_off``, the Calls app upload
gives the same status per call). On, the Calls app's own unknown-number rule per phone still applies, as before.

Separate from the client's team & office number list (team_numbers): those numbers are never leads, whatever these say.
Personal workspaces (Yaad) keep every call; the switches do not apply there. Changed only through PUT /call-leads/settings
(owner/manager, audited ``call_leads.settings_changed``); PATCH /tenants/me refuses the key.
"""

from __future__ import annotations

from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import append_audit
from app.models.guest import Guest
from app.models.tenant import Tenant
from app.models.user import User

KEY = "call_leads"
LINES = ("office_line", "team_phones")


def settings_of(tenant: Tenant | None) -> dict:
    """{office_line, team_phones, chosen}: chosen = the client saved their own choice (else the defaults, all on)."""
    raw = ((tenant.brand_config if tenant else None) or {}).get(KEY)
    raw = raw if isinstance(raw, dict) else {}
    return {**{line: raw.get(line) is not False for line in LINES}, "chosen": any(line in raw for line in LINES)}


def counts(db: Session, tenant_id: str, line: str) -> bool:
    """Do calls on this line (office_line | team_phones) make new leads in this workspace?"""
    config = db.query(Tenant.brand_config).filter(Tenant.id == tenant_id).scalar() or {}
    raw = config.get(KEY) if isinstance(config.get(KEY), dict) else {}
    return raw.get(line) is not False


def existing_lead(db: Session, tenant_id: str, number: str | None) -> str | None:
    """The guest id when this number belongs to someone who is already a lead, else None."""
    from app.services import identity_service

    guest_id = identity_service.find_person_by_phone(db, tenant_id, number or "") if number else None
    if guest_id is None:
        return None
    row = (
        db.query(Guest.id)
        .filter(
            Guest.id == guest_id,
            Guest.tenant_id == tenant_id,
            Guest.is_deleted.is_(False),
            Guest.lead_identified_at.isnot(None),
        )
        .first()
    )
    return row[0] if row else None


def put_settings(db: Session, tenant: Tenant, user: User, data: dict) -> dict:
    """Save any subset of LINES; one audit row with before/after when something changed. The caller commits."""
    before = settings_of(tenant)
    stored = dict((tenant.brand_config or {}).get(KEY) or {})
    stored.update({line: bool(data[line]) for line in LINES if line in data})
    tenant.brand_config = {**(tenant.brand_config or {}), KEY: stored}
    flag_modified(tenant, "brand_config")
    after = settings_of(tenant)
    if any(before[line] != after[line] for line in LINES) or before["chosen"] != after["chosen"]:
        append_audit(
            db,
            tenant_id=tenant.id,
            actor_user_id=user.id,
            action="call_leads.settings_changed",
            target_type="tenant",
            target_id=tenant.id,
            payload={"before": {line: before[line] for line in LINES}, "after": {line: after[line] for line in LINES}},
        )
    return after
