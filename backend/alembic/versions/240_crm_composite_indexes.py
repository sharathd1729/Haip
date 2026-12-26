"""CRM list speed (Perf Pass B): four composite indexes.

  * inquiries (tenant_id, created_at DESC, id DESC)   the newest-first Leads board and its paging
  * inquiries (tenant_id, stage_id, updated_at DESC)  one stage's list, last changed first (and stage-ids)
  * conversations (tenant_id, inquiry_id)             a lead's conversations
  * messages (tenant_id, conversation_id, direction, created_at)  response time, last inbound, unread

Plain CREATE INDEX IF NOT EXISTS under a 10 s lock timeout (like 239 and 016: CONCURRENTLY cannot run inside the
migration's transaction). Idempotent on PostgreSQL and SQLite; the downgrade drops each with DROP INDEX IF EXISTS.

Revision ID: 240
Revises: 239
"""

from alembic import op

revision = "240"
down_revision = "239"
branch_labels = None
depends_on = None

_INDEXES = (
    ("ix_inquiries_tenant_created_id", "inquiries", "tenant_id, created_at DESC, id DESC"),
    ("ix_inquiries_tenant_stage_id_updated", "inquiries", "tenant_id, stage_id, updated_at DESC"),
    ("ix_conversations_tenant_inquiry", "conversations", "tenant_id, inquiry_id"),
    ("ix_messages_tenant_conv_dir_created", "messages", "tenant_id, conversation_id, direction, created_at"),
)


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '10s'")
    for name, table, columns in _INDEXES:
        op.execute(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({columns})")


def downgrade() -> None:
    for name, _, _ in reversed(_INDEXES):
        op.execute(f"DROP INDEX IF EXISTS {name}")
