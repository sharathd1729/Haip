"""A company the booking's invoices are billed to (owner, 22 Dec 2026).

- stays.bill_to: {company, address, gstin}; NULL = the guest. Printed on the invoice and receipts instead of the guest.

No new table (stays already has tenant_id + RLS). Idempotent (production runs create_all at startup).

Revision ID: 237
Revises: 236
"""

from alembic import op

revision = "237"
down_revision = "236"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE stays ADD COLUMN IF NOT EXISTS bill_to JSON")


def downgrade():
    op.execute("ALTER TABLE stays DROP COLUMN IF EXISTS bill_to")
