"""Guest app, staff phones and the operations portal (guest_app, ops_requests, staff_app services).

  * guest_addon_links: also the guest app's one private link per stay; + indemnity (what was signed, the exact words),
    signed_at, rating, rated_at, opened_at
  * guest_addon_orders: + wanted_on (the evening), progress (preparing | on_way | delivered), refund state
  * property_addons.details JSON: photo, included lines, ready-by time, evening picker, new check-in / check-out time
  * ops_items: + request_type, on_way_at, eta_minutes, cause, location (what the guest sees and Results count)
  * ops_item_messages: the chat on one request (guest <-> team)
  * escalation_chains.request_type: a chain for one kind of guest request (NULL = the duty's chain, as before)
  * staff_profiles.app_nonce / app_token_hash: the staff member's private phone page, + staff_app_lookup()
New table: tenant_id NOT NULL, row-level security enabled + forced. Idempotent (production runs create_all at startup).

Revision ID: 238
Revises: 237
"""

from alembic import op

revision = "238"
down_revision = "237"
branch_labels = None
depends_on = None

_COLS = {
    "guest_addon_links": {
        "indemnity": "JSON",
        "signed_at": "TIMESTAMPTZ",
        "rating": "JSON",
        "rated_at": "TIMESTAMPTZ",
        "opened_at": "TIMESTAMPTZ",
    },
    "guest_addon_orders": {"wanted_on": "DATE", "progress": "VARCHAR(12)", "refund_status": "VARCHAR(10)"},
    "property_addons": {"details": "JSON"},
    "ops_items": {
        "request_type": "VARCHAR(30)",
        "on_way_at": "TIMESTAMPTZ",
        "eta_minutes": "INTEGER",
        "cause": "VARCHAR(80)",
        "location": "JSON",
    },
    "escalation_chains": {"request_type": "VARCHAR(30)"},
    "staff_profiles": {"app_nonce": "VARCHAR(32)", "app_token_hash": "VARCHAR(64)"},
}

_MESSAGES = """
    CREATE TABLE IF NOT EXISTS ops_item_messages (
        id          VARCHAR PRIMARY KEY,
        tenant_id   VARCHAR NOT NULL REFERENCES tenants(id),
        item_id     VARCHAR NOT NULL REFERENCES ops_items(id) ON DELETE CASCADE,
        side        VARCHAR(8) NOT NULL,
        author      VARCHAR(120),
        body        TEXT,
        photo_key   VARCHAR,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
"""

_LOOKUP_FN = """
CREATE OR REPLACE FUNCTION staff_app_lookup(p_hash text)
RETURNS TABLE (staff_id text, tenant_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT s.id::text, s.tenant_id::text FROM staff_profiles s WHERE s.app_token_hash = p_hash AND s.active LIMIT 1 $$
"""


def upgrade():
    bind = op.get_bind()
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.execute("SET LOCAL lock_timeout = '10s'")
    for table, cols in _COLS.items():
        have = set() if postgres else {r[1] for r in bind.exec_driver_sql(f"PRAGMA table_info({table})")}
        for col, ddl in cols.items():
            if postgres:
                op.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {ddl}")
            elif col not in have:
                op.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
    op.execute(_MESSAGES if postgres else _MESSAGES.replace("DEFAULT now()", "DEFAULT CURRENT_TIMESTAMP"))
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_ops_item_messages_item ON ops_item_messages (tenant_id, item_id, created_at)"
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_ops_items_stay ON ops_items (tenant_id, stay_id)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_profiles_app_token ON staff_profiles (app_token_hash)")
    if postgres:
        op.execute("ALTER TABLE ops_item_messages ENABLE ROW LEVEL SECURITY")
        op.execute("ALTER TABLE ops_item_messages FORCE ROW LEVEL SECURITY")
        op.execute("""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_policies
                    WHERE tablename = 'ops_item_messages' AND policyname = 'ops_item_messages_tenant_isolation'
                ) THEN
                    CREATE POLICY ops_item_messages_tenant_isolation ON ops_item_messages
                    USING (tenant_id = current_setting('app.tenant_id', true)::text);
                END IF;
            END
            $$
        """)
        op.execute(_LOOKUP_FN)


def downgrade():
    postgres = op.get_bind().dialect.name == "postgresql"
    if postgres:
        op.execute("DROP FUNCTION IF EXISTS staff_app_lookup(text)")
    op.execute("DROP TABLE IF EXISTS ops_item_messages")
    op.execute("DROP INDEX IF EXISTS uq_staff_profiles_app_token")
    op.execute("DROP INDEX IF EXISTS ix_ops_items_stay")
    op.execute("DELETE FROM escalation_chains WHERE request_type IS NOT NULL")  # they would become duty chains
    for table, cols in _COLS.items():
        for col in cols:
            op.execute(f"ALTER TABLE {table} DROP COLUMN {'IF EXISTS ' if postgres else ''}{col}")
