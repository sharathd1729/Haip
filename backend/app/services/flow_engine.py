"""
Flow Builder graph interpreter — WhatsApp module Phase 2 (T2.2).

Walks a WAFlow's nodes/edges starting from the trigger node. Action nodes
call into automation_engine.dispatch_action() -- the same functions the
rule-based automations engine uses (Architecture Decision #2) -- rather
than a second, parallel set of send/tag/notify implementations. Delay
nodes park into flow_pending_executions, resumed by a Celery Beat task
(workers/tasks/flow_engine.py).

Frontend node vocabulary note: the current Flow Builder UI's "action"
node type offers tag_vip / create_inquiry / notify_agent / opt_out --
these don't map 1:1 onto automation_engine's action names, so this module
translates: tag_vip -> tag_guest, notify_agent -> notify_team, and
create_inquiry / opt_out are new (no automation_rules equivalent existed;
opt_out reuses the existing opt_out_responder.process_opt_out_event()
rather than reimplementing consent handling).
"""
from datetime import datetime, timedelta, timezone
from typing import Optional
from sqlalchemy.orm import Session
import structlog

log = structlog.get_logger()

_TERMINAL_NODE_TYPES = {"end"}
_MAX_STEPS = 50


def _log_run(db: Session, tenant_id: str, flow_id: str, guest_id: str, node: dict, status: str, detail: str = "", error: str = "") -> None:
    from app.models.flow_execution import WAFlowRun
    from app.models.base import gen_uuid
    try:
        db.add(WAFlowRun(
            id=gen_uuid(), tenant_id=tenant_id, flow_id=flow_id, guest_id=guest_id,
            node_id=node.get("id", ""), node_type=node.get("type", ""),
            status=status, detail=(detail or "")[:500], error=(error or "")[:2000] or None,
            ran_at=datetime.now(timezone.utc),
        ))
    except Exception as exc:
        log.warning("flow_run_log_failed", flow_id=flow_id, error=str(exc))


def _render_template(text: str, guest, context: dict) -> str:
    """Minimal substitution: {first_name} / {phone} (the canvas) and the older {{name}} / {{property}}."""
    if not text:
        return text
    name = (guest.name if guest else "") or "there"
    first = (name.split() or ["there"])[0]
    property_name = context.get("property_name", "")
    return (text.replace("{{name}}", name).replace("{{property}}", property_name)
            .replace("{first_name}", first).replace("{phone}", (guest.phone if guest else "") or ""))


def _execute_action_node(db: Session, tenant_id: str, guest_id: str, node: dict) -> str:
    from app.workers.tasks.automation_engine import dispatch_action

    action_key = node.get("action") or node.get("content", "")   # the canvas writes "action"; older flows "content"
    context = {"guest_id": guest_id}

    if action_key == "tag_vip":
        return dispatch_action(db, "tag_guest", {"tags": ["VIP"]}, context, tenant_id)
    if action_key == "add_label":
        tag = str(node.get("tag") or node.get("label") or "").strip()[:50]   # "label" is also the step's display name
        if not tag:
            return "skipped — no label set"
        from app.models.guest import Guest
        guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
        if guest is not None and tag not in (guest.tags or []):
            guest.tags = [*(guest.tags or []), tag]
            db.commit()
        dispatch_action(db, "tag_guest", {"tags": [tag]}, context, tenant_id)   # the subscriber row too, when there is one
        return f"Label added: {tag}"
    if action_key == "notify_agent":
        return dispatch_action(db, "notify_team", {}, context, tenant_id)
    if action_key == "create_inquiry":
        from app.services.inquiry_service import get_or_create
        inq = get_or_create(db, tenant_id, guest_id, source="whatsapp")
        db.commit()
        return f"Inquiry {inq.id} ensured"
    if action_key == "opt_out":
        from app.services.opt_out_responder import process_opt_out_event
        from app.models.guest import Guest
        guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
        if not guest or not guest.phone:
            return "skipped — guest has no phone"
        process_opt_out_event(
            db, tenant_id=tenant_id, guest_id=guest_id, guest_phone=guest.phone,
            direction="opt_out", matched_keyword="(flow action)",
        )
        db.commit()
        return "Guest opted out"
    return f"skipped — unknown action '{action_key}'"


