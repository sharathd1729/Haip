"""Knowledge Base Auto-Learning 'Unanswered Questions' queue table.

Tenant-scoped `kb_unanswered_questions` with forced PostgreSQL RLS.
Single-head migration chaining onto `246` (`haip_playbooks`).

Revision ID: 247
Revises: 246
"""

from alembic import op

revision = "247"
down_revision = "246"
branch_labels = None
depends_on = None

_TABLE = "kb_unanswered_questions"


def upgrade():
    bind = op.get_bind()
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.execute("SET LOCAL lock_timeout = '10s'")

    op.execute(f"""
        CREATE TABLE IF NOT EXISTS {_TABLE} (
            id                   VARCHAR PRIMARY KEY,
            tenant_id            VARCHAR NOT NULL REFERENCES tenants(id),
            property_id          VARCHAR REFERENCES properties(id),
            channel              VARCHAR(32) NOT NULL DEFAULT 'whatsapp',
            guest_question       TEXT NOT NULL,
            normalized_hash      VARCHAR(64) NOT NULL,
            occurrence_count     INTEGER NOT NULL DEFAULT 1,
            sample_inquiry_id    VARCHAR,
            sample_thread_id     VARCHAR,
            suggested_answer     TEXT,
            status               VARCHAR(20) NOT NULL DEFAULT 'pending',
            approved_kb_entry_id VARCHAR REFERENCES knowledge_entries(id),
            reviewed_by          VARCHAR REFERENCES users(id),
            created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{_TABLE}_tenant_id ON {_TABLE} (tenant_id)")
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{_TABLE}_dedup ON {_TABLE} (tenant_id, normalized_hash, status)")
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{_TABLE}_queue ON {_TABLE} (tenant_id, status, occurrence_count)")
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{_TABLE}_sample_thread_id ON {_TABLE} (sample_thread_id)")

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
