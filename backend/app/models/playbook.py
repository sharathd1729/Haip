"""SQLAlchemy models for HAIP Playbooks — native multi-tenant workflow automation engine.

Tables (all tenant-scoped with forced PostgreSQL RLS in migration 246):
  * haip_playbooks          — workflow definitions storing React Flow `graph_json` + trigger config
  * haip_playbook_runs      — restart-safe execution state per entity with idempotency key & `next_run_at`
  * haip_playbook_step_logs — immutable step-by-step audit trail (also surfaced in Lead Profile timeline)
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class Playbook(Base, TimestampMixin, TenantMixin):
    __tablename__ = "haip_playbooks"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    name = Column(String(160), nullable=False)
    description = Column(Text, nullable=True)
    category = Column(String(60), nullable=False, default="sales")
    is_active = Column(Boolean, nullable=False, default=False, index=True)
    trigger_type = Column(String(60), nullable=False, index=True)
    trigger_filters_json = Column(JSON, nullable=False, default=dict)
    graph_json = Column(JSON, nullable=False, default=dict)
    version = Column(Integer, nullable=False, default=1)
    created_by = Column(String, ForeignKey("users.id"), nullable=True)


class HaipPlaybookRun(Base, TenantMixin):
    __tablename__ = "haip_playbook_runs"
    __table_args__ = (
        UniqueConstraint("tenant_id", "idempotency_key", name="uq_haip_playbook_runs_idempotency"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    playbook_id = Column(String, ForeignKey("haip_playbooks.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_type = Column(String(32), nullable=False, default="lead")  # lead | booking | ops_item
    entity_id = Column(String, nullable=False, index=True)
    idempotency_key = Column(String(200), nullable=False)
    status = Column(String(24), nullable=False, default="running", index=True)  # running|waiting|completed|cancelled|failed
    current_node_id = Column(String(120), nullable=True)
    next_run_at = Column(DateTime(timezone=True), nullable=True, index=True)
    context_json = Column(JSON, nullable=False, default=dict)
    step_count = Column(Integer, nullable=False, default=0)
    cancel_reason = Column(String(240), nullable=True)
    started_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    completed_at = Column(DateTime(timezone=True), nullable=True)


class PlaybookStepLog(Base, TenantMixin):
    __tablename__ = "haip_playbook_step_logs"

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    run_id = Column(String, ForeignKey("haip_playbook_runs.id", ondelete="CASCADE"), nullable=False, index=True)
    playbook_id = Column(String, ForeignKey("haip_playbooks.id", ondelete="CASCADE"), nullable=False, index=True)
    node_id = Column(String(120), nullable=False)
    node_type = Column(String(40), nullable=False)
    action_name = Column(String(80), nullable=True)
    status = Column(String(24), nullable=False)  # success | skipped | deferred | failed
    input_json = Column(JSON, nullable=False, default=dict)
    output_json = Column(JSON, nullable=False, default=dict)
    error_message = Column(Text, nullable=True)
    executed_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
