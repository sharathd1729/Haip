"""GA4 daily reporting metrics table (Marketing Studio v2, Phase 3).

Creates tenant-scoped `ga4_daily_metrics` with forced RLS matching migration 198 (`google_surfaces`).
Idempotent (`CREATE TABLE IF NOT EXISTS`).

Revision ID: 243
Revises: 242
"""

from alembic import op

revision = "243"
down_revision = "242"
branch_labels = None
depends_on = None

_TABLE = "ga4_daily_metrics"


def upgrade():
    bind = op.get_bind()
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.execute("SET LOCAL lock_timeout = '10s'")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS {_TABLE} (
            id               VARCHAR PRIMARY KEY,
            tenant_id        VARCHAR NOT NULL REFERENCES tenants(id),
            property_id      VARCHAR(120) NOT NULL,
            day              DATE NOT NULL,
            sessions         INTEGER NOT NULL DEFAULT 0,
            active_users     INTEGER NOT NULL DEFAULT 0,
            conversions      INTEGER NOT NULL DEFAULT 0,
            organic_sessions INTEGER NOT NULL DEFAULT 0,
            paid_sessions    INTEGER NOT NULL DEFAULT 0,
            direct_sessions  INTEGER NOT NULL DEFAULT 0,
            top_landing_pages JSONB,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_ga4_daily_metrics UNIQUE (tenant_id, property_id, day)
        )
    """)
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{_TABLE}_tenant_id ON {_TABLE} (tenant_id)")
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
