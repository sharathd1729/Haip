"""Accounts: overheads that belong to no single booking (salaries, rent, insurance...). tenant_id + forced RLS.

A monthly row counts once a month from spent_on until ends_on; nothing is copied per month (services/accounts_pnl.py).
Idempotent (IF NOT EXISTS, guarded policy) because production runs create_all at startup.

Revision ID: 230
Revises: 229
"""
from alembic import op

revision = "230"
down_revision = "229"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE IF NOT EXISTS account_expenses (
            id           VARCHAR PRIMARY KEY,
            tenant_id    VARCHAR NOT NULL REFERENCES tenants(id),
            label        VARCHAR(200) NOT NULL,
            category     VARCHAR(30) NOT NULL,
            amount       NUMERIC(12, 2) NOT NULL,
            gst_amount   NUMERIC(12, 2),
            spent_on     DATE NOT NULL,
            repeats      VARCHAR(10) NOT NULL DEFAULT 'none',
            ends_on      DATE,
            property_id  VARCHAR REFERENCES properties(id) ON DELETE SET NULL,
            vendor       VARCHAR(120),
            note         TEXT,
            created_by   VARCHAR,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_account_expenses_tenant_id ON account_expenses (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_account_expenses_tenant_spent ON account_expenses (tenant_id, spent_on)")
    op.execute("ALTER TABLE account_expenses ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE account_expenses FORCE ROW LEVEL SECURITY")
    op.execute("""
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'account_expenses'
                           AND policyname = 'account_expenses_tenant_isolation') THEN
                CREATE POLICY account_expenses_tenant_isolation ON account_expenses
                USING (tenant_id = current_setting('app.tenant_id', true)::text);
            END IF;
        END
        $$
    """)


def downgrade():
    op.execute("DROP TABLE IF EXISTS account_expenses")
