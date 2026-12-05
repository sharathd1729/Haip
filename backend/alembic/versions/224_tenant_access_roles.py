"""Owner-defined access roles (spec section 5, 5 Dec 2026).

  * tenant_roles: one row per access role of a workspace (tenant_id NOT NULL, forced row-level security on PostgreSQL).
    Seeded for every tenant with the eight built-in roles (is_system, keys = the old UserRole values) and four ready-made
    templates (social_media, wa_campaigns, operations, accounts; custom keys, deletable).
  * users.role and user_invitations.role become VARCHAR(64) if they are still a native enum (or narrower), so a
    custom role key fits. Values are NOT rewritten: built-in roles stay stored as the enum name ('OWNER'), which is what
    the old SQLAlchemy Enum wrote, so a rollback still reads them.
  * 22 new capability keys (services/access_map.py NEW_CAPABILITIES) added to the catalogue and granted to provisioned
    tenants for the eight built-in roles exactly as they reach those screens today; template roles get a full row set.

Frozen copies of the grants (a migration never imports app code). Idempotent (IF NOT EXISTS, guarded policy, existence
checks) because production also runs create_all at startup.

Revision ID: 224
Revises: 225
"""

import logging
import uuid

import sqlalchemy as sa
from alembic import op

revision = "224"
down_revision = "225"
branch_labels = None
depends_on = None

log = logging.getLogger("alembic.runtime.migration")

TABLE = "tenant_roles"
COLUMNS = """
    id           VARCHAR PRIMARY KEY,
    tenant_id    VARCHAR NOT NULL REFERENCES tenants(id),
    key          VARCHAR(32) NOT NULL,
    label        VARCHAR(80) NOT NULL,
    description  VARCHAR(300),
    is_system    BOOLEAN NOT NULL DEFAULT FALSE,
    created_by   VARCHAR,
    created_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
"""

SYSTEM_ROLES = [
    ("owner", "Owner", "Everything, including team, roles and billing. At least one person always has this role."),
    ("manager", "Manager", "Runs the business day to day: leads, inbox, bookings, team results."),
    ("reservations", "Sales and reservations", "Works leads, replies to guests, makes bookings and collects payments."),
    ("concierge", "Concierge", "Replies to guests and looks after their stay."),
    ("foh", "Front desk", "Check-ins, check-outs and guest chats on site."),
    ("marketing", "Marketing", "Campaigns, content, the website and marketing numbers."),
    ("compliance", "Privacy and compliance", "Privacy requests, call quality and audit."),
    ("read_only", "View only", "Sees the main screens, changes nothing."),
]
TEMPLATE_ROLES = [
    ("social_media", "Social media", "Instagram chats and automations, content, and their own results."),
    ("wa_campaigns", "WhatsApp campaigns", "WhatsApp broadcasts, templates and audiences, and their results."),
    ("operations", "Operations", "Check-ins, check-outs, service requests and the bookings behind them."),
    ("accounts", "Accounts", "Payments, dues, revenue and exports."),
]

