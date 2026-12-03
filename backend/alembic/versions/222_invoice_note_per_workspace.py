"""The tolls line on invoices and quotes becomes each workspace's own invoice note (brand_config.invoice_profile.invoice_note).

"Tolls and parking are billed at actuals after the trip." was a code constant, so it printed on every workspace's invoices
(a villa business included). It is now workspace data (Settings > Invoice details). Workspaces that rent vehicles (a
property of type caravan or with a vehicle_type) keep the line, so their invoices do not change; every other workspace
prints no note until its owner writes one. Decided by data, never by tenant name. No new table.
Only a real vehicle (vehicle_type set) counts: the first version also matched type 'caravan', which the "Unassigned"
placeholder carried in every workspace, so a villa business got the note (fixed in prod by hand; see 223).

Idempotent (production runs create_all at startup): only workspaces with no invoice_note key yet are touched.
PostgreSQL only (SQLite tests build tables from models).

Revision ID: 222
Revises: 221
"""
from alembic import op

revision = "222"
down_revision = "221"
branch_labels = None
depends_on = None

NOTE = "Tolls and parking are billed at actuals after the trip."


def upgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(f"""
        UPDATE tenants t
           SET brand_config = jsonb_set(
                   COALESCE(t.brand_config::jsonb, '{{}}'::jsonb), '{{invoice_profile}}',
                   COALESCE(t.brand_config::jsonb -> 'invoice_profile', '{{}}'::jsonb) || '{{"invoice_note": "{NOTE}"}}'::jsonb
               )::json
         WHERE (t.brand_config::jsonb -> 'invoice_profile' -> 'invoice_note') IS NULL
           AND EXISTS (SELECT 1 FROM properties p
                        WHERE p.tenant_id = t.id AND COALESCE(p.vehicle_type, '') <> '')
    """)


def downgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(f"""
        UPDATE tenants
           SET brand_config = (brand_config::jsonb #- '{{invoice_profile,invoice_note}}')::json
         WHERE (brand_config::jsonb -> 'invoice_profile' ->> 'invoice_note') = '{NOTE}'
    """)