def _evaluate_condition(db: Session, tenant_id: str, guest_id: str, conversation_id: Optional[str], node: dict) -> bool:
    condition = node.get("condition", "")
    from app.models.conversation import Message, MessageDirection, MessageDeliveryState

    if condition == "message_read":
        if not conversation_id:
            return False
        last_out = (
            db.query(Message)
            .filter_by(tenant_id=tenant_id, conversation_id=conversation_id, direction=MessageDirection.OUTBOUND)
            .order_by(Message.created_at.desc())
            .first()
        )
        return bool(last_out and last_out.delivery_state == MessageDeliveryState.READ)

    if condition == "replied":
        if not conversation_id:
            return False
        last_out = (
            db.query(Message)
            .filter_by(tenant_id=tenant_id, conversation_id=conversation_id, direction=MessageDirection.OUTBOUND)
            .order_by(Message.created_at.desc())
            .first()
        )
        if not last_out:
            return False
        # An answer on a staff phone is an answer too: that chat is separate from the business number's (wa_threads).
        from app.models.conversation import ChannelType, Conversation
        from app.services import wa_threads
        chats = [conversation_id]
        if last_out.channel == ChannelType.WHATSAPP:
            chats += [c for (c,) in db.query(Conversation.id).filter(
                Conversation.tenant_id == tenant_id, Conversation.guest_id == guest_id, wa_threads.is_personal())]
        newer_inbound = (
            db.query(Message)
            .filter(
                Message.tenant_id == tenant_id, Message.conversation_id.in_(chats),
                Message.direction == MessageDirection.INBOUND, Message.created_at > last_out.created_at,
            )
            .first()
        )
        return bool(newer_inbound)

    if condition == "not_replied":
        # Drips: carry on only while the guest hasn't answered the last message (the lone edge is the "true" path).
        # A drip started by an event (new enquiry, opt-in) has no conversation yet: use the guest's latest WhatsApp chat.
        if not conversation_id:
            from app.models.conversation import ChannelType, Conversation
            from app.services import wa_threads
            conv = (db.query(Conversation.id).filter_by(tenant_id=tenant_id, guest_id=guest_id, channel=ChannelType.WHATSAPP)
                    .order_by(wa_threads.is_personal(), Conversation.created_at.desc()).first())   # the business chat first
            conversation_id = conv[0] if conv else None
        return not _evaluate_condition(db, tenant_id, guest_id, conversation_id, {**node, "condition": "replied"})

    if condition == "is_vip":
        from app.models.guest import Guest
        from app.api.v1.endpoints.messaging import WASubscriber
        # guest_id (migration 091) is the reliable match -- exact phone
        # equality silently missed whenever the subscriber's number wasn't
        # typed in the same E.164 form Guest.phone is normalized to. Kept
        # as a fallback for subscriber rows created before the backfill.
        sub = db.query(WASubscriber).filter_by(tenant_id=tenant_id, guest_id=guest_id).first()
        if not sub:
            guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
            if not guest or not guest.phone:
                return False
            sub = db.query(WASubscriber).filter_by(tenant_id=tenant_id, phone=guest.phone).first()
        return bool(sub and "VIP" in (sub.tags or []))

    if condition == "has_booking":
        from app.models.property import Stay
        from app.models.guest import Guest
        guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
        if not guest:
            return False
        return db.query(Stay.id).filter_by(tenant_id=tenant_id, guest_id=guest_id).first() is not None

    log.warning("flow_unknown_condition", condition=condition)
    return False


def _next_node_id(edges_by_from: dict, node_id: str, branch: Optional[bool] = None) -> Optional[str]:
    edges = edges_by_from.get(node_id, [])
    if not edges:
        return None
    if branch is not None:
        wanted = ("true", "yes") if branch else ("false", "no")   # the canvas labels condition edges yes / no
        matched = next((e for e in edges if (e.get("label") or "").lower() in wanted), None)
        if matched:
            return matched["to"]
        # Current Flow Builder UI only ever creates a single outgoing edge
        # per node (no branching UI yet) -- treat that lone edge as the
        # "true" path; a False result simply ends the flow here.
        return edges[0]["to"] if branch else None
    return edges[0]["to"]


