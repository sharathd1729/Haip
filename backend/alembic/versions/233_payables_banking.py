"""Accounts Phases 3 and 4 (owner asked 15 Dec 2026 "start phase 3 and 4"): money out (vendors, bill payments, real
gateway fees + Razorpay settlements) and bank (bank accounts, statement imports and lines, matching rules, reconciliations). Bills stay on the
cost rows they already are: ops_expenses and account_expenses gain vendor, bill number, due date and settle columns.

Every new table has tenant_id + ENABLE/FORCE RLS. Idempotent (IF NOT EXISTS, guarded policies) because production runs
create_all at startup.

Revision ID: 233
Revises: 232
"""

from alembic import op

revision = "233"
down_revision = "232"
branch_labels = None
depends_on = None

TABLES = (
    "money_parties", "bill_payments", "bill_payment_lines", "payment_fees", "razorpay_settlements",
    "bank_accounts", "bank_imports", "bank_statement_lines", "bank_match_rules", "bank_reconciliations",
)
_TS = "created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()"


def upgrade():
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS money_parties (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            name VARCHAR(200) NOT NULL, is_vendor BOOLEAN NOT NULL DEFAULT TRUE, is_customer BOOLEAN NOT NULL DEFAULT FALSE,
            gstin VARCHAR(15), state_code VARCHAR(2), pan_enc TEXT, pan_last4 VARCHAR(4), pan_hash VARCHAR(64),
            msme BOOLEAN NOT NULL DEFAULT FALSE, tds_section VARCHAR(12), payment_terms_days INTEGER,
            default_account VARCHAR(60), note TEXT, is_active BOOLEAN NOT NULL DEFAULT TRUE, created_by VARCHAR, {_TS}
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_money_parties_tenant_name ON money_parties (tenant_id, name)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS bill_payments (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            party_id VARCHAR REFERENCES money_parties(id) ON DELETE SET NULL, paid_on DATE NOT NULL,
            account_id VARCHAR NOT NULL, amount NUMERIC(12,2) NOT NULL, tds_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
            tds_section VARCHAR(12), reference VARCHAR(80), note TEXT, status VARCHAR(10) NOT NULL DEFAULT 'posted',
            bank_line_id VARCHAR, voided_by VARCHAR, voided_at TIMESTAMPTZ, created_by VARCHAR, {_TS}
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_bill_payments_tenant_paid ON bill_payments (tenant_id, paid_on)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS bill_payment_lines (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            payment_id VARCHAR NOT NULL REFERENCES bill_payments(id) ON DELETE CASCADE,
            bill_type VARCHAR(10) NOT NULL, bill_ref VARCHAR(80) NOT NULL, amount NUMERIC(12,2) NOT NULL
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_bill_payment_lines_payment_id ON bill_payment_lines (payment_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_bill_payment_lines_bill ON bill_payment_lines (tenant_id, bill_type, bill_ref)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS payment_fees (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            stay_payment_id VARCHAR NOT NULL REFERENCES stay_payments(id) ON DELETE CASCADE,
            fee NUMERIC(12,2) NOT NULL, tax NUMERIC(12,2) NOT NULL DEFAULT 0, settlement_id VARCHAR(40) NOT NULL,
            settled_on DATE, {_TS}
        )
    """)
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_fees_payment ON payment_fees (tenant_id, stay_payment_id)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS razorpay_settlements (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            settlement_id VARCHAR(40) NOT NULL, utr VARCHAR(40), settled_on DATE,
            amount NUMERIC(14,2) NOT NULL DEFAULT 0, fees NUMERIC(12,2) NOT NULL DEFAULT 0,
            tax NUMERIC(12,2) NOT NULL DEFAULT 0, items INTEGER NOT NULL DEFAULT 0, {_TS}
        )
    """)
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_razorpay_settlements_id ON razorpay_settlements (tenant_id, settlement_id)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS bank_accounts (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            ledger_account_id VARCHAR NOT NULL REFERENCES ledger_accounts(id), name VARCHAR(120) NOT NULL,
            bank VARCHAR(20), last4 VARCHAR(4), kind VARCHAR(10) NOT NULL DEFAULT 'current', column_map JSON,
            is_active BOOLEAN NOT NULL DEFAULT TRUE, created_by VARCHAR, {_TS}
        )
    """)
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_accounts_ledger ON bank_accounts (tenant_id, ledger_account_id)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS bank_imports (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            bank_account_id VARCHAR NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE, filename VARCHAR(200),
            rows INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, duplicates INTEGER NOT NULL DEFAULT 0,
            created_by VARCHAR, undone_at TIMESTAMPTZ, {_TS}
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_bank_imports_bank_account_id ON bank_imports (bank_account_id)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS bank_statement_lines (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            bank_account_id VARCHAR NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
            import_id VARCHAR REFERENCES bank_imports(id) ON DELETE SET NULL, line_date DATE NOT NULL,
            description_enc TEXT, reference VARCHAR(80), amount NUMERIC(14,2) NOT NULL, balance NUMERIC(14,2),
            seq INTEGER NOT NULL DEFAULT 0,
            dedupe_key VARCHAR(64) NOT NULL, state VARCHAR(12) NOT NULL DEFAULT 'to_check', match_kind VARCHAR(16),
            match_ref VARCHAR(80), match_detail JSON, suggestion JSON, reason VARCHAR(200), matched_by VARCHAR,
            matched_at TIMESTAMPTZ, reconciliation_id VARCHAR, {_TS}
        )
    """)
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_lines_dedupe ON bank_statement_lines (tenant_id, bank_account_id, dedupe_key)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_bank_lines_account_date ON bank_statement_lines (tenant_id, bank_account_id, line_date)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS bank_match_rules (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            bank_account_id VARCHAR REFERENCES bank_accounts(id) ON DELETE CASCADE, name VARCHAR(120) NOT NULL,
            contains VARCHAR(80) NOT NULL, direction VARCHAR(4) NOT NULL DEFAULT 'any', account_id VARCHAR NOT NULL,
            auto BOOLEAN NOT NULL DEFAULT FALSE, position INTEGER NOT NULL DEFAULT 0,
            is_active BOOLEAN NOT NULL DEFAULT TRUE, created_by VARCHAR, {_TS}
        )
    """)
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS bank_reconciliations (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            bank_account_id VARCHAR NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE, period_end DATE NOT NULL,
            opening NUMERIC(14,2) NOT NULL, closing NUMERIC(14,2) NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'done',
            note TEXT, created_by VARCHAR, undone_by VARCHAR, undone_at TIMESTAMPTZ, {_TS}
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_bank_reconciliations_bank_account_id ON bank_reconciliations (bank_account_id)")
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
    for t in ("account_expenses", "ops_expenses"):
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS party_id VARCHAR REFERENCES money_parties(id) ON DELETE SET NULL")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS bill_number VARCHAR(60)")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS due_on DATE")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS settle VARCHAR(10)")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS paid_from_account_id VARCHAR")
    op.execute("ALTER TABLE account_expenses ADD COLUMN IF NOT EXISTS due_days INTEGER")
    op.execute("ALTER TABLE account_expenses ADD COLUMN IF NOT EXISTS receipt_key VARCHAR")


def downgrade():
    for t in ("account_expenses", "ops_expenses"):
        for c in ("party_id", "bill_number", "due_on", "settle", "paid_from_account_id"):
            op.execute(f"ALTER TABLE {t} DROP COLUMN IF EXISTS {c}")
    op.execute("ALTER TABLE account_expenses DROP COLUMN IF EXISTS due_days")
    op.execute("ALTER TABLE account_expenses DROP COLUMN IF EXISTS receipt_key")
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
