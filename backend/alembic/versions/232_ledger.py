"""Accounts ledger, Phase 1 (owner approved the plan 15 Dec 2026): ledger_books, ledger_accounts, ledger_journals,
ledger_entries, ledger_lines. Every table has tenant_id + ENABLE/FORCE RLS.

The database refuses a POSTED entry whose debits and credits differ: a deferred constraint trigger on ledger_lines and
ledger_entries checks the sum at commit. One live posted entry per HAIP record (partial unique index). Idempotent (IF NOT
EXISTS, guarded policies and trigger) because production runs create_all at startup.

Revision ID: 232
Revises: 231
"""

from alembic import op

revision = "232"
down_revision = "235"
branch_labels = None
depends_on = None

TABLES = ("ledger_books", "ledger_accounts", "ledger_journals", "ledger_entries", "ledger_lines")


def upgrade():
    op.execute("""
        CREATE TABLE IF NOT EXISTS ledger_books (
            id            VARCHAR PRIMARY KEY,
            tenant_id     VARCHAR NOT NULL REFERENCES tenants(id),
            start_on      DATE NOT NULL,
            status        VARCHAR(12) NOT NULL DEFAULT 'active',
            last_sync_at  VARCHAR(40),
            last_sync     JSON,
            created_by    VARCHAR,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_ledger_books_tenant UNIQUE (tenant_id)
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS ledger_accounts (
            id          VARCHAR PRIMARY KEY,
            tenant_id   VARCHAR NOT NULL REFERENCES tenants(id),
            code        VARCHAR(10) NOT NULL,
            name        VARCHAR(120) NOT NULL,
            kind        VARCHAR(10) NOT NULL,
            group_key   VARCHAR(30) NOT NULL,
            system_key  VARCHAR(60),
            is_active   BOOLEAN NOT NULL DEFAULT TRUE,
            note        TEXT,
            created_by  VARCHAR,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_ledger_accounts_code UNIQUE (tenant_id, code),
            CONSTRAINT ck_ledger_accounts_kind CHECK (kind IN ('asset','liability','equity','income','expense'))
        )
    """)
    op.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_accounts_system_key ON ledger_accounts (tenant_id, system_key)
        WHERE system_key IS NOT NULL
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS ledger_journals (
            id           VARCHAR PRIMARY KEY,
            tenant_id    VARCHAR NOT NULL REFERENCES tenants(id),
            code         VARCHAR(6) NOT NULL,
            name         VARCHAR(60) NOT NULL,
            next_number  INTEGER NOT NULL DEFAULT 1,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_ledger_journals_code UNIQUE (tenant_id, code)
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS ledger_entries (
            id              VARCHAR PRIMARY KEY,
            tenant_id       VARCHAR NOT NULL REFERENCES tenants(id),
            journal_id      VARCHAR NOT NULL REFERENCES ledger_journals(id),
            number          VARCHAR(20),
            entry_date      DATE NOT NULL,
            status          VARCHAR(10) NOT NULL DEFAULT 'draft',
            source_type     VARCHAR(30) NOT NULL,
            source_id       VARCHAR(80) NOT NULL,
            source_version  VARCHAR(64),
            reversal_of     VARCHAR,
            reversed_by     VARCHAR,
            reverse_on      DATE,
            memo            VARCHAR(300),
            posted_at       VARCHAR(40),
            created_by      VARCHAR,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT ck_ledger_entries_status CHECK (status IN ('draft','posted','reversed'))
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_ledger_entries_tenant_date ON ledger_entries (tenant_id, entry_date)")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_ledger_entries_tenant_source ON ledger_entries (tenant_id, source_type, source_id)"
    )
    op.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_entries_live_source ON ledger_entries (tenant_id, source_type, source_id)
        WHERE status = 'posted' AND reversal_of IS NULL AND source_type <> 'manual'
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS ledger_lines (
            id           VARCHAR PRIMARY KEY,
            tenant_id    VARCHAR NOT NULL REFERENCES tenants(id),
            entry_id     VARCHAR NOT NULL REFERENCES ledger_entries(id) ON DELETE CASCADE,
            account_id   VARCHAR NOT NULL REFERENCES ledger_accounts(id),
            debit        NUMERIC(14, 2) NOT NULL DEFAULT 0,
            credit       NUMERIC(14, 2) NOT NULL DEFAULT 0,
            property_id  VARCHAR,
            stay_id      VARCHAR,
            text         VARCHAR(200),
            line_no      INTEGER NOT NULL DEFAULT 0,
            CONSTRAINT ck_ledger_lines_one_side CHECK (debit >= 0 AND credit >= 0 AND NOT (debit > 0 AND credit > 0))
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_ledger_lines_entry ON ledger_lines (entry_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_ledger_lines_tenant_account ON ledger_lines (tenant_id, account_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_ledger_lines_tenant_stay ON ledger_lines (tenant_id, stay_id)")
    for t in TABLES:
        op.execute(f"CREATE INDEX IF NOT EXISTS ix_{t}_tenant_id ON {t} (tenant_id)")
        op.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY")
        op.execute(f"""
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = '{t}'
                               AND policyname = '{t}_tenant_isolation') THEN
                    CREATE POLICY {t}_tenant_isolation ON {t}
                    USING (tenant_id = current_setting('app.tenant_id', true)::text);
                END IF;
            END
            $$
        """)
    # Debits = credits on every posted entry, checked at commit (deferred), whichever table changed.
    op.execute("""
        CREATE OR REPLACE FUNCTION ledger_entry_balanced() RETURNS trigger AS $$
        DECLARE
            eid VARCHAR;
            st VARCHAR;
            diff NUMERIC;
        BEGIN
            IF TG_TABLE_NAME = 'ledger_lines' THEN
                eid := COALESCE(NEW.entry_id, OLD.entry_id);
            ELSE
                eid := COALESCE(NEW.id, OLD.id);
            END IF;
            SELECT status INTO st FROM ledger_entries WHERE id = eid;
            IF st IS NULL OR st = 'draft' THEN
                RETURN NULL;
            END IF;
            SELECT COALESCE(SUM(debit), 0) - COALESCE(SUM(credit), 0) INTO diff FROM ledger_lines WHERE entry_id = eid;
            IF diff <> 0 THEN
                RAISE EXCEPTION 'ledger entry % does not balance (debits - credits = %)', eid, diff;
            END IF;
            RETURN NULL;
        END
        $$ LANGUAGE plpgsql
    """)
    op.execute("""
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ledger_lines_balanced') THEN
                CREATE CONSTRAINT TRIGGER ledger_lines_balanced AFTER INSERT OR UPDATE OR DELETE ON ledger_lines
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_entry_balanced();
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ledger_entries_balanced') THEN
                CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT OR UPDATE ON ledger_entries
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_entry_balanced();
            END IF;
        END
        $$
    """)


def downgrade():
    op.execute("DROP TABLE IF EXISTS ledger_lines")
    op.execute("DROP TABLE IF EXISTS ledger_entries")
    op.execute("DROP TABLE IF EXISTS ledger_journals")
    op.execute("DROP TABLE IF EXISTS ledger_accounts")
    op.execute("DROP TABLE IF EXISTS ledger_books")
    op.execute("DROP FUNCTION IF EXISTS ledger_entry_balanced()")
