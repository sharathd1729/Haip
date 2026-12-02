"""The "Unassigned" placeholder property takes the workspace's own kind of property instead of a fixed 'caravan'.

vehicle_pool.placeholder_property created it with type='caravan' in every workspace, so a villa business had a
"caravan" that caravan-only code (per-km pricing, the invoice-note migration 222) treated as a vehicle. New
placeholders now take the workspace's most common real type; this fixes existing ones in workspaces that have no
real caravan. Decided by data, never by tenant name. Idempotent; PostgreSQL only (SQLite tests build from models).

Revision ID: 223
Revises: 222
"""

from alembic import op

revision = "223"
down_revision = "222"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute("""
        UPDATE properties p
           SET type = real.t
          FROM (SELECT tenant_id, mode() WITHIN GROUP (ORDER BY type) AS t
                  FROM properties
                 WHERE lower(btrim(name)) NOT LIKE 'unassigned%' AND type IS NOT NULL
                 GROUP BY tenant_id
                HAVING bool_and(type <> 'caravan')) real
         WHERE p.tenant_id = real.tenant_id
           AND lower(btrim(p.name)) LIKE 'unassigned%'
           AND p.type = 'caravan'
    """)


def downgrade():
    pass  # the old 'caravan' type was wrong for these workspaces; nothing worth restoring
