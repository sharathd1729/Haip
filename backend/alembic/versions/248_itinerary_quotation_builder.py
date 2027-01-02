"""Self-Service Itinerary & Structured Quotation Builder tables.

Creates tenant-scoped tables with forced PostgreSQL RLS matching repo convention:
  * itinerary_tenant_configs
  * itinerary_templates
  * itinerary_quotes

Single-head migration chaining onto `247` (`kb_unanswered_questions`).

Revision ID: 248
Revises: 247
"""

from alembic import op

revision = "248"
down_revision = "247"
branch_labels = None
depends_on = None

_TABLES = (
    "itinerary_tenant_configs",
    "itinerary_templates",
    "itinerary_quotes",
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
        CREATE TABLE IF NOT EXISTS itinerary_tenant_configs (
            id                  VARCHAR PRIMARY KEY,
            tenant_id           VARCHAR NOT NULL REFERENCES tenants(id),
            origin_name         VARCHAR(120) NOT NULL DEFAULT 'Base Location',
            origin_lat          VARCHAR(32) NOT NULL DEFAULT '12.9716',
            origin_lng          VARCHAR(32) NOT NULL DEFAULT '77.5946',
            theme_json          JSON NOT NULL DEFAULT '{}',
            pricing_rules_json  JSON NOT NULL DEFAULT '{}',
            inclusions_json     JSON NOT NULL DEFAULT '{}',
            terms_json          JSON NOT NULL DEFAULT '{}',
            caravans_json       JSON NOT NULL DEFAULT '[]',
            contact_footer_json JSON NOT NULL DEFAULT '{}',
            created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_itinerary_tenant_configs_tenant UNIQUE (tenant_id)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_itinerary_tenant_configs_tenant_id ON itinerary_tenant_configs (tenant_id)")

    op.execute("""
        CREATE TABLE IF NOT EXISTS itinerary_templates (
            id                        VARCHAR PRIMARY KEY,
            tenant_id                 VARCHAR NOT NULL REFERENCES tenants(id),
            slug                      VARCHAR(100) NOT NULL,
            name                      VARCHAR(160) NOT NULL,
            subtitle                  VARCHAR(280),
            category                  VARCHAR(60) NOT NULL DEFAULT 'circuit',
            stops_json                JSON NOT NULL DEFAULT '[]',
            default_days              INTEGER NOT NULL DEFAULT 2,
            days_json                 JSON NOT NULL DEFAULT '[]',
            stay_type                 VARCHAR(40) NOT NULL DEFAULT 'partner_estate',
            default_parking_per_night INTEGER NOT NULL DEFAULT 0,
            interstate                BOOLEAN NOT NULL DEFAULT false,
            default_permits_note      TEXT,
            hero_image_url            VARCHAR(500),
            is_active                 BOOLEAN NOT NULL DEFAULT true,
            sort_order                INTEGER NOT NULL DEFAULT 0,
            created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_itinerary_templates_tenant_slug UNIQUE (tenant_id, slug)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_itinerary_templates_tenant_id ON itinerary_templates (tenant_id)")

    op.execute("""
        CREATE TABLE IF NOT EXISTS itinerary_quotes (
            id                     VARCHAR PRIMARY KEY,
            tenant_id              VARCHAR NOT NULL REFERENCES tenants(id),
            inquiry_id             VARCHAR REFERENCES inquiries(id),
            booking_id             VARCHAR REFERENCES stays(id),
            template_id            VARCHAR REFERENCES itinerary_templates(id),
            created_by             VARCHAR REFERENCES users(id),
            quote_ref              VARCHAR(64) NOT NULL,
            share_token            VARCHAR(64) NOT NULL,
            valid_until            VARCHAR(32),
            guest_name             VARCHAR(160),
            guest_phone            VARCHAR(40),
            guest_email            VARCHAR(160),
            title                  VARCHAR(200) NOT NULL DEFAULT 'Custom Itinerary',
            subtitle               VARCHAR(320),
            route_label            VARCHAR(320),
            departure_date         VARCHAR(32),
            duration_days          INTEGER NOT NULL DEFAULT 2,
            guest_count            INTEGER NOT NULL DEFAULT 4,
            caravan_key            VARCHAR(80),
            caravan_name           VARCHAR(160),
            stops_json             JSON NOT NULL DEFAULT '[]',
            route_geometry_json    JSON,
            config_snapshot_json   JSON NOT NULL DEFAULT '{}',
            days_json              JSON NOT NULL DEFAULT '[]',
            selected_kits          JSON NOT NULL DEFAULT '[]',
            pricing_overrides_json JSON NOT NULL DEFAULT '{}',
            computed_quote_json    JSON NOT NULL DEFAULT '{}',
            custom_notes_json      JSON NOT NULL DEFAULT '{}',
            edit_history_json      JSON NOT NULL DEFAULT '[]',
            status                 VARCHAR(32) NOT NULL DEFAULT 'draft',
            origin                 VARCHAR(40) NOT NULL DEFAULT 'staff_desk',
            created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_itinerary_quotes_tenant_ref UNIQUE (tenant_id, quote_ref),
            CONSTRAINT uq_itinerary_quotes_share_token UNIQUE (share_token)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_itinerary_quotes_tenant_id ON itinerary_quotes (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_itinerary_quotes_inquiry_id ON itinerary_quotes (inquiry_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_itinerary_quotes_booking_id ON itinerary_quotes (booking_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_itinerary_quotes_share_token ON itinerary_quotes (share_token)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_itinerary_quotes_status ON itinerary_quotes (status)")

    if postgres:
        for table in _TABLES:
            _enable_rls(table)


def downgrade():
    for table in reversed(_TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table}")