_READERS = ("owner", "manager", "reservations", "concierge", "foh", "read_only")
# key, label, category, is_write, risk, built-in roles granted
NEW_CAPABILITIES = [
    ("leads.manage", "Set up leads: stages, assignment rules, segments", "leads", True, "medium", ("owner", "manager")),
    ("leads.scope.all", "See everyone's leads, not only their own", "leads", False, "medium",
     ("owner", "manager", "reservations", "concierge", "foh", "marketing", "read_only")),
    ("conversations.scope.all", "See everyone's chats, not only their own", "conversations", False, "medium", _READERS),
    ("conversations.whatsapp", "Inbox: WhatsApp Business chats", "conversations", False, "low", _READERS),
    ("conversations.instagram", "Inbox: Instagram chats", "conversations", False, "low", _READERS),
    ("conversations.email_web", "Inbox: email and website chats", "conversations", False, "low", _READERS),
    ("conversations.personal", "Inbox: personal WhatsApp chats", "conversations", False, "medium", _READERS),
    ("calls.write", "Place calls and save call wrap-ups", "calls", True, "low",
     ("owner", "manager", "reservations", "concierge")),
    ("calls.scope.all", "See everyone's calls, not only their own", "calls", False, "medium",
     ("owner", "manager", "reservations", "concierge", "marketing", "read_only")),
    ("bookings.write", "Make and change bookings", "bookings", True, "medium", ("owner", "manager", "reservations")),
    ("money.read", "See amounts, payments and dues", "money", False, "medium", _READERS),
    ("money.collect", "Record payments and send payment links", "money", True, "high", ("owner", "manager", "reservations")),
    ("ig_automations.read", "View Instagram automations and their results", "ig_automations", False, "low",
     ("owner", "manager")),
    ("ig_automations.manage", "Create and change Instagram automations", "ig_automations", True, "medium",
     ("owner", "manager")),
    ("wa_campaigns.read", "View WhatsApp campaigns, templates and audiences", "wa_campaigns", False, "low",
     ("owner", "manager", "marketing")),
    ("wa_campaigns.send", "Send WhatsApp campaigns", "wa_campaigns", True, "high", ("owner", "manager", "marketing")),
    ("wa_campaigns.manage", "Set up WhatsApp templates, audiences and the account", "wa_campaigns", True, "medium",
     ("owner", "manager")),
    ("automations.manage", "Set up automations: hours, rules and workflows", "automations", True, "medium",
     ("owner", "manager")),
    ("ads.read", "View ads and marketing numbers", "ads", False, "low", ("owner", "manager", "marketing")),
    ("reports.read", "Open Reports for the modules they can see", "reports", False, "low",
     ("owner", "manager", "reservations", "concierge", "compliance")),
    ("reports.export", "Export data from reports and lists", "reports", True, "high", ("owner", "manager")),
    ("targets.manage", "Set targets", "reports", True, "medium", ("owner", "manager")),
]
BUILT_IN = [k for k, _, _ in SYSTEM_ROLES]
TEMPLATE_GRANTS = {
    "social_media": {"leads.read", "guests.read", "conversations.read", "conversations.send", "conversations.instagram",
                     "ig_automations.read", "ig_automations.manage", "marketing.read", "marketing.edit",
                     "analytics.read", "reports.read", "sops.read", "sops.work"},
    "wa_campaigns": {"leads.read", "guests.read", "conversations.read", "conversations.whatsapp", "wa_campaigns.read",
                     "wa_campaigns.send", "wa_campaigns.manage", "analytics.read", "reports.read"},
    "operations": {"guests.read", "bookings.read", "ops.read", "ops.write", "ops.manage", "conversations.read",
                   "conversations.send", "conversations.whatsapp", "analytics.read", "reports.read"},
    "accounts": {"guests.read", "bookings.read", "money.read", "money.collect", "revenue.read", "analytics.read",
                 "reports.read", "reports.export"},
}


def _widen_role_column(bind, table: str) -> None:
    """Native enum (or a VARCHAR shorter than 64) -> VARCHAR(64), keeping every stored value as text."""
    row = bind.execute(sa.text(
        "SELECT data_type, character_maximum_length FROM information_schema.columns "
        "WHERE table_schema = current_schema() AND table_name = :t AND column_name = 'role'"), {"t": table}).first()
    if row is None:
        return
    data_type, length = row
    if data_type == "USER-DEFINED":
        op.execute(f"ALTER TABLE {table} ALTER COLUMN role DROP DEFAULT")
        op.execute(f"ALTER TABLE {table} ALTER COLUMN role TYPE VARCHAR(64) USING role::text")
        op.execute(f"ALTER TABLE {table} ALTER COLUMN role SET DEFAULT 'CONCIERGE'")
    elif data_type == "character varying" and length is not None and length < 64:
        op.execute(f"ALTER TABLE {table} ALTER COLUMN role TYPE VARCHAR(64)")


