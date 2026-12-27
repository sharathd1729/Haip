"""Ads a boost rule approved, but that have not started, go back to draft: every ad now needs a person's yes.

The hourly task pushes every ad with status 'approved' (marketing_ads.evaluate_tenant), so without this they would still
start. The push itself also refuses them (ads_service.only_a_rule_approved), because the old workers still run
while this step does; it also handles the half-started ones left out here, which may need switching off on Meta. Ads already live keep running (the team is told, marketing_boost.tell_about_rule_ads). Data only.

Revision ID: 242
Revises: 241
"""

from alembic import op

revision = "242"
down_revision = "241"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        UPDATE marketing_ad_drafts
           SET status = 'draft', approved_by = NULL, approved_at = NULL, approval_note = NULL,
               error = 'A rule approved this ad before. It now waits for your yes.'
         WHERE status = 'approved' AND origin = 'rule' AND approval_note LIKE 'Boost rule "%'
           AND meta->>'campaign_id' IS NULL
    """)


def downgrade():
    pass  # which rule approved each ad stays in the audit log; nothing is approved again by a rollback