def run_flow(
    db: Session, tenant_id: str, flow, guest_id: str,
    conversation_id: Optional[str] = None, start_node_id: Optional[str] = None,
) -> None:
    """
    Walk the flow graph starting at start_node_id (or the trigger node if
    not given -- i.e. a fresh run vs. a delay-node resume). Stops at an
    "end" node, a "delay" node (parks into flow_pending_executions and
    returns), or a dead end (node with no outgoing edge).
    """
    nodes_by_id = {n["id"]: n for n in (flow.nodes or [])}
    edges_by_from: dict[str, list] = {}
    for e in (flow.edges or []):
        edges_by_from.setdefault(e["from"], []).append(e)

    if start_node_id:
        current_id = start_node_id
    else:
        trigger = next((n for n in (flow.nodes or []) if n.get("type") == "trigger"), None)
        if not trigger:
            log.warning("flow_has_no_trigger_node", flow_id=flow.id)
            return
        current_id = trigger["id"]

    from app.models.guest import Guest
    from app.services import flow_nodes
    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()

    steps = 0
    while current_id:
        node = nodes_by_id.get(current_id)
        steps += 1
        if not node or steps > _MAX_STEPS:   # the canvas allows loops: a loop with no waiting step must not spin forever
            break
        node_type = node.get("type")

        if node_type in flow_nodes.NODE_TYPES:
            current_id, parked = flow_nodes.run_node(db, tenant_id, flow, guest_id, guest, conversation_id, node, edges_by_from)
            if parked:
                return
            continue

        if node_type == "trigger":
            current_id = _next_node_id(edges_by_from, current_id)
            continue

        if node_type in _TERMINAL_NODE_TYPES:
            _log_run(db, tenant_id, flow.id, guest_id, node, "success", "Flow ended")
            break

        if node_type == "message":
            try:
                text = _render_template(node.get("content", ""), guest, {})
                _send_flow_message(db, tenant_id, guest_id, conversation_id, text)
                _log_run(db, tenant_id, flow.id, guest_id, node, "success", "Message sent")
            except FlowMessageNotSent as exc:
                _log_run(db, tenant_id, flow.id, guest_id, node, "skipped", f"Message not sent: {exc}")
            except Exception as exc:
                _log_run(db, tenant_id, flow.id, guest_id, node, "failed", error=str(exc))
            current_id = _next_node_id(edges_by_from, current_id)
            continue

        if node_type == "template":
            # An approved template works outside the 24-hour window, so it can open or re-open a conversation.
            try:
                detail = _send_flow_template(db, tenant_id, guest_id, node)
                _log_run(db, tenant_id, flow.id, guest_id, node, "success", detail)
            except FlowMessageNotSent as exc:
                _log_run(db, tenant_id, flow.id, guest_id, node, "skipped", f"Template not sent: {exc}")
            except Exception as exc:
                _log_run(db, tenant_id, flow.id, guest_id, node, "failed", error=str(exc))
            current_id = _next_node_id(edges_by_from, current_id)
            continue

        if node_type == "action":
            try:
                detail = _execute_action_node(db, tenant_id, guest_id, node)
                _log_run(db, tenant_id, flow.id, guest_id, node, "success", detail)
            except Exception as exc:
                _log_run(db, tenant_id, flow.id, guest_id, node, "failed", error=str(exc))
            current_id = _next_node_id(edges_by_from, current_id)
            continue

        if node_type == "condition":
            result = _evaluate_condition(db, tenant_id, guest_id, conversation_id, node)
            _log_run(db, tenant_id, flow.id, guest_id, node, "success", f"{node.get('condition')} -> {result}")
            current_id = _next_node_id(edges_by_from, current_id, branch=result)
            continue

        if node_type == "delay":
            next_id = _next_node_id(edges_by_from, current_id)
            if not next_id:
                _log_run(db, tenant_id, flow.id, guest_id, node, "success", "Delay with no next node -- flow ended")
                break
            delay_minutes = int(node.get("delay_minutes") or 60)
            from app.models.flow_execution import FlowPendingExecution
            from app.models.base import gen_uuid
            db.add(FlowPendingExecution(
                id=gen_uuid(), tenant_id=tenant_id, flow_id=flow.id, node_id=next_id,
                guest_id=guest_id, conversation_id=conversation_id,
                context={"guest_id": guest_id, "conversation_id": conversation_id},
                resume_at=datetime.now(timezone.utc) + timedelta(minutes=delay_minutes),
                status="pending",
            ))
            _log_run(db, tenant_id, flow.id, guest_id, node, "waiting", f"Waiting {delay_minutes}m")
            db.commit()
            return

        log.warning("flow_unknown_node_type", node_type=node_type, flow_id=flow.id)
        break

    db.commit()


class FlowMessageNotSent(Exception):
    """A flow message that must not go out; the reason is logged on the flow run."""


