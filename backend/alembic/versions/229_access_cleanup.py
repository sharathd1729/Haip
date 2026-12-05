"""Access cleanup: the inline role-name checks left after phase 0b become capabilities (spec section 5).

  * 4 catalogue keys (services/access_map.py CLEANUP_CAPABILITIES): leads.reopen (move a lead back / reopen a lost
    one; inquiry_service BACKWARD_ROLES), quotes.approve (quote_calc_service / booking_compose privileged()),
    guests.identity (add a phone or email to a person; leads add-signal), mcp.use (mcp/server allowed roles).
  * Provisioned tenants get a row per key for every role they have: the eight built-in roles exactly as the old role
    checks admitted them, every other role (templates, owner-made) denied.

Frozen copies (a migration never imports app code). Idempotent: existence checks only, nothing overwritten.

Revision ID: 229
Revises: 228
"""

import logging
import uuid

import sqlalchemy as sa

from alembic import op

revision = "229"
down_revision = "228"
branch_labels = None
depends_on = None

log = logging.getLogger("alembic.runtime.migration")

_OM = ("owner", "manager")
# key, label, category, is_write, risk, built-in roles granted
NEW_CAPABILITIES = [
    ("leads.reopen", "Move a lead back a stage or reopen a lost lead", "leads", True, "medium", _OM),
    ("quotes.approve", "Approve a lowered price on a quote or booking", "quotes", True, "high", _OM),
    (
        "guests.identity",
        "Add a phone number or email to a person",
        "guests",
        True,
        "medium",
        ("owner", "manager", "reservations"),
    ),
    ("mcp.use", "Use HAIP from connected assistant apps (MCP)", "settings", False, "high", _OM),
]
BUILT_IN = ("owner", "manager", "reservations", "concierge", "foh", "marketing", "compliance", "read_only")


def _seed(bind, postgres: bool) -> dict:
    out = {"catalogue_added": 0, "grants_added": 0}
    for key, label, category, is_write, risk, _ in NEW_CAPABILITIES:
        if bind.execute(sa.text("SELECT 1 FROM capabilities WHERE key = :k"), {"k": key}).first() is None:
            bind.execute(
                sa.text(
                    "INSERT INTO capabilities (key, label, category, is_write, module_code, risk) "
                    "VALUES (:k, :l, :c, :w, NULL, :r)"
                ),
                {"k": key, "l": label, "c": category, "w": is_write, "r": risk},
            )
            out["catalogue_added"] += 1

    provisioned = [t for (t,) in bind.execute(sa.text("SELECT DISTINCT tenant_id FROM role_capabilities")).all()]
    for tenant_id in provisioned:  # an unprovisioned tenant gets the full matrix from seed_default_capabilities later
        if postgres:  # rows must pass the forced tenant policy if the migration role does not bypass RLS
            bind.execute(sa.text("SELECT set_config('app.tenant_id', :t, true)"), {"t": tenant_id})
        rows = bind.execute(
            sa.text("SELECT role, capability_key FROM role_capabilities WHERE tenant_id = :t"), {"t": tenant_id}
        ).all()
        existing = {(r, k) for r, k in rows}
        roles = set(BUILT_IN) | {r for r, _ in rows}
        roles |= {
            k
            for (k,) in bind.execute(
                sa.text("SELECT key FROM tenant_roles WHERE tenant_id = :t"), {"t": tenant_id}
            ).all()
        }
        for key, *_, granted in NEW_CAPABILITIES:
            for role in sorted(roles):
                if (role, key) in existing:
                    continue
                bind.execute(
                    sa.text(
                        "INSERT INTO role_capabilities (id, tenant_id, role, capability_key, allowed, created_at, updated_at) "
                        "VALUES (:id, :t, :r, :k, :a, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                    ),
                    {"id": str(uuid.uuid4()), "t": tenant_id, "r": role, "k": key, "a": role in granted},
                )
                out["grants_added"] += 1
    return out


def upgrade():
    bind = op.get_bind()
    log.info("229: access cleanup -> %s", _seed(bind, bind.dialect.name == "postgresql"))


def downgrade():
    bind = op.get_bind()
    keys = ", ".join(f"'{k}'" for k, *_ in NEW_CAPABILITIES)
    bind.execute(sa.text(f"DELETE FROM role_capabilities WHERE capability_key IN ({keys})"))
    bind.execute(sa.text(f"DELETE FROM capabilities WHERE key IN ({keys})"))