def _seed(bind, postgres: bool) -> dict:
    out = {"catalogue_added": 0, "roles_added": 0, "grants_added": 0}
    for key, label, category, is_write, risk, _ in NEW_CAPABILITIES:
        if bind.execute(sa.text("SELECT 1 FROM capabilities WHERE key = :k"), {"k": key}).first() is None:
            bind.execute(sa.text(
                "INSERT INTO capabilities (key, label, category, is_write, module_code, risk) "
                "VALUES (:k, :l, :c, :w, NULL, :r)"), {"k": key, "l": label, "c": category, "w": is_write, "r": risk})
            out["catalogue_added"] += 1
    catalogue = [k for (k,) in bind.execute(sa.text("SELECT key FROM capabilities")).all()]
    built_in_grants = {key: set(roles) for key, *_, roles in NEW_CAPABILITIES}
    provisioned = {t for (t,) in bind.execute(sa.text("SELECT DISTINCT tenant_id FROM role_capabilities")).all()}

    for (tenant_id,) in bind.execute(sa.text("SELECT id FROM tenants")).all():
        if postgres:  # rows must pass the forced tenant policy if the migration role does not bypass RLS
            bind.execute(sa.text("SELECT set_config('app.tenant_id', :t, true)"), {"t": tenant_id})
        have = {k for (k,) in bind.execute(sa.text(f"SELECT key FROM {TABLE} WHERE tenant_id = :t"), {"t": tenant_id})}
        for key, label, description in SYSTEM_ROLES + TEMPLATE_ROLES:
            if key in have:
                continue
            bind.execute(sa.text(
                f"INSERT INTO {TABLE} (id, tenant_id, key, label, description, is_system, created_at, updated_at) "
                "VALUES (:id, :t, :k, :l, :d, :s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"),
                {"id": str(uuid.uuid4()), "t": tenant_id, "k": key, "l": label, "d": description,
                 "s": key in BUILT_IN})
            out["roles_added"] += 1
        if tenant_id not in provisioned:
            continue  # authz_service.seed_default_capabilities provisions it in full later
        existing = {(r, k) for r, k in bind.execute(sa.text(
            "SELECT role, capability_key FROM role_capabilities WHERE tenant_id = :t"), {"t": tenant_id}).all()}
        wanted = [(role, key, role in roles) for key, roles in built_in_grants.items() for role in BUILT_IN]
        wanted += [(role, key, key in keys) for role, keys in TEMPLATE_GRANTS.items() for key in catalogue]
        for role, key, allowed in wanted:
            if (role, key) in existing:
                continue
            bind.execute(sa.text(
                "INSERT INTO role_capabilities (id, tenant_id, role, capability_key, allowed, created_at, updated_at) "
                "VALUES (:id, :t, :r, :k, :a, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"),
                {"id": str(uuid.uuid4()), "t": tenant_id, "r": role, "k": key, "a": allowed})
            out["grants_added"] += 1
    return out


def upgrade():
    bind = op.get_bind()
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.execute("SET LOCAL lock_timeout = '10s'")
        _widen_role_column(bind, "users")
        _widen_role_column(bind, "user_invitations")
    op.execute(f"CREATE TABLE IF NOT EXISTS {TABLE} ({COLUMNS})")
    op.execute(f"CREATE INDEX IF NOT EXISTS ix_{TABLE}_tenant_id ON {TABLE} (tenant_id)")
    op.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_roles_tenant_key ON {TABLE} (tenant_id, key)")
    if postgres:
        op.execute(f"ALTER TABLE {TABLE} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {TABLE} FORCE ROW LEVEL SECURITY")
        op.execute(f"""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_policies WHERE tablename = '{TABLE}' AND policyname = '{TABLE}_tenant_isolation'
                ) THEN
                    CREATE POLICY {TABLE}_tenant_isolation ON {TABLE}
                    USING (tenant_id = current_setting('app.tenant_id', true)::text);
                END IF;
            END
            $$
        """)
    log.info("224: access roles -> %s", _seed(bind, postgres))


def downgrade():
    bind = op.get_bind()
    built_in = ", ".join(f"'{k}'" for k in BUILT_IN) + ", " + ", ".join(f"'{k.upper()}'" for k in BUILT_IN)
    # The old Enum column cannot read a custom key: those people fall back to view-only.
    for table in ("users", "user_invitations"):
        bind.execute(sa.text(f"UPDATE {table} SET role = 'READ_ONLY' WHERE role NOT IN ({built_in})"))
    keys = ", ".join(f"'{k}'" for k, *_ in NEW_CAPABILITIES)
    roles = ", ".join(f"'{k}'" for k in BUILT_IN)
    bind.execute(sa.text(f"DELETE FROM role_capabilities WHERE capability_key IN ({keys}) OR role NOT IN ({roles})"))
    bind.execute(sa.text(f"DELETE FROM capabilities WHERE key IN ({keys})"))
    op.execute(f"DROP TABLE IF EXISTS {TABLE}")
