"""Repair: the expense columns that 233 and 234 added but production never got.

Production sits at 240 with ops_expenses and account_expenses missing party_id, bill_number, due_on, settle and
paid_from_account_id (233), and account_expenses missing due_days, receipt_key, bill_state, receipt_amount and
source_ref (233/234), while the other tables those migrations touched are fine. Every query on those tables 503s
(`column ops_expenses.party_id does not exist`). Alembic will not rerun 233/234, so this repeats their ALTERs.
Idempotent (ADD COLUMN IF NOT EXISTS), so it is a no-op wherever 233/234 did apply.

Revision ID: 241
Revises: 240
"""

from alembic import op

revision = "241"
down_revision = "240"
branch_labels = None
depends_on = None


def upgrade():
    for t in ("account_expenses", "ops_expenses"):
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS party_id VARCHAR REFERENCES money_parties(id) ON DELETE SET NULL")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS bill_number VARCHAR(60)")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS due_on DATE")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS settle VARCHAR(10)")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS paid_from_account_id VARCHAR")
    for col in ("due_days INTEGER", "receipt_key VARCHAR", "bill_state VARCHAR(10)",
                "receipt_amount NUMERIC(12,2)", "source_ref VARCHAR(160)"):
        op.execute(f"ALTER TABLE account_expenses ADD COLUMN IF NOT EXISTS {col}")
    op.execute("CREATE INDEX IF NOT EXISTS ix_account_expenses_source_ref ON account_expenses (tenant_id, source_ref)")


def downgrade():
    # Nothing to undo: 233/234 own these columns and their downgrades drop them.
    pass
