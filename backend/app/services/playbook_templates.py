"""Pre-built hospitality automation templates for HAIP Playbooks (6 ready-to-clone workflows).

All templates are neutral multi-tenant blueprints (never tied to a single client's brand wording).
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

TEMPLATES: list[dict[str, Any]] = [
    {
        "key": "instant_lead_to_echo_call",
        "name": "Instant Lead-to-Echo Call",
        "category": "sales",
        "trigger_type": "lead.created",
        "description": "Reach every Meta Ad or Website lead within 2 minutes via Echo AI call (respecting quiet hours), falling back to WhatsApp + brochure if missed.",
        "preview_steps": [
            "Lead Created (Meta Ad / Website)",
            "Wait 2 minutes",
            "Quiet Hours Check (9 PM – 8 AM IST → 8:30 AM)",
            "Trigger Echo Outbound Call",
            "If Missed → Send WhatsApp Template → Wait 24h → Retry Call",
        ],
        "graph": {
            "nodes": [
                {
                    "id": "n1",
                    "type": "trigger",
                    "position": {"x": 320, "y": 20},
                    "data": {
                        "label": "Lead Created",
                        "trigger_type": "lead.created",
                        "config": {"sources": ["meta_fb", "meta_ig", "website"]},
                    },
                },
                {
                    "id": "n2",
                    "type": "wait",
                    "position": {"x": 320, "y": 130},
                    "data": {
                        "label": "Wait 2 Minutes",
                        "config": {"amount": 2, "unit": "minutes", "stop_on_reply": True, "stop_on_booked": True},
                    },
                },
                {
                    "id": "n3",
                    "type": "quiet_hours",
                    "position": {"x": 320, "y": 240},
                    "data": {
                        "label": "Quiet Hours (9 PM–8 AM IST)",
                        "config": {"start_hour": 21, "end_hour": 8, "release_hour": 8, "release_minute": 30},
                    },
                },
                {
                    "id": "n4",
                    "type": "action",
                    "position": {"x": 320, "y": 350},
                    "data": {
                        "label": "Trigger Echo Call",
                        "action_name": "trigger_echo_call",
                        "config": {"script_key": "default_speed_to_lead", "cooldown_hours": 2},
                    },
                },
                {
                    "id": "n5",
                    "type": "condition",
                    "position": {"x": 320, "y": 465},
                    "data": {
                        "label": "Call Missed?",
                        "config": {"field": "call.outcome", "operator": "==", "value": "missed"},
                    },
                },
                {
                    "id": "n6",
                    "type": "action",
                    "position": {"x": 140, "y": 590},
                    "data": {
                        "label": "Send WhatsApp + Brochure",
                        "action_name": "send_whatsapp_template",
                        "config": {
                            "template_name": "welcome_brochure_v1",
                            "message_preview": "Hi! We tried calling you — here's our brochure & quick details.",
                        },
                    },
                },
                {
                    "id": "n7",
                    "type": "wait",
                    "position": {"x": 140, "y": 700},
                    "data": {
                        "label": "Wait 24 Hours",
                        "config": {"amount": 24, "unit": "hours", "stop_on_reply": True, "stop_on_booked": True},
                    },
                },
                {
                    "id": "n8",
                    "type": "action",
                    "position": {"x": 140, "y": 810},
                    "data": {
                        "label": "Follow-Up Echo Call",
                        "action_name": "trigger_echo_call",
                        "config": {"script_key": "followup_callback", "cooldown_hours": 2},
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4"},
                {"id": "e4", "source": "n4", "target": "n5"},
                {"id": "e5", "source": "n5", "target": "n6", "sourceHandle": "yes", "label": "Yes"},
                {"id": "e6", "source": "n6", "target": "n7"},
                {"id": "e7", "source": "n7", "target": "n8"},
            ],
        },
    },
    {
        "key": "post_call_quote_dispatch",
        "name": "Post-Call Quote Dispatch",
        "category": "sales",
        "trigger_type": "call.completed",
        "description": "When an Echo or staff call reveals quote interest, immediately send the itinerary quotation on WhatsApp, move stage to Quoted, and nudge the sales exec after 48h if still open.",
        "preview_steps": [
            "Call Completed",
            "Condition: wants_quote == true",
            "Send Itinerary Quotation on WhatsApp",
            "Move Lead Stage → Quoted",
            "Wait 48h → If not Booked → Assign Sales Exec",
        ],
        "graph": {
            "nodes": [
                {
                    "id": "n1",
                    "type": "trigger",
                    "position": {"x": 320, "y": 20},
                    "data": {"label": "Call Completed", "trigger_type": "call.completed", "config": {}},
                },
                {
                    "id": "n2",
                    "type": "condition",
                    "position": {"x": 320, "y": 135},
                    "data": {
                        "label": "Wants Quote?",
                        "config": {"field": "wants_quote", "operator": "==", "value": True},
                    },
                },
                {
                    "id": "n3",
                    "type": "action",
                    "position": {"x": 180, "y": 265},
                    "data": {
                        "label": "Send Itinerary Quote",
                        "action_name": "send_itinerary_quote",
                        "config": {"channel": "whatsapp"},
                    },
                },
                {
                    "id": "n4",
                    "type": "action",
                    "position": {"x": 180, "y": 375},
                    "data": {
                        "label": "Move Stage to Quoted",
                        "action_name": "move_lead_stage",
                        "config": {"stage_key": "quoted"},
                    },
                },
                {
                    "id": "n5",
                    "type": "wait",
                    "position": {"x": 180, "y": 485},
                    "data": {
                        "label": "Wait 48 Hours",
                        "config": {"amount": 48, "unit": "hours", "stop_on_booked": True, "stop_on_reply": False},
                    },
                },
                {
                    "id": "n6",
                    "type": "stop_if",
                    "position": {"x": 180, "y": 595},
                    "data": {"label": "Stop if Booked", "config": {"stop_on_booked": True, "stop_on_reply": False}},
                },
                {
                    "id": "n7",
                    "type": "action",
                    "position": {"x": 180, "y": 705},
                    "data": {
                        "label": "Assign Sales Exec",
                        "action_name": "assign_staff",
                        "config": {"strategy": "round_robin"},
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3", "sourceHandle": "yes", "label": "Yes"},
                {"id": "e3", "source": "n3", "target": "n4"},
                {"id": "e4", "source": "n4", "target": "n5"},
                {"id": "e5", "source": "n5", "target": "n6"},
                {"id": "e6", "source": "n6", "target": "n7"},
            ],
        },
    },
    {
        "key": "abandoned_quote_recovery",
        "name": "Abandoned Quote Recovery",
        "category": "retention",
        "trigger_type": "quote.sent",
        "description": "Gently recover open quotations: check in on WhatsApp after 24h, then place a courteous Echo follow-up call after 48h if the guest hasn't booked or replied.",
        "preview_steps": [
            "Quote Sent",
            "Wait 24 hours (stop on reply/book)",
            "If Stage still Quoted → Send WhatsApp Check-In",
            "Wait 48 hours",
            "Quiet Hours Guard → Trigger Echo Courtesy Call",
        ],
        "graph": {
            "nodes": [
                {
                    "id": "n1",
                    "type": "trigger",
                    "position": {"x": 320, "y": 20},
                    "data": {"label": "Quote Sent", "trigger_type": "quote.sent", "config": {}},
                },
                {
                    "id": "n2",
                    "type": "wait",
                    "position": {"x": 320, "y": 130},
                    "data": {
                        "label": "Wait 24 Hours",
                        "config": {"amount": 24, "unit": "hours", "stop_on_reply": True, "stop_on_booked": True},
                    },
                },
                {
                    "id": "n3",
                    "type": "condition",
                    "position": {"x": 320, "y": 245},
                    "data": {
                        "label": "Still Quoted?",
                        "config": {"field": "stage", "operator": "==", "value": "quoted"},
                    },
                },
                {
                    "id": "n4",
                    "type": "action",
                    "position": {"x": 180, "y": 370},
                    "data": {
                        "label": "Send WhatsApp Check-In",
                        "action_name": "send_whatsapp_template",
                        "config": {
                            "template_name": "quote_checkin_v1",
                            "message_preview": "Hi! Checking in to see if you had any questions about your quotation.",
                        },
                    },
                },
                {
                    "id": "n5",
                    "type": "wait",
                    "position": {"x": 180, "y": 480},
                    "data": {
                        "label": "Wait 48 Hours",
                        "config": {"amount": 48, "unit": "hours", "stop_on_reply": True, "stop_on_booked": True},
                    },
                },
                {
                    "id": "n6",
                    "type": "quiet_hours",
                    "position": {"x": 180, "y": 590},
                    "data": {
                        "label": "Quiet Hours Check",
                        "config": {"start_hour": 21, "end_hour": 8, "release_hour": 8, "release_minute": 30},
                    },
                },
                {
                    "id": "n7",
                    "type": "action",
                    "position": {"x": 180, "y": 700},
                    "data": {
                        "label": "Echo Courtesy Call",
                        "action_name": "trigger_echo_call",
                        "config": {"script_key": "quote_followup", "cooldown_hours": 2},
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4", "sourceHandle": "yes", "label": "Yes"},
                {"id": "e4", "source": "n4", "target": "n5"},
                {"id": "e5", "source": "n5", "target": "n6"},
                {"id": "e6", "source": "n6", "target": "n7"},
            ],
        },
    },
    {
        "key": "booking_confirmation_pre_arrival",
        "name": "Booking Confirmation & Pre-Arrival",
        "category": "guest_experience",
        "trigger_type": "booking.confirmed",
        "description": "Deliver instant booking confirmation and guest app link, then send route/packing tips and the balance payment link 24h before check-in.",
        "preview_steps": [
            "Booking Confirmed",
            "Send WhatsApp Confirmation + Guest App Link",
            "Wait 24h Pre-Arrival",
            "Send Payment Link & Route Tips",
        ],
        "graph": {
            "nodes": [
                {
                    "id": "n1",
                    "type": "trigger",
                    "position": {"x": 320, "y": 20},
                    "data": {"label": "Booking Confirmed", "trigger_type": "booking.confirmed", "config": {}},
                },
                {
                    "id": "n2",
                    "type": "action",
                    "position": {"x": 320, "y": 135},
                    "data": {
                        "label": "Send Confirmation & App Link",
                        "action_name": "send_whatsapp_template",
                        "config": {
                            "template_name": "booking_confirmed_v1",
                            "message_preview": "Your booking is confirmed! Access your itinerary & guest portal here.",
                        },
                    },
                },
                {
                    "id": "n3",
                    "type": "wait",
                    "position": {"x": 320, "y": 250},
                    "data": {"label": "Wait Until Pre-Arrival", "config": {"amount": 24, "unit": "hours"}},
                },
                {
                    "id": "n4",
                    "type": "action",
                    "position": {"x": 320, "y": 365},
                    "data": {
                        "label": "Send Balance Payment Link",
                        "action_name": "send_payment_link",
                        "config": {"include_packing_tips": True},
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4"},
            ],
        },
    },
    {
        "key": "ops_sla_escalation",
        "name": "Ops SLA Escalation",
        "category": "operations",
        "trigger_type": "checkin.upcoming",
        "description": "Assign pre-arrival readiness to on-ground staff, wait 30 minutes, and escalate to the Ops Manager if the task is still open.",
        "preview_steps": [
            "Check-In Upcoming / Ops Trigger",
            "Create Ops Readiness Task",
            "Wait 30 minutes",
            "If Still Open → Assign Ops Manager & Escalate",
        ],
        "graph": {
            "nodes": [
                {
                    "id": "n1",
                    "type": "trigger",
                    "position": {"x": 320, "y": 20},
                    "data": {"label": "Check-In Upcoming", "trigger_type": "checkin.upcoming", "config": {}},
                },
                {
                    "id": "n2",
                    "type": "action",
                    "position": {"x": 320, "y": 135},
                    "data": {
                        "label": "Create Ops Task",
                        "action_name": "create_ops_task",
                        "config": {"title": "Pre-arrival readiness check", "priority": "high"},
                    },
                },
                {
                    "id": "n3",
                    "type": "wait",
                    "position": {"x": 320, "y": 250},
                    "data": {"label": "Wait 30 Minutes", "config": {"amount": 30, "unit": "minutes"}},
                },
                {
                    "id": "n4",
                    "type": "condition",
                    "position": {"x": 320, "y": 365},
                    "data": {
                        "label": "Still Open?",
                        "config": {"field": "task_status", "operator": "!=", "value": "done"},
                    },
                },
                {
                    "id": "n5",
                    "type": "action",
                    "position": {"x": 180, "y": 490},
                    "data": {
                        "label": "Escalate to Ops Manager",
                        "action_name": "assign_staff",
                        "config": {"role": "manager", "escalate": True},
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4"},
                {"id": "e4", "source": "n4", "target": "n5", "sourceHandle": "yes", "label": "Yes"},
            ],
        },
    },
    {
        "key": "post_checkout_review_referral",
        "name": "Post-Checkout Review & Referral Loop",
        "category": "loyalty",
        "trigger_type": "checkout.completed",
        "description": "Thank guests 4 hours after checkout with a review prompt, and automatically share their personal referral code when rating is 4 or higher.",
        "preview_steps": [
            "Checkout Completed",
            "Wait 4 hours",
            "Send Review Prompt (WhatsApp)",
            "If Rating ≥ 4 → Send Personal Referral Code",
        ],
        "graph": {
            "nodes": [
                {
                    "id": "n1",
                    "type": "trigger",
                    "position": {"x": 320, "y": 20},
                    "data": {"label": "Checkout Completed", "trigger_type": "checkout.completed", "config": {}},
                },
                {
                    "id": "n2",
                    "type": "wait",
                    "position": {"x": 320, "y": 135},
                    "data": {"label": "Wait 4 Hours", "config": {"amount": 4, "unit": "hours"}},
                },
                {
                    "id": "n3",
                    "type": "action",
                    "position": {"x": 320, "y": 250},
                    "data": {
                        "label": "Send Review Prompt",
                        "action_name": "send_whatsapp_template",
                        "config": {
                            "template_name": "post_stay_review_v1",
                            "message_preview": "Thank you for staying with us! How would you rate your experience (1–5)?",
                        },
                    },
                },
                {
                    "id": "n4",
                    "type": "condition",
                    "position": {"x": 320, "y": 365},
                    "data": {"label": "Rating ≥ 4?", "config": {"field": "rating", "operator": ">=", "value": 4}},
                },
                {
                    "id": "n5",
                    "type": "action",
                    "position": {"x": 180, "y": 495},
                    "data": {
                        "label": "Send Referral Code",
                        "action_name": "send_review_referral",
                        "config": {"include_discount_text": True},
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4"},
                {"id": "e4", "source": "n4", "target": "n5", "sourceHandle": "yes", "label": "Yes"},
            ],
        },
    },
    {
        "key": "whatsapp_high_intent_to_echo",
        "name": "WhatsApp High-Intent → Trigger Echo Call",
        "category": "sales",
        "trigger_type": "message.received",
        "description": "Switch high-intent WhatsApp chats (complex pricing, group bookings >= 6, custom itineraries, callback requests) seamlessly into an Echo specialist call with full chat context, plus post-call WhatsApp follow-up.",
        "preview_steps": [
            "WhatsApp High-Intent Message Received",
            "Send Instant WhatsApp Acknowledgment",
            "Quiet Hours Guard (9 PM – 8 AM IST → 8:30 AM)",
            "Trigger Echo Call (passes chat summary, guests & dates)",
            "If Missed → WhatsApp Callback / Self-Plan Link; If Answered & Wants Quote → Send Quote + Move to Quoted",
        ],
        "graph": {
            "nodes": [
                {
                    "id": "n1",
                    "type": "trigger",
                    "position": {"x": 320, "y": 20},
                    "data": {
                        "label": "WhatsApp High-Intent",
                        "trigger_type": "message.received",
                        "config": {
                            "channel": "whatsapp",
                            "intents": ["pricing_complex", "group_booking", "custom_itinerary", "callback_requested"],
                            "min_guests": 6,
                            "stop_on_booked": True,
                        },
                    },
                },
                {
                    "id": "n2",
                    "type": "action",
                    "position": {"x": 320, "y": 135},
                    "data": {
                        "label": "Instant WhatsApp Ack",
                        "action_name": "send_whatsapp_template",
                        "config": {
                            "template_name": "high_intent_calling_now_v1",
                            "message_preview": "Great — our trip specialist is calling you right now to tailor this for your group.",
                        },
                    },
                },
                {
                    "id": "n3",
                    "type": "quiet_hours",
                    "position": {"x": 320, "y": 250},
                    "data": {
                        "label": "Quiet Hours (9 PM–8 AM IST)",
                        "config": {
                            "start_hour": 21,
                            "end_hour": 8,
                            "release_hour": 8,
                            "release_minute": 30,
                            "stop_on_booked": True,
                        },
                    },
                },
                {
                    "id": "n4",
                    "type": "action",
                    "position": {"x": 320, "y": 365},
                    "data": {
                        "label": "Trigger Echo Call",
                        "action_name": "trigger_echo_call",
                        "config": {
                            "script_key": "high_intent_group_specialist",
                            "cooldown_hours": 2,
                            "pass_chat_context": True,
                            "context_fields": ["chat_summary", "guest_count", "dates"],
                        },
                    },
                },
                {
                    "id": "n5",
                    "type": "condition",
                    "position": {"x": 320, "y": 480},
                    "data": {
                        "label": "Call Missed?",
                        "config": {"field": "call.outcome", "operator": "==", "value": "missed"},
                    },
                },
                {
                    "id": "n6",
                    "type": "action",
                    "position": {"x": 120, "y": 610},
                    "data": {
                        "label": "WhatsApp Slot / Self-Plan Link",
                        "action_name": "send_whatsapp_template",
                        "config": {
                            "template_name": "missed_call_self_plan_v1",
                            "message_preview": "We tried reaching you! Pick a callback slot or customize your itinerary here anytime.",
                        },
                    },
                },
                {
                    "id": "n7",
                    "type": "condition",
                    "position": {"x": 520, "y": 610},
                    "data": {
                        "label": "Wants Quote?",
                        "config": {"field": "wants_quote", "operator": "==", "value": True},
                    },
                },
                {
                    "id": "n8",
                    "type": "action",
                    "position": {"x": 520, "y": 735},
                    "data": {
                        "label": "Send Itinerary Quote",
                        "action_name": "send_itinerary_quote",
                        "config": {"channel": "whatsapp"},
                    },
                },
                {
                    "id": "n9",
                    "type": "action",
                    "position": {"x": 520, "y": 850},
                    "data": {
                        "label": "Move Stage to Quoted",
                        "action_name": "move_lead_stage",
                        "config": {"stage_key": "quoted"},
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4"},
                {"id": "e4", "source": "n4", "target": "n5"},
                {"id": "e5", "source": "n5", "target": "n6", "sourceHandle": "yes", "label": "Yes"},
                {"id": "e6", "source": "n5", "target": "n7", "sourceHandle": "no", "label": "No"},
                {"id": "e7", "source": "n7", "target": "n8", "sourceHandle": "yes", "label": "Yes"},
                {"id": "e8", "source": "n8", "target": "n9"},
            ],
        },
    },
]


def list_templates() -> list[dict[str, Any]]:
    return deepcopy(TEMPLATES)


def get_template(key: str) -> dict[str, Any] | None:
    for t in TEMPLATES:
        if t["key"] == key:
            return deepcopy(t)
    return None
