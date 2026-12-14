"""A duplicate enquiry folded into the person's main one (owner, 13 Dec 2026, Rathaa).

When HAIP finds that two records are the same person (identity_resolution.merge_guests: a number typed in an Instagram
chat matches someone who called), each record's open enquiry used to stay a card of its own, so one person showed twice
in the Leads list. The merge now folds the duplicate into the person's main card (identity_resolution._fold_open_inquiries)
and the duplicate is hidden like every other hidden enquiry (qualification_status 'unqualified').

- inquiries.folded_into_id: the card it was folded into. Set only by a merge, cleared by undoing that merge. A folded card
  is never spam: spam counts leave it out, and lead_qualification_service never re-evaluates it.

No new table (inquiries already has tenant_id + RLS). Idempotent (production runs create_all at startup).

Revision ID: 231
Revises: 230
"""

from alembic import op

revision = "231"
down_revision = "230"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS folded_into_id VARCHAR")
    op.execute("CREATE INDEX IF NOT EXISTS ix_inquiries_folded_into_id ON inquiries (folded_into_id)")


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_inquiries_folded_into_id")
    op.execute("ALTER TABLE inquiries DROP COLUMN IF EXISTS folded_into_id")
