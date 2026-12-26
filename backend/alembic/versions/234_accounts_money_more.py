"""Accounts Phases 3 and 4, the rest of the plan (owner 15 Dec 2026, "Build them all"): approvals, petty cash, OTA
payouts, vendor bank details + customer link (netting), vendor advances, bills from a mailbox, bank rules that split a
cost by nights.

- ``approval_requests``: one document waiting for a person's OK (bill, bill payment, manual journal, refund, deposit
  deduction), the steps it needs and who decided.
- ``petty_floats`` / ``petty_vouchers`` / ``petty_counts``: a cash float held by a named person, its numbered vouchers
  (each spend needs a receipt and a reviewer before it counts) and month-end counts.
- ``ota_payouts`` / ``ota_payout_lines``: what an OTA paid out, with commission, GST on it, TDS 194-O and TCS, per booking.
- New columns: vendor bank details (account number encrypted) and the guest a vendor also is; a bill's state (draft
  from the bills mailbox, waiting for approval, rejected), the amount read from its receipt and the mail it came from;
  a bill payment's kind (payment | advance | netting) and the guest payment a netting made; a bank rule's split.

Every new table has tenant_id + ENABLE/FORCE RLS. Idempotent (IF NOT EXISTS, guarded policies).

Revision ID: 234
Revises: 233
"""

from alembic import op

revision = "234"
down_revision = "233"
branch_labels = None
depends_on = None

TABLES = ("approval_requests", "petty_floats", "petty_vouchers", "petty_counts", "ota_payouts", "ota_payout_lines")
_TS = "created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()"


