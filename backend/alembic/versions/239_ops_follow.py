"""Operations Phase 1 Step 1: follow sync columns, atomic accept promise, ticket-linked expenses, guest compensations.

  * ops_settings: + auto_work_on, auto_work_from, rules
  * ops_files: + planned, no_show_at
  * ops_jobs: + title, note, finished_by_staff_id, finished_by_user_id, late_told_at, source_key
  * ops_services: + repeat_days, repeat_km, staff_id, checklist
  * ops_defects: + fix_expected_on, confirmed_at, confirmed_by
  * ops_items: + first_promise_at, joined_into_id (FK ops_items.id), new_time_asked_at, late_told_at
  * ops_auto_messages: + told, corrected_at
  * ops_expenses: + ops_item_id (FK ops_items.id)
  * Partial unique indexes on ops_jobs (source_key, open checklist per file+kind) after safe deduplication
  * New table guest_compensations (tenant_id NOT NULL, ENABLE + FORCE ROW LEVEL SECURITY, tenant isolation policy)

Idempotent on both PostgreSQL and SQLite (matching 238_guest_app.py).

Revision ID: 239
Revises: 238
"""

from alembic import op

revision = "239"
down_revision = "238"
branch_labels = None
depends_on = None

_COLS = {
    "ops_settings": {
        "auto_work_on": "BOOLEAN NOT NULL DEFAULT false",
        "auto_work_from": "DATE",
        "rules": "JSON",
    },
    "ops_files": {
        "planned": "JSON",
        "no_show_at": "TIMESTAMPTZ",
    },
    "ops_jobs": {
        "title": "VARCHAR(160)",
        "note": "TEXT",
        "finished_by_staff_id": "VARCHAR",
        "finished_by_user_id": "VARCHAR",
        "late_told_at": "TIMESTAMPTZ",
        "source_key": "VARCHAR(120)",
    },
    "ops_services": {
        "repeat_days": "INTEGER",
        "repeat_km": "INTEGER",
        "staff_id": "VARCHAR",
        "checklist": "JSON",
    },
    "ops_defects": {
        "fix_expected_on": "DATE",
        "confirmed_at": "TIMESTAMPTZ",
        "confirmed_by": "VARCHAR",
    },
    "ops_items": {
        "first_promise_at": "TIMESTAMPTZ",
        "joined_into_id": "VARCHAR REFERENCES ops_items(id) ON DELETE SET NULL",
        "new_time_asked_at": "TIMESTAMPTZ",
        "late_told_at": "TIMESTAMPTZ",
    },
    "ops_auto_messages": {
        "told": "JSON",
        "corrected_at": "TIMESTAMPTZ",
    },
    "ops_expenses": {
        "ops_item_id": "VARCHAR REFERENCES ops_items(id) ON DELETE SET NULL",
    },
}

_GUEST_COMPENSATIONS = """
    CREATE TABLE IF NOT EXISTS guest_compensations (
        id              VARCHAR PRIMARY KEY,
        tenant_id       VARCHAR NOT NULL REFERENCES tenants(id),
        stay_id         VARCHAR NOT NULL REFERENCES stays(id) ON DELETE CASCADE,
        ops_item_id     VARCHAR REFERENCES ops_items(id) ON DELETE SET NULL,
        kind            VARCHAR(24) NOT NULL,
        amount_paise    INTEGER NOT NULL,
        reason          TEXT NOT NULL,
        status          VARCHAR(12) NOT NULL DEFAULT 'pending',
        approved_by     VARCHAR REFERENCES users(id) ON DELETE SET NULL,
        approved_at     TIMESTAMPTZ,
        ledger_entry_id VARCHAR REFERENCES ledger_entries(id) ON DELETE SET NULL,
        created_by      VARCHAR,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )
"""


def _dedupe_open_checklists(bind) -> None:
    """Keep the open readiness/return/inspection job with the most filled items per (file_id, kind); cancel extras."""
    rows = bind.exec_driver_sql(
        """
        SELECT j.id, j.file_id, j.kind,
               (SELECT COUNT(*) FROM ops_job_items ji WHERE ji.job_id = j.id AND ji.status != 'pending') AS filled
        FROM ops_jobs j
        WHERE j.status = 'open'
          AND j.file_id IS NOT NULL
          AND j.kind IN ('readiness', 'return', 'inspection')
        ORDER BY j.file_id, j.kind, filled DESC, j.created_at DESC, j.id DESC
        """
    ).fetchall()
    seen: set[tuple[str, str]] = set()
    to_cancel: list[str] = []
    for job_id, file_id, kind, _filled in rows:
        key = (file_id, kind)
        if key in seen:
            to_cancel.append(job_id)
        else:
            seen.add(key)
    for job_id in to_cancel:
        bind.exec_driver_sql("UPDATE ops_jobs SET status = 'cancelled' WHERE id = :id", {"id": job_id})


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
                sqlite_ddl = ddl.replace("DEFAULT false", "DEFAULT 0")
                op.execute(f"ALTER TABLE {table} ADD COLUMN {col} {sqlite_ddl}")

    _dedupe_open_checklists(bind)

    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_ops_jobs_source_key "
        "ON ops_jobs (tenant_id, source_key) WHERE source_key IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_ops_jobs_open_checklist "
        "ON ops_jobs (file_id, kind) "
        "WHERE status = 'open' AND kind IN ('readiness', 'return', 'inspection') AND file_id IS NOT NULL"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_ops_expenses_ops_item ON ops_expenses (tenant_id, ops_item_id)"
    )

    op.execute(
        _GUEST_COMPENSATIONS
        if postgres
        else _GUEST_COMPENSATIONS.replace("DEFAULT now()", "DEFAULT CURRENT_TIMESTAMP")
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_guest_compensations_stay ON guest_compensations (tenant_id, stay_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_guest_compensations_item ON guest_compensations (tenant_id, ops_item_id)"
    )

    if postgres:
        op.execute("ALTER TABLE guest_compensations ENABLE ROW LEVEL SECURITY")
        op.execute("ALTER TABLE guest_compensations FORCE ROW LEVEL SECURITY")
        op.execute(
            """
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_policies
                    WHERE tablename = 'guest_compensations' AND policyname = 'guest_compensations_tenant_isolation'
                ) THEN
                    CREATE POLICY guest_compensations_tenant_isolation ON guest_compensations
                    USING (tenant_id = current_setting('app.tenant_id', true)::text);
                END IF;
            END
            $$
            """
        )


def downgrade():
    postgres = op.get_bind().dialect.name == "postgresql"
    if postgres:
        op.execute("DROP POLICY IF EXISTS guest_compensations_tenant_isolation ON guest_compensations")
    op.execute("DROP INDEX IF EXISTS ix_guest_compensations_item")
    op.execute("DROP INDEX IF EXISTS ix_guest_compensations_stay")
    op.execute("DROP TABLE IF EXISTS guest_compensations")
    op.execute("DROP INDEX IF EXISTS ix_ops_expenses_ops_item")
    op.execute("DROP INDEX IF EXISTS uq_ops_jobs_open_checklist")
    op.execute("DROP INDEX IF EXISTS uq_ops_jobs_source_key")
    for table, cols in _COLS.items():
        for col in cols:
            op.execute(f"ALTER TABLE {table} DROP COLUMN {'IF EXISTS ' if postgres else ''}{col}")
