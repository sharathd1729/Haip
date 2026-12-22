"""Lead check: a new number from a call or a chat waits until HAIP has read it (owner, 22 Dec 2026).

- guests.lead_hold: reading | unclear | missed while the person is not counted as a lead yet; NULL = not held.
- guests.lead_held_at: when the number arrived (for someone taken back by a re-check: the day they were counted before).

Set only by services/lead_check.py while the workspace's check is on. No new table (guests already has tenant_id + RLS).
Idempotent (production runs create_all at startup).

Revision ID: 235
Revises: 231
"""

from alembic import op

revision = "235"
down_revision = "231"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE guests ADD COLUMN IF NOT EXISTS lead_hold VARCHAR(20)")
    op.execute("ALTER TABLE guests ADD COLUMN IF NOT EXISTS lead_held_at TIMESTAMP WITH TIME ZONE")
    op.execute("CREATE INDEX IF NOT EXISTS ix_guests_tenant_lead_hold ON guests (tenant_id, lead_hold)")


def downgrade():
    # Held people become leads again before the column that says they are held goes away.
    op.execute(
        "UPDATE guests SET lead_identified_at = COALESCE(lead_held_at, created_at) "
        "WHERE lead_hold IS NOT NULL AND lead_identified_at IS NULL"
    )
    op.execute("DROP INDEX IF EXISTS ix_guests_tenant_lead_hold")
    op.execute("ALTER TABLE guests DROP COLUMN IF EXISTS lead_held_at")
    op.execute("ALTER TABLE guests DROP COLUMN IF EXISTS lead_hold")
