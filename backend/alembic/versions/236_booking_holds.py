"""Unpaid holds (owner, 22 Dec 2026): a booking with nothing paid can be cancelled by itself at a deadline.

- stays.hold_until: the deadline; NULL = no deadline.
- stays.hold_prev_stage_id: the stage the lead was in before this booking marked it Sold, restored on release.

No new table (stays already has tenant_id + RLS). Idempotent (production runs create_all at startup).

Revision ID: 236
Revises: 234
"""

from alembic import op

revision = "236"
down_revision = "234"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE stays ADD COLUMN IF NOT EXISTS hold_until TIMESTAMP WITH TIME ZONE")
    op.execute("ALTER TABLE stays ADD COLUMN IF NOT EXISTS hold_prev_stage_id VARCHAR")
    op.execute("CREATE INDEX IF NOT EXISTS ix_stays_hold_until ON stays (hold_until) WHERE hold_until IS NOT NULL")


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_stays_hold_until")
    op.execute("ALTER TABLE stays DROP COLUMN IF EXISTS hold_prev_stage_id")
    op.execute("ALTER TABLE stays DROP COLUMN IF EXISTS hold_until")
