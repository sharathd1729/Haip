"""Phase 0b: every endpoint guard is a capability (spec section 5.4 gap 3).

  * 7 catalogue keys for what require_roles() guarded with no matching key (services/access_map.py
    PHASE_0B_CAPABILITIES). Provisioned tenants get a row per key for every role they have: the eight built-in roles
    exactly as their old role guards admitted them, every other role (templates, owner-made) denied.
  * qa.override for compliance: compliance overrides call-quality scores today (the endpoint admitted it by role while
    the matrix cell, read by nothing, said no). The cell now says what the endpoint did.
  * Scope cells say what lists showed before (224 granted them too widely): leads.scope.all only for owner and
    manager (every other role always saw "mine and unclaimed" leads), calls.scope.all also for front desk and
    compliance (every role saw every call). Built-in roles only; templates and owner-made roles are untouched.
  * Clearer labels for wa_campaigns.send / wa_campaigns.manage (what each one opens did not change).

Frozen copies (a migration never imports app code). Idempotent: existence checks, guarded updates.

Revision ID: 228
Revises: 224
"""

import logging
import uuid

import sqlalchemy as sa
from alembic import op

revision = "228"
down_revision = "224"
branch_labels = None
depends_on = None

log = logging.getLogger("alembic.runtime.migration")

_OM = ("owner", "manager")
# key, label, category, is_write, risk, built-in roles granted
NEW_CAPABILITIES = [
    ("settings.workspace", "Change workspace settings: properties, channels, integrations, phone line", "settings",
     True, "medium", _OM),
    ("users.invite", "Invite people, change their details and reset passwords", "users", True, "high", _OM),
    ("money.manage", "Delete payments and deposits, set up Razorpay and invoices", "money", True, "high", _OM),
    ("ai.read", "See the AI assistant's settings, findings, lessons and the analyst", "ai", False, "low", _OM),
    ("ai.manage", "Change AI settings, run the analyst, approve AI experiments", "ai", True, "medium", _OM),
    ("reports.business", "Owner dashboards: daily summary, lost reasons, impact, payments", "reports", False,
     "medium", _OM),
    ("reports.scope.all", "Reports on everyone's data, not only their own", "reports", False, "medium",
     ("owner", "manager", "compliance")),
]
BUILT_IN = ("owner", "manager", "reservations", "concierge", "foh", "marketing", "compliance", "read_only")
# (role, key, allowed) cells forced for the built-in roles: what those people could already see or do.
FIXED_CELLS = [("compliance", "qa.override", True), ("foh", "calls.scope.all", True),
               ("compliance", "calls.scope.all", True)]
FIXED_CELLS += [(r, "leads.scope.all", False) for r in ("reservations", "concierge", "foh", "marketing", "read_only")]
LABELS = {
    "wa_campaigns.send": ("Make WhatsApp campaigns, templates, audiences and entry links",
                          "Send WhatsApp campaigns"),
    "wa_campaigns.manage": ("Launch campaigns, submit templates, publish the booking form, pick the account",
                            "Set up WhatsApp templates, audiences and the account"),
}


def _seed(bind, postgres: bool) -> dict:
    out = {"catalogue_added": 0, "grants_added": 0, "cells_fixed": 0}
    for key, label, category, is_write, risk, _ in NEW_CAPABILITIES:
        if bind.execute(sa.text("SELECT 1 FROM capabilities WHERE key = :k"), {"k": key}).first() is None:
            bind.execute(sa.text(
                "INSERT INTO capabilities (key, label, category, is_write, module_code, risk) "
                "VALUES (:k, :l, :c, :w, NULL, :r)"), {"k": key, "l": label, "c": category, "w": is_write, "r": risk})
            out["catalogue_added"] += 1
    for key, (new, old) in LABELS.items():
        bind.execute(sa.text("UPDATE capabilities SET label = :n WHERE key = :k AND label = :o"),
                     {"n": new, "k": key, "o": old})

    provisioned = [t for (t,) in bind.execute(sa.text("SELECT DISTINCT tenant_id FROM role_capabilities")).all()]
    for tenant_id in provisioned:  # an unprovisioned tenant gets the full matrix from seed_default_capabilities later
        if postgres:  # rows must pass the forced tenant policy if the migration role does not bypass RLS
            bind.execute(sa.text("SELECT set_config('app.tenant_id', :t, true)"), {"t": tenant_id})
        rows = bind.execute(sa.text("SELECT role, capability_key FROM role_capabilities WHERE tenant_id = :t"),
                            {"t": tenant_id}).all()
        existing = {(r, k) for r, k in rows}
        roles = set(BUILT_IN) | {r for r, _ in rows}
        roles |= {k for (k,) in bind.execute(sa.text("SELECT key FROM tenant_roles WHERE tenant_id = :t"),
                                             {"t": tenant_id}).all()}
        for key, *_, granted in NEW_CAPABILITIES:
            for role in sorted(roles):
                if (role, key) in existing:
                    continue
                bind.execute(sa.text(
                    "INSERT INTO role_capabilities (id, tenant_id, role, capability_key, allowed, created_at, updated_at) "
                    "VALUES (:id, :t, :r, :k, :a, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"),
                    {"id": str(uuid.uuid4()), "t": tenant_id, "r": role, "k": key, "a": role in granted})
                out["grants_added"] += 1
        for role, key, allowed in FIXED_CELLS:
            res = bind.execute(sa.text(
                "UPDATE role_capabilities SET allowed = :a, updated_at = CURRENT_TIMESTAMP "
                "WHERE tenant_id = :t AND role = :r AND capability_key = :k AND allowed = :was"),
                {"t": tenant_id, "r": role, "k": key, "a": allowed, "was": not allowed})
            out["cells_fixed"] += res.rowcount or 0
    return out


def upgrade():
    bind = op.get_bind()
    log.info("228: capability checks -> %s", _seed(bind, bind.dialect.name == "postgresql"))


def downgrade():
    bind = op.get_bind()
    keys = ", ".join(f"'{k}'" for k, *_ in NEW_CAPABILITIES)
    bind.execute(sa.text(f"DELETE FROM role_capabilities WHERE capability_key IN ({keys})"))
    bind.execute(sa.text(f"DELETE FROM capabilities WHERE key IN ({keys})"))
    for key, (new, old) in LABELS.items():
        bind.execute(sa.text("UPDATE capabilities SET label = :o WHERE key = :k AND label = :n"),
                     {"n": new, "k": key, "o": old})
    # FIXED_CELLS are left as 228 set them: they describe what those roles could see or do before 228 too.
