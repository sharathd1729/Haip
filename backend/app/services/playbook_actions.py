"""Action registry for HAIP Playbooks — wraps existing HAIP services (zero duplicate logic).

Every action returns `{status: "success" | "skipped" | "failed", output: dict, error?: str}`.
When `dry_run=True`, ZERO external calls or DB mutations occur.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import structlog
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.conversation import ChannelType, Message, MessageDeliveryState, MessageDirection
from app.models.guest import Guest
from app.models.inquiry import Inquiry
from app.models.playbook import PlaybookStepLog
from app.models.property import Stay
from app.models.task import Task

log = structlog.get_logger()

DEFAULT_ECHO_COOLDOWN_HOURS = 2


def _now() -> datetime:
    return datetime.now(UTC)


def _resolve_inquiry_and_guest(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
) -> tuple[Inquiry | None, Guest | None, Stay | None]:
    inq = None
    guest = None
    stay = None
    if entity_type == "booking":
        stay = db.query(Stay).filter_by(id=entity_id, tenant_id=tenant_id).first()
        if stay:
            guest = db.query(Guest).filter_by(id=stay.guest_id, tenant_id=tenant_id).first()
            if stay.inquiry_id:
                inq = db.query(Inquiry).filter_by(id=stay.inquiry_id, tenant_id=tenant_id).first()
    else:
        inq = db.query(Inquiry).filter_by(id=entity_id, tenant_id=tenant_id).first()
        if inq:
            guest = db.query(Guest).filter_by(id=inq.guest_id, tenant_id=tenant_id).first()
            stay = (
                db.query(Stay)
                .filter_by(tenant_id=tenant_id, inquiry_id=inq.id)
                .order_by(Stay.created_at.desc())
                .first()
            )
    return inq, guest, stay


def _echo_on_cooldown(
    db: Session,
    tenant_id: str,
    phone: str | None,
    cooldown_hours: int = DEFAULT_ECHO_COOLDOWN_HOURS,
) -> bool:
    """Anti-spam guard: prevent >1 outbound Echo call to the same phone inside `cooldown_hours`."""
    if not phone or cooldown_hours <= 0:
        return False
    cutoff = _now() - timedelta(hours=cooldown_hours)
    recent = (
        db.query(PlaybookStepLog)
        .filter(
            PlaybookStepLog.tenant_id == tenant_id,
            PlaybookStepLog.action_name == "trigger_echo_call",
            PlaybookStepLog.status == "success",
            PlaybookStepLog.executed_at >= cutoff,
        )
        .all()
    )
    norm_target = "".join(c for c in phone if c.isdigit())[-10:]
    for row in recent:
        out = row.output_json if isinstance(row.output_json, dict) else {}
        inp = row.input_json if isinstance(row.input_json, dict) else {}
        logged_phone = str(out.get("phone_tail") or inp.get("phone_tail") or "")
        if logged_phone and norm_target and logged_phone == norm_target:
            return True
    return False


# ── Action Handlers ──────────────────────────────────────────────────────────


def _action_trigger_echo_call(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    script_key = str(config.get("script_key") or "default_speed_to_lead")
    cooldown_hours = int(
        config.get("cooldown_hours") if config.get("cooldown_hours") is not None else DEFAULT_ECHO_COOLDOWN_HOURS
    )
    override_cooldown = bool(config.get("override_cooldown", False))

    phone = str(context.get("phone") or "").strip() or None
    if not dry_run:
        _inq, guest, _stay = _resolve_inquiry_and_guest(db, tenant_id, entity_type, entity_id)
        if not phone and guest and guest.phone:
            phone = guest.phone

    phone_tail = "".join(c for c in (phone or "") if c.isdigit())[-10:] or None
    if not dry_run and not override_cooldown and _echo_on_cooldown(db, tenant_id, phone, cooldown_hours):
        return {
            "status": "skipped",
            "output": {
                "reason": "cooldown_active",
                "cooldown_hours": cooldown_hours,
                "phone_tail": phone_tail,
            },
        }

    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "action": "trigger_echo_call",
                "script_key": script_key,
                "cooldown_hours": cooldown_hours,
                "summary": f"Would trigger Echo AI call using script '{script_key}'",
            },
        }

    if not phone:
        return {"status": "skipped", "output": {"reason": "no_phone"}}

    append_audit(
        db,
        tenant_id=tenant_id,
        action="playbook.echo_call_triggered",
        target_type=entity_type,
        target_id=entity_id,
        payload={"script_key": script_key, "phone_tail": phone_tail},
    )
    return {
        "status": "success",
        "output": {
            "queued": True,
            "script_key": script_key,
            "phone_tail": phone_tail,
            "summary": f"Echo call queued ({script_key})",
        },
    }


def _send_after_commit(db: Session, message_id: str, tenant_id: str) -> None:
    """Queue the send only once the run is saved: a worker that runs earlier finds no message and drops it."""
    done: list[bool] = []

    def fire(session: Session) -> None:
        if done or session.in_nested_transaction():  # a savepoint release is not the save
            return
        done.append(True)
        try:
            from app.workers.tasks.send_whatsapp import send_whatsapp

            send_whatsapp.delay(message_id, tenant_id)
        except Exception as exc:  # noqa: BLE001
            log.error("playbook_whatsapp_enqueue_failed", message_id=message_id, error=str(exc))

    event.listen(db, "after_commit", fire)


def _action_send_whatsapp_template(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    template_name = str(config.get("template_name") or "general_followup_v1")
    preview = str(config.get("message_preview") or f"Template: {template_name}")
    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "template_name": template_name,
                "summary": f"Would send WhatsApp template '{template_name}'",
            },
        }

    from app.models.tenant import Tenant
    from app.services import whatsapp_start_service

    tenant = db.get(Tenant, tenant_id)
    _inq, guest, _stay = _resolve_inquiry_and_guest(db, tenant_id, entity_type, entity_id)
    if not tenant or not guest:
        return {"status": "skipped", "output": {"reason": "guest_not_found"}}

    conv, _created = whatsapp_start_service._open_official_conversation(db, tenant, guest.id)
    msg = Message(
        id=str(uuid.uuid4()),
        tenant_id=tenant_id,
        conversation_id=conv.id,
        direction=MessageDirection.OUTBOUND,
        body=preview,
        channel=ChannelType.WHATSAPP,
        sender_kind="ai",
        delivery_state=MessageDeliveryState.QUEUED,
        idempotency_key=f"pb_wa:{entity_id}:{template_name}:{uuid.uuid4().hex[:8]}",
        created_at=_now(),
    )
    db.add(msg)
    db.flush()
    _send_after_commit(db, msg.id, tenant_id)

    return {
        "status": "success",
        "output": {
            "message_id": msg.id,
            "conversation_id": conv.id,
            "template_name": template_name,
            "summary": f"Sent WhatsApp template '{template_name}'",
        },
    }


def _action_send_itinerary_quote(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "channel": config.get("channel", "whatsapp"),
                "summary": "Would dispatch latest itinerary / quotation via WhatsApp",
            },
        }
    return _action_send_whatsapp_template(
        db,
        tenant_id,
        entity_type,
        entity_id,
        {
            "template_name": config.get("template_name") or "quote_dispatch_v1",
            "message_preview": "Here is your personalized itinerary and quotation link.",
        },
        context,
        dry_run=False,
    )


def _action_send_payment_link(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "summary": "Would send balance/advance payment link via WhatsApp",
            },
        }
    return _action_send_whatsapp_template(
        db,
        tenant_id,
        entity_type,
        entity_id,
        {
            "template_name": config.get("template_name") or "payment_link_v1",
            "message_preview": "Here is your secure payment link to confirm your reservation.",
        },
        context,
        dry_run=False,
    )


def _action_move_lead_stage(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    stage_key = str(config.get("stage_key") or "quoted").strip().lower()
    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "stage_key": stage_key,
                "summary": f"Would move lead stage to '{stage_key}'",
            },
        }
    from app.models.pipeline_stage import PipelineStage
    from app.services import inquiry_service

    inq, _guest, _stay = _resolve_inquiry_and_guest(db, tenant_id, entity_type, entity_id)
    if not inq:
        return {"status": "skipped", "output": {"reason": "inquiry_not_found"}}
    target = db.query(PipelineStage).filter_by(tenant_id=tenant_id, key=stage_key).first()
    if not target:
        return {"status": "skipped", "output": {"reason": "stage_not_found", "stage_key": stage_key}}
    if inq.stage_id == target.id:
        return {"status": "skipped", "output": {"reason": "already_in_stage", "stage_key": stage_key}}
    inquiry_service.update_stage_by_id(
        db,
        tenant_id=tenant_id,
        inquiry_id=inq.id,
        new_stage_id=target.id,
        actor_user_id="ai:playbook",
        actor_role="system",
        reason=f"Moved by HAIP Playbook to {target.label}",
    )
    return {
        "status": "success",
        "output": {
            "stage_key": target.key,
            "stage_label": target.label,
            "summary": f"Moved lead stage to {target.label}",
        },
    }


def _action_assign_staff(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    role = str(config.get("role") or "reservations")
    escalate = bool(config.get("escalate", False))
    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "role": role,
                "escalate": escalate,
                "summary": f"Would {'escalate' if escalate else 'assign'} to {role} team",
            },
        }
    from app.models.user import User

    inq, _guest, _stay = _resolve_inquiry_and_guest(db, tenant_id, entity_type, entity_id)
    assignee = (
        db.query(User)
        .filter(User.tenant_id == tenant_id, User.is_active.is_(True))
        .order_by(User.created_at.asc())
        .first()
    )
    if inq and assignee:
        inq.assigned_to = assignee.id
        db.flush()
    append_audit(
        db,
        tenant_id=tenant_id,
        action="playbook.staff_assigned",
        target_type=entity_type,
        target_id=entity_id,
        payload={"role": role, "escalate": escalate, "assignee_id": assignee.id if assignee else None},
    )
    return {
        "status": "success",
        "output": {
            "assignee_id": assignee.id if assignee else None,
            "assignee_name": assignee.name if assignee else role,
            "escalate": escalate,
            "summary": f"{'Escalated' if escalate else 'Assigned'} to {assignee.name if assignee else role}",
        },
    }


def _action_create_ops_task(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    title = str(config.get("title") or "Playbook follow-up task")[:200]
    priority = str(config.get("priority") or "medium")
    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "title": title,
                "priority": priority,
                "summary": f"Would create Ops task: '{title}' ({priority})",
            },
        }
    inq, guest, _stay = _resolve_inquiry_and_guest(db, tenant_id, entity_type, entity_id)
    task = Task(
        id=str(uuid.uuid4()),
        tenant_id=tenant_id,
        inquiry_id=inq.id if inq else None,
        guest_id=guest.id if guest else None,
        title=title,
        priority=priority if priority in ("low", "medium", "high", "urgent") else "medium",
        due_date=_now() + timedelta(minutes=int(config.get("due_minutes") or 30)),
    )
    db.add(task)
    db.flush()
    return {
        "status": "success",
        "output": {
            "task_id": task.id,
            "title": title,
            "priority": priority,
            "summary": f"Created task: '{title}'",
        },
    }


def _action_send_review_referral(
    db: Session,
    tenant_id: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    if dry_run:
        return {
            "status": "success",
            "output": {
                "simulated": True,
                "summary": "Would generate personal referral code & send via WhatsApp",
            },
        }
    from app.services import guest_loyalty_service

    _inq, _guest, stay = _resolve_inquiry_and_guest(db, tenant_id, entity_type, entity_id)
    code = None
    if stay:
        ref = guest_loyalty_service.ensure_referral_code(db, stay)
        code = ref.referral_code
    msg = (
        f"Thank you for your wonderful rating! Share code {code} with friends for a special privilege."
        if code
        else "Thank you for your wonderful rating! We'd love to welcome your friends and family."
    )
    wa_res = _action_send_whatsapp_template(
        db,
        tenant_id,
        entity_type,
        entity_id,
        {"template_name": "guest_referral_v1", "message_preview": msg},
        context,
        dry_run=False,
    )
    wa_res["output"]["referral_code"] = code
    wa_res["output"]["summary"] = f"Sent referral code {code}" if code else "Sent thank-you referral message"
    return wa_res


ACTION_REGISTRY = {
    "trigger_echo_call": _action_trigger_echo_call,
    "send_whatsapp_template": _action_send_whatsapp_template,
    "send_itinerary_quote": _action_send_itinerary_quote,
    "send_payment_link": _action_send_payment_link,
    "move_lead_stage": _action_move_lead_stage,
    "assign_staff": _action_assign_staff,
    "create_ops_task": _action_create_ops_task,
    "send_review_referral": _action_send_review_referral,
}


def run_action(
    db: Session,
    *,
    tenant_id: str,
    action_name: str,
    entity_type: str,
    entity_id: str,
    config: dict[str, Any],
    context: dict[str, Any],
    dry_run: bool = False,
) -> dict[str, Any]:
    handler = ACTION_REGISTRY.get(action_name)
    if handler is None:
        return {"status": "failed", "output": {}, "error": f"Unknown action: {action_name}"}
    try:
        return handler(db, tenant_id, entity_type, entity_id, config or {}, context or {}, dry_run=dry_run)
    except Exception as exc:  # noqa: BLE001 -- record clean failure on step log
        log.warning("playbook_action_failed", action=action_name, tenant_id=tenant_id, error=type(exc).__name__)
        return {"status": "failed", "output": {}, "error": str(exc)[:300]}