def upgrade():
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS approval_requests (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            doc_type VARCHAR(20) NOT NULL, doc_ref VARCHAR(120) NOT NULL, amount NUMERIC(14,2) NOT NULL DEFAULT 0,
            summary VARCHAR(300), payload JSON, steps JSON, step INTEGER NOT NULL DEFAULT 0,
            status VARCHAR(10) NOT NULL DEFAULT 'pending', submitted_by VARCHAR, decided_by VARCHAR,
            decided_at TIMESTAMPTZ, reason VARCHAR(300), {_TS}
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_approval_requests_doc ON approval_requests (tenant_id, doc_type, doc_ref)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_approval_requests_status ON approval_requests (tenant_id, status)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS petty_floats (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id), name VARCHAR(120) NOT NULL,
            ledger_account_id VARCHAR NOT NULL, holder_name VARCHAR(120), holder_user_id VARCHAR,
            holder_staff_id VARCHAR, property_id VARCHAR, fixed_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
            is_active BOOLEAN NOT NULL DEFAULT TRUE, created_by VARCHAR, {_TS}
        )
    """)
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS petty_vouchers (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            float_id VARCHAR NOT NULL REFERENCES petty_floats(id) ON DELETE CASCADE, number VARCHAR(30) NOT NULL,
            voucher_date DATE NOT NULL, direction VARCHAR(3) NOT NULL, amount NUMERIC(12,2) NOT NULL,
            gst_amount NUMERIC(12,2), category VARCHAR(40), label VARCHAR(200), from_account_id VARCHAR,
            receipt_key VARCHAR, status VARCHAR(10) NOT NULL DEFAULT 'pending', source VARCHAR(10) NOT NULL DEFAULT 'manual',
            ops_expense_id VARCHAR, account_expense_id VARCHAR, property_id VARCHAR, submitted_by VARCHAR,
            submitted_staff_id VARCHAR,
            reviewed_by VARCHAR, reviewed_at TIMESTAMPTZ, reason VARCHAR(300), note TEXT, {_TS}
        )
    """)
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_petty_vouchers_number ON petty_vouchers (tenant_id, float_id, number)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_petty_vouchers_float_date ON petty_vouchers (tenant_id, float_id, voucher_date)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS petty_counts (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            float_id VARCHAR NOT NULL REFERENCES petty_floats(id) ON DELETE CASCADE, counted_on DATE NOT NULL,
            counted NUMERIC(12,2) NOT NULL, book NUMERIC(12,2) NOT NULL, difference NUMERIC(12,2) NOT NULL,
            note TEXT, created_by VARCHAR, {_TS}
        )
    """)
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS ota_payouts (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id), channel VARCHAR(40) NOT NULL,
            payout_date DATE NOT NULL, reference VARCHAR(80), gross NUMERIC(14,2) NOT NULL DEFAULT 0,
            commission NUMERIC(12,2) NOT NULL DEFAULT 0, commission_gst NUMERIC(12,2) NOT NULL DEFAULT 0,
            tds NUMERIC(12,2) NOT NULL DEFAULT 0, tcs NUMERIC(12,2) NOT NULL DEFAULT 0,
            other NUMERIC(12,2) NOT NULL DEFAULT 0, net NUMERIC(14,2) NOT NULL DEFAULT 0, account_id VARCHAR,
            source VARCHAR(10) NOT NULL DEFAULT 'typed', filename VARCHAR(200), status VARCHAR(10) NOT NULL DEFAULT 'posted',
            note TEXT, created_by VARCHAR, {_TS}
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_ota_payouts_date ON ota_payouts (tenant_id, payout_date)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS ota_payout_lines (
            id VARCHAR PRIMARY KEY, tenant_id VARCHAR NOT NULL REFERENCES tenants(id),
            payout_id VARCHAR NOT NULL REFERENCES ota_payouts(id) ON DELETE CASCADE, stay_id VARCHAR,
            booking_ref VARCHAR(80), guest VARCHAR(120), gross NUMERIC(12,2) NOT NULL DEFAULT 0,
            commission NUMERIC(12,2) NOT NULL DEFAULT 0, commission_gst NUMERIC(12,2) NOT NULL DEFAULT 0,
            tds NUMERIC(12,2) NOT NULL DEFAULT 0, tcs NUMERIC(12,2) NOT NULL DEFAULT 0, {_TS}
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_ota_payout_lines_payout ON ota_payout_lines (payout_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_ota_payout_lines_stay ON ota_payout_lines (tenant_id, stay_id)")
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
    for col in ("bank_holder VARCHAR(120)", "bank_ifsc VARCHAR(11)", "bank_enc TEXT", "bank_last4 VARCHAR(4)",
                "has_upi BOOLEAN NOT NULL DEFAULT FALSE", "guest_id VARCHAR"):
        op.execute(f"ALTER TABLE money_parties ADD COLUMN IF NOT EXISTS {col}")
    for col in ("bill_state VARCHAR(10)", "receipt_amount NUMERIC(12,2)", "source_ref VARCHAR(160)"):
        op.execute(f"ALTER TABLE account_expenses ADD COLUMN IF NOT EXISTS {col}")
    op.execute("CREATE INDEX IF NOT EXISTS ix_account_expenses_source_ref ON account_expenses (tenant_id, source_ref)")
    op.execute("ALTER TABLE bill_payments ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'payment'")
    op.execute("ALTER TABLE bill_payments ADD COLUMN IF NOT EXISTS stay_payment_id VARCHAR")
    op.execute("ALTER TABLE bank_match_rules ADD COLUMN IF NOT EXISTS split VARCHAR(10)")


def downgrade():
    op.execute("ALTER TABLE bank_match_rules DROP COLUMN IF EXISTS split")
    for c in ("kind", "stay_payment_id"):
        op.execute(f"ALTER TABLE bill_payments DROP COLUMN IF EXISTS {c}")
    op.execute("DROP INDEX IF EXISTS ix_account_expenses_source_ref")
    for c in ("bill_state", "receipt_amount", "source_ref"):
        op.execute(f"ALTER TABLE account_expenses DROP COLUMN IF EXISTS {c}")
    for c in ("bank_holder", "bank_ifsc", "bank_enc", "bank_last4", "has_upi", "guest_id"):
        op.execute(f"ALTER TABLE money_parties DROP COLUMN IF EXISTS {c}")
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
