"""Contact type on the person (Leads restructure, spec 3.3): who this person is to the business, kept apart from the sales stage.

- guests.contact_type: guest | partner_collab | vendor | travel_agent | other. NULL = never set = a guest. Set only by a
  person (services/contact_types.py, audited ``guest.contact_type_changed``); only guest + travel_agent count in lead
  metrics, the work queue and the sales views.
- guests.contact_type_dismissed: the suggested type a person waved away, so the same suggestion does not come back. The
  suggestion itself is derived on read from signals HAIP already has (enquiry lead_type, a marketing stage, a business
  broadcast) and is never written into contact_type.

No new table (guests already has tenant_id + RLS). Lost reason already exists (inquiries.lost_reason). Idempotent
(production runs create_all at startup).

Revision ID: 225
Revises: 223
"""

from alembic import op

revision = "225"
down_revision = "223"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE guests ADD COLUMN IF NOT EXISTS contact_type VARCHAR(20)")
    op.execute("ALTER TABLE guests ADD COLUMN IF NOT EXISTS contact_type_dismissed VARCHAR(20)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_guests_tenant_contact_type ON guests (tenant_id, contact_type)")


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_guests_tenant_contact_type")
    op.execute("ALTER TABLE guests DROP COLUMN IF EXISTS contact_type_dismissed")
    op.execute("ALTER TABLE guests DROP COLUMN IF EXISTS contact_type")
