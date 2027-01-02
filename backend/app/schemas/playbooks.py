"""Pydantic v2 schemas & canonical block registries for HAIP Playbooks."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

TRIGGER_TYPES = (
    "lead.created",
    "call.completed",
    "message.received",
    "quote.sent",
    "booking.confirmed",
    "checkin.upcoming",
    "checkout.completed",
)

LOGIC_TYPES = (
    "wait",
    "condition",
    "quiet_hours",
    "stop_if",
)

ACTION_TYPES = (
    "trigger_echo_call",
    "send_whatsapp_template",
    "send_itinerary_quote",
    "send_payment_link",
    "move_lead_stage",
    "assign_staff",
    "create_ops_task",
    "send_review_referral",
)

NODE_CATEGORIES = ("trigger", "wait", "condition", "quiet_hours", "stop_if", "action")

TriggerType = Literal[
    "lead.created",
    "call.completed",
    "message.received",
    "quote.sent",
    "booking.confirmed",
    "checkin.upcoming",
    "checkout.completed",
]

EntityType = Literal["lead", "booking", "ops_item"]


class GraphNodePosition(BaseModel):
    x: float = 0.0
    y: float = 0.0


class GraphNodeData(BaseModel):
    label: str = Field(..., min_length=1, max_length=120)
    trigger_type: str | None = None
    action_name: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)


class GraphNode(BaseModel):
    id: str = Field(..., min_length=1, max_length=80)
    type: str = Field(..., min_length=1, max_length=40)
    position: GraphNodePosition = Field(default_factory=GraphNodePosition)
    data: GraphNodeData


class GraphEdge(BaseModel):
    id: str = Field(..., min_length=1, max_length=120)
    source: str = Field(..., min_length=1, max_length=80)
    target: str = Field(..., min_length=1, max_length=80)
    sourceHandle: str | None = None  # "yes" | "no" for condition branches
    label: str | None = None


class PlaybookGraph(BaseModel):
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)


class PlaybookCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    description: str | None = Field("", max_length=1000)
    category: str = Field("sales", max_length=60)
    trigger_type: TriggerType
    trigger_filters: dict[str, Any] = Field(default_factory=dict)
    graph: PlaybookGraph
    is_active: bool = False


class PlaybookUpdateRequest(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=160)
    description: str | None = Field(None, max_length=1000)
    category: str | None = Field(None, max_length=60)
    trigger_type: TriggerType | None = None
    trigger_filters: dict[str, Any] | None = None
    graph: PlaybookGraph | None = None
    is_active: bool | None = None


class PlaybookSimulateRequest(BaseModel):
    entity_type: EntityType = "lead"
    entity_id: str = "sim-lead-001"
    payload: dict[str, Any] = Field(default_factory=dict)
    simulated_hour_ist: int | None = Field(None, ge=0, le=23)


class PlaybookPromptGenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=5, max_length=1000)
