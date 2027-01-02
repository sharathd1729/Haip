"""SQLAlchemy model for the Knowledge Base Auto-Learning 'Unanswered Questions' queue."""

from __future__ import annotations

from sqlalchemy import Column, ForeignKey, Index, Integer, String, Text

from app.core.database import Base
from app.models.base import TenantMixin, TimestampMixin, gen_uuid


class KbUnansweredQuestion(Base, TimestampMixin, TenantMixin):
    __tablename__ = "kb_unanswered_questions"
    __table_args__ = (
        Index("ix_kb_unanswered_dedup", "tenant_id", "normalized_hash", "status"),
        Index("ix_kb_unanswered_queue", "tenant_id", "status", "occurrence_count"),
    )

    id = Column(String, primary_key=True, default=gen_uuid)
    tenant_id = Column(String, ForeignKey("tenants.id"), nullable=False, index=True)
    property_id = Column(String, ForeignKey("properties.id"), nullable=True, index=True)
    channel = Column(String(32), nullable=False, default="whatsapp")  # whatsapp|instagram|echo_voice|guest_app|webchat
    guest_question = Column(Text, nullable=False)
    normalized_hash = Column(String(64), nullable=False, index=True)
    occurrence_count = Column(Integer, nullable=False, default=1)
    sample_inquiry_id = Column(String, nullable=True, index=True)
    sample_thread_id = Column(String, nullable=True, index=True)
    suggested_answer = Column(Text, nullable=True)
    status = Column(String(20), nullable=False, default="pending", index=True)  # pending|approved|dismissed
    approved_kb_entry_id = Column(String, ForeignKey("knowledge_entries.id"), nullable=True)
    reviewed_by = Column(String, ForeignKey("users.id"), nullable=True)
