"""Personal and business WhatsApp are two chats per guest (owner, 28 Dec 2026).

099 allowed one open conversation per guest + channel, and both numbers are channel "whatsapp": a broadcast from the
business number landed in the read-only mirror of a staff phone. The same index now counts the mirror
(source = 'personal_bridge') separately, so a guest can have one open chat of each kind. No row is changed here:
scripts/split_personal_business_whatsapp.py moves the messages already in the wrong chat.

Run it BEFORE the new code starts, and never run the OLD code once guests have both chats open: it can pick the mirror
for a message to the business number, turn it into a second business chat and lose the message on this index. Deploy and
rollback order: DEPLOY.md, "Two WhatsApp chats per guest".

Revision ID: 245
Revises: 244
"""

from alembic import op

revision = "245"
down_revision = "244"
branch_labels = None
depends_on = None

_INDEX = "ix_conversations_one_open_per_guest_channel"


def _pg() -> bool:
    return op.get_bind().dialect.name == "postgresql"


def upgrade() -> None:
    if _pg():
        op.execute("SET LOCAL lock_timeout = '10s'")
    op.execute(f"DROP INDEX IF EXISTS {_INDEX}")
    op.execute(
        f"CREATE UNIQUE INDEX {_INDEX} ON conversations "
        "(tenant_id, guest_id, channel, (COALESCE(source, '') = 'personal_bridge')) WHERE is_open = true"
    )


def downgrade() -> None:
    if _pg():
        op.execute("SET LOCAL lock_timeout = '10s'")
    # One open chat again: the staff phone's mirror is closed where the business chat is open. Its messages stay in it.
    op.execute(
        "UPDATE conversations SET is_open = false WHERE is_open = true AND source = 'personal_bridge' AND EXISTS ("
        "SELECT 1 FROM conversations o WHERE o.tenant_id = conversations.tenant_id AND o.guest_id = conversations.guest_id "
        "AND o.channel = conversations.channel AND o.is_open = true AND COALESCE(o.source, '') <> 'personal_bridge')"
    )
    op.execute(f"DROP INDEX IF EXISTS {_INDEX}")
    op.execute(f"CREATE UNIQUE INDEX {_INDEX} ON conversations (tenant_id, guest_id, channel) WHERE is_open = true")
