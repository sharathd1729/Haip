"""Post-checkout guest referrals & loyalty table (End-to-End Lifecycle v2, Phase 4).

Creates tenant-scoped `guest_referrals` with forced RLS matching repo convention.
Single-head migration chaining onto `243` (`ga4_daily_metrics`).

Revision ID: 244
Revises: 243
"""

from alembic import op

revision = "244"
down_revision = "243"
branch_labels = None
depends_on = None

_TABLE = "guest_referrals"


def upgrade():
    bind = op.get_bind()
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.execute("SET LOCAL lock_timeout = '10s'")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS {_TABLE} (
            id                  VARCHAR PRIMARY KEY,
            tenant_id           VARCHAR NOT NULL REFERENCES tenants(id),
            referrer_guest_id   VARCHAR NOT NULL REFERENCES guests(id),
            stay_id             VARCHAR REFERENCES stays(id),
            referral_code       VARCHAR(32) NOT NULL,
            friend_discount_pct INTEGER NOT NULL DEFAULT 10,
            referrer_credit_inr INTEGER NOT NULL DEFAULT 1000,
            uses_count          INTEGER NOT NULL DEFAULT 0,
            credits_earned_inr  INTEGER NOT NULL DEFAULT 0,
            status              VARCHAR(20) NOT NULL DEFAULT 'active',
            created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_guest_referrals_code UNIQUE (tenant_id, referral_code)
        )
    """)
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{_TABLE}_tenant_id ON {_TABLE} (tenant_id)")
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{_TABLE}_referrer_guest_id ON {_TABLE} (referrer_guest_id)")
    if postgres:
        op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {_TABLE} FORCE ROW LEVEL SECURITY")
        op.execute(f"""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_policies WHERE tablename = '{_TABLE}' AND policyname = '{_TABLE}_tenant_isolation'
                ) THEN
                    CREATE POLICY {_TABLE}_tenant_isolation ON {_TABLE}
                    USING (tenant_id = current_setting('app.tenant_id', true)::text);
                END IF;
            END
            $$
        """)


def downgrade():
    op.execute(f"DROP TABLE IF EXISTS {_TABLE}")