def _send_flow_message(db: Session, tenant_id: str, guest_id: str, conversation_id: Optional[str], text: str, *,
                       media_type: Optional[str] = None, media_url: Optional[str] = None, meta: Optional[dict] = None) -> str:
    """Send a flow "message" node's text to the guest on their official WhatsApp thread (Message row + send_whatsapp, the
    pipeline agent replies use; pre-authored, not AI-generated).

    Plain text only reaches a guest inside WhatsApp's 24-hour window (Meta drops it otherwise), so outside the window the
    step is refused with a reason instead of queueing a message that never arrives. The canvas steps (flow_nodes) pass a
    file key / map pin / interactive spec, which send_whatsapp turns into the right Meta message. Returns the message id. Never written into a thread mirrored
    from an agent's personal WhatsApp (whatsapp_state only returns official threads). Stamped sender_kind="system": an
    automatic flow message is not a person contacting the guest (work_queue_signals.touch_rows)."""
    import uuid
    from app.models.conversation import ChannelType, Message, MessageDirection, MessageDeliveryState
    from app.services.booking_agenda_service import whatsapp_state

    del conversation_id   # the flow's own thread may be Instagram or a personal-WhatsApp mirror: always the official one
    state = whatsapp_state(db, tenant_id, guest_id)
    if not state["conversation_id"]:
        raise FlowMessageNotSent("the guest has no WhatsApp chat with the business number yet")
    if not state["window_open"]:
        raise FlowMessageNotSent("the guest's 24-hour WhatsApp window is closed; a plain message would not be delivered")

    message = Message(
        id=str(uuid.uuid4()), tenant_id=tenant_id, conversation_id=state["conversation_id"],
        direction=MessageDirection.OUTBOUND, channel=ChannelType.WHATSAPP,
        body=text, delivery_state=MessageDeliveryState.QUEUED, channel_status="queued",
        sender_name="Flow", sender_kind="system", media_type=media_type, media_url=media_url,
        channel_metadata=meta or None,
    )
    db.add(message)
    db.flush()
    db.commit()

    from app.workers.tasks.send_whatsapp import send_whatsapp
    send_whatsapp.delay(message_id=message.id, tenant_id=tenant_id)
    return message.id


def _send_flow_template(db: Session, tenant_id: str, guest_id: str, node: dict) -> str:
    """Send a flow "template" node: an approved template with its body values filled for this guest (node
    ``variable_map``, the campaigns' shape: first_name / name / phone / static, with a fallback). Opens the guest's
    official WhatsApp conversation when there is none. Raises FlowMessageNotSent with the reason it can't go."""
    import uuid
    from types import SimpleNamespace

    from app.models.conversation import ChannelType, Message, MessageDeliveryState, MessageDirection
    from app.models.guest import Guest
    from app.models.tenant import Tenant
    from app.services import wa_template_service as wts
    from app.services import whatsapp_start_service as start
    from app.workers.tasks.send_whatsapp import _bad_number_reason

    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
    if guest is None:
        raise FlowMessageNotSent("guest not found")
    bad = _bad_number_reason((guest.phone or "").strip())
    if bad:
        raise FlowMessageNotSent(bad)
    template_id = node.get("template_id")
    if not template_id:
        raise FlowMessageNotSent("no template picked on this step")
    from app.api.v1.endpoints.messaging import WATemplate

    tmpl_row = db.query(WATemplate).filter_by(id=template_id, tenant_id=tenant_id).first()
    if tmpl_row is None:
        raise FlowMessageNotSent("the template no longer exists")
    vmap = node.get("variable_map") or {}
    missing = wts.unmapped_variables(tmpl_row.components or [], vmap)
    if missing:
        raise FlowMessageNotSent(f"no value set for {', '.join(missing)}")
    who = SimpleNamespace(name=guest.name, phone=guest.phone)
    indices = wts.template_variables(tmpl_row.components or []).get("body", [])
    variables = [wts.resolve_variable((vmap.get("body") or {}).get(str(i)) or {}, who) for i in indices]
    if any(not v for v in variables):
        raise FlowMessageNotSent("a template value came out empty and has no fallback")
    try:
        tmpl, text = start.template_message(db, tenant_id, template_id, variables)
    except start.Refused as exc:
        raise FlowMessageNotSent(str(getattr(exc, "detail", exc))) from None
    from app.services import wa_threads

    if wa_threads.only_on_staff_phone(db, tenant_id, guest.id):
        raise FlowMessageNotSent("the guest's WhatsApp chat is on a personal phone")
    tenant = db.query(Tenant).filter_by(id=tenant_id).first()
    conv, _created = start._open_official_conversation(db, tenant, guest.id)
    message = Message(
        id=str(uuid.uuid4()), tenant_id=tenant_id, conversation_id=conv.id, direction=MessageDirection.OUTBOUND,
        channel=ChannelType.WHATSAPP, body=text, delivery_state=MessageDeliveryState.QUEUED, channel_status="queued",
        sender_name="Flow", sender_kind="system",
        channel_metadata={"template_id": tmpl.id, "template_name": tmpl.name, "source": "flow"},
    )
    db.add(message)
    db.commit()
    from app.workers.tasks.send_whatsapp import send_whatsapp_template

    send_whatsapp_template.delay(message_id=message.id, tenant_id=tenant_id, template_name=tmpl.name,
                                 language_code=tmpl.language or "en", variables=variables)
    return f"Template '{tmpl.name}' sent"
