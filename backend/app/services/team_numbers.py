"""Team & office numbers (Calls app): colleagues, the office line, drivers, suppliers. Calls with them are not leads, so
the Calls app upload drops them: nothing is stored (owner decision, 4 Dec 2026).

The list = every active staff member's own phone (users.phone, shown read-only) + the IVR's own office line(s) (shown
read-only, see office_lines) + numbers an owner/manager adds (tenants.brand_config["team_numbers"] = [{"number": E.164,
"label": colleague|office|supplier}]). A short list per workspace, so it lives in brand_config, not a table. Matching is
on the E.164 form (phone_identity.normalize).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import append_audit
from app.models.call import Call, CallDirection
from app.models.integration import Integration
from app.models.tenant import Tenant
from app.models.user import User
from app.services import phone_identity

KEY = "team_numbers"
LABELS = ("colleague", "office", "supplier")
MAX_NUMBERS = 300
OFFICE_LINE_LOOKBACK_DAYS = 90


def office_lines(db: Session, tenant_id: str) -> set[str]:
    """The IVR's own numbers (E.164). The IVR forwards a guest's call to the agent's mobile showing the office line as the
    caller, and rings the agent from it on click-to-call, so the Calls app logs those calls as calls with the office line:
    without this, every forwarded call became a fake lead (Ratha, 5 Dec 2026). Sources: the Vobiz DID in the integration's
    credentials, and the line every recent IVR call used (inbound to_number, outbound from_number), which covers Acefone,
    whose DID only arrives in its webhook."""
    from app.core.encryption import get_credential

    region = phone_identity.region_for_tenant(db, tenant_id)
    raw: set[str] = set()
    for (blob,) in db.query(Integration.credentials_kms_blob).filter(
        Integration.tenant_id == tenant_id, Integration.kind == "vobiz", Integration.credentials_kms_blob.isnot(None)
    ).all():
        try:
            raw.add(get_credential(blob, "did_number") or "")
        except Exception:  # an unreadable blob must not block call uploads; the call history below still applies
            pass
    since = datetime.now(UTC) - timedelta(days=OFFICE_LINE_LOOKBACK_DAYS)
    ivr = db.query(Call).filter(Call.tenant_id == tenant_id, Call.ivr_provider.notin_(Call.OWN_PROVIDERS),
                                Call.created_at >= since)
    raw |= {n for (n,) in ivr.filter(Call.direction == CallDirection.INBOUND).with_entities(Call.to_number).distinct()}
    raw |= {n for (n,) in ivr.filter(Call.direction == CallDirection.OUTBOUND).with_entities(Call.from_number).distinct()}
    return {e for e in (phone_identity.normalize(n, region) for n in raw if n) if e}


def _added(tenant: Tenant) -> list[dict]:
    return [r for r in (tenant.brand_config or {}).get(KEY) or [] if isinstance(r, dict) and r.get("number")]


def listing(db: Session, tenant: Tenant) -> list[dict]:
    """Staff phones first (from their HAIP accounts), then the IVR's office lines, then the added numbers."""
    region = phone_identity.region_for_tenant(db, tenant.id)
    out, seen = [], set()
    staff = db.query(User.name, User.phone).filter(User.tenant_id == tenant.id, User.is_active.is_(True),
                                                   User.phone.isnot(None)).all()
    for name, phone in staff:
        e164 = phone_identity.normalize(phone, region)
        if e164 and e164 not in seen:
            seen.add(e164)
            out.append({"number": e164, "label": "colleague", "name": name, "staff": True})
    for e164 in sorted(office_lines(db, tenant.id) - seen):
        seen.add(e164)
        out.append({"number": e164, "label": "office", "name": None, "staff": False, "ivr": True})
    for r in _added(tenant):
        if r["number"] not in seen:
            seen.add(r["number"])
            out.append({"number": r["number"], "label": r.get("label") or "colleague", "name": None, "staff": False})
    return out


def numbers(db: Session, tenant: Tenant) -> set[str]:
    return {r["number"] for r in listing(db, tenant)}


def add(db: Session, tenant: Tenant, raw: str, label: str, actor_id: str | None) -> str:
    """Adds the number (E.164); returns it. ValueError = not a usable number, an unknown label or the list is full."""
    if label not in LABELS:
        raise ValueError("Pick colleague, office or supplier.")
    e164 = phone_identity.normalize(raw, phone_identity.region_for_tenant(db, tenant.id))
    if not e164:
        raise ValueError("Enter a full phone number.")
    rows = [r for r in _added(tenant) if r["number"] != e164]
    if len(rows) >= MAX_NUMBERS:
        raise ValueError(f"The list holds up to {MAX_NUMBERS} numbers. Remove one first.")
    tenant.brand_config = {**(tenant.brand_config or {}), KEY: [*rows, {"number": e164, "label": label}]}
    flag_modified(tenant, "brand_config")
    append_audit(db, tenant_id=tenant.id, actor_user_id=actor_id, action="team_numbers.added",
                 target_type="team_number", target_id=e164[-4:], payload={"label": label})
    return e164


def remove(db: Session, tenant: Tenant, raw: str, actor_id: str | None) -> bool:
    e164 = phone_identity.normalize(raw, phone_identity.region_for_tenant(db, tenant.id))
    rows = _added(tenant)
    kept = [r for r in rows if r["number"] != e164]
    if len(kept) == len(rows):
        return False
    tenant.brand_config = {**(tenant.brand_config or {}), KEY: kept}
    flag_modified(tenant, "brand_config")
    append_audit(db, tenant_id=tenant.id, actor_user_id=actor_id, action="team_numbers.removed",
                 target_type="team_number", target_id=(e164 or "")[-4:], payload={})
    return True
