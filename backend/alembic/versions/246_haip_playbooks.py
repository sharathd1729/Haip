"""HAIP Playbooks — native multi-tenant workflow automation tables.

Uses conflict-free table names (`haip_playbooks`, `haip_playbook_runs`, `haip_playbook_step_logs`)
so existing legacy `playbook_runs` (from `lead_workflow.py`) remains completely untouched.
All three tables enforce forced PostgreSQL RLS matching repo convention.

Single-head migration chaining onto `245` (`split_personal_business_whatsapp`).

Revision ID: 246
Revises: 245
"""

from alembic import op

revision = "246"
down_revision = "245"
branch_labels = None
depends_on = None

_TABLES = (
    "haip_playbooks",
    "haip_playbook_runs",
    "haip_playbook_step_logs",
)


def _enable_rls(table: str) -> None:
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(f"""
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_policies WHERE tablename = '{table}' AND policyname = '{table}_tenant_isolation'
            ) THEN
                CREATE POLICY {table}_tenant_isolation ON {table}
                USING (tenant_id = current_setting('app.tenant_id', true)::text);
            END IF;
        END
        $$
    """)


def upgrade():
    bind = op.get_bind()
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.execute("SET LOCAL lock_timeout = '10s'")

    op.execute("""
        CREATE TABLE IF NOT EXISTS haip_playbooks (
            id                   VARCHAR PRIMARY KEY,
            tenant_id            VARCHAR NOT NULL REFERENCES tenants(id),
            name                 VARCHAR(160) NOT NULL,
            description          TEXT,
            category             VARCHAR(60) NOT NULL DEFAULT 'sales',
            is_active            BOOLEAN NOT NULL DEFAULT false,
            trigger_type         VARCHAR(60) NOT NULL,
            trigger_filters_json JSON NOT NULL DEFAULT '{}',
            graph_json           JSON NOT NULL DEFAULT '{}',
            version              INTEGER NOT NULL DEFAULT 1,
            created_by           VARCHAR REFERENCES users(id),
            created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbooks_tenant_id ON haip_playbooks (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbooks_trigger_type ON haip_playbooks (trigger_type)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbooks_is_active ON haip_playbooks (is_active)")

    op.execute("""
        CREATE TABLE IF NOT EXISTS haip_playbook_runs (
            id              VARCHAR PRIMARY KEY,
            tenant_id       VARCHAR NOT NULL REFERENCES tenants(id),
            playbook_id     VARCHAR NOT NULL REFERENCES haip_playbooks(id) ON DELETE CASCADE,
            entity_type     VARCHAR(32) NOT NULL DEFAULT 'lead',
            entity_id       VARCHAR NOT NULL,
            idempotency_key VARCHAR(200) NOT NULL,
            status          VARCHAR(24) NOT NULL DEFAULT 'running',
            current_node_id VARCHAR(120),
            next_run_at     TIMESTAMPTZ,
            context_json    JSON NOT NULL DEFAULT '{}',
            step_count      INTEGER NOT NULL DEFAULT 0,
            cancel_reason   VARCHAR(240),
            started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            completed_at    TIMESTAMPTZ,
            CONSTRAINT uq_haip_playbook_runs_idempotency UNIQUE (tenant_id, idempotency_key)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_runs_tenant_id ON haip_playbook_runs (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_runs_playbook_id ON haip_playbook_runs (playbook_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_runs_entity_id ON haip_playbook_runs (entity_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_runs_status ON haip_playbook_runs (status)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_runs_next_run_at ON haip_playbook_runs (next_run_at)")

    op.execute("""
        CREATE TABLE IF NOT EXISTS haip_playbook_step_logs (
            id            VARCHAR PRIMARY KEY,
            tenant_id     VARCHAR NOT NULL REFERENCES tenants(id),
            run_id        VARCHAR NOT NULL REFERENCES haip_playbook_runs(id) ON DELETE CASCADE,
            playbook_id   VARCHAR NOT NULL REFERENCES haip_playbooks(id) ON DELETE CASCADE,
            node_id       VARCHAR(120) NOT NULL,
            node_type     VARCHAR(40) NOT NULL,
            action_name   VARCHAR(80),
            status        VARCHAR(24) NOT NULL,
            input_json    JSON NOT NULL DEFAULT '{}',
            output_json   JSON NOT NULL DEFAULT '{}',
            error_message TEXT,
            executed_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_step_logs_tenant_id ON haip_playbook_step_logs (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_step_logs_run_id ON haip_playbook_step_logs (run_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_haip_playbook_step_logs_playbook_id ON haip_playbook_step_logs (playbook_id)")

    if postgres:
        for table in _TABLES:
            _enable_rls(table)


def downgrade():
    for table in reversed(_TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table}")
