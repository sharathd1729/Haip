"""Pre-checkout service recovery check (Phase 1 Step 5): when a serious problem on a stay was fixed (or came back), one
WhatsApp 18-24 h before check-out asks if everything is comfortable now, so the guest can say so while it can still be put
right. Mirrors ops_midstay_check. Runs from ops_auto_messages.run_tenant (hourly), only when ops_settings.auto_work_on.

One ops_auto_messages row per stay ever (kind recovery_check, recipient guest): "sent" never repeats. Inside the guest's
24 h window it goes as text; outside, the row is "skipped" and retried next hour while the 18-24 h window lasts.
Reply (whatsapp.py): "all good" = response ok; anything else = response flagged + one high ops_manager complaint ticket.
ops_review_request holds its ask while the check is unanswered or flagged (pending_or_unresolved).
"""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import structlog
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models.ops import OpsEscalationEvent, OpsItem
from app.models.ops_files import OpsFile
from app.models.ops_fleet import OpsAutoMessage
from app.models.property import Stay
from app.services import ops_auto_messages as auto
from app.services import ops_escalation_service as esc
from app.services import ops_midstay_check as mid
from app.services import ops_money as money
from app.services.safety_watch import good_news

log = structlog.get_logger()

KIND = "recovery_check"
WINDOW_MIN, WINDOW_MAX = timedelta(hours=18), timedelta(hours=24)
ANSWER_WINDOW = timedelta(hours=24)
DAY_START, DAY_END = time(8, 0), time(21, 0)


def enabled(db: Session, tenant_id: str) -> bool:
    row = esc.get_settings_row(db, tenant_id)
    return bool(row and row.auto_work_on)


def qualifying_issue(db: Session, tenant_id: str, stay_id: str) -> OpsItem | None:
    """The latest ticket on this stay that was serious and fixed, or that the guest reopened."""
    reopened = db.query(OpsEscalationEvent.item_id).filter(
        OpsEscalationEvent.tenant_id == tenant_id, OpsEscalationEvent.event == "reopened"
    )
    items = (
        db.query(OpsItem)
        .filter(
            OpsItem.tenant_id == tenant_id,
            OpsItem.stay_id == stay_id,
            OpsItem.status != "cancelled",
            OpsItem.source != "test",
        )
        .order_by(OpsItem.created_at.desc())
        .all()
    )
    ids = {r[0] for r in reopened.filter(OpsEscalationEvent.item_id.in_([i.id for i in items] or ["-"]))}
    for i in items:
        if (i.status == "resolved" and i.severity in ("critical", "high")) or i.id in ids:
            return i
    return None


def _checkout_dt(stay: Stay, tz) -> datetime:
    at = time(11, 0)
    if stay.check_out_time:
        try:
            h, m = stay.check_out_time.split(":")[:2]
            at = time(int(h), int(m))
        except ValueError:
            pass
    return datetime.combine(stay.check_out, at, tzinfo=tz).astimezone(UTC)


def _deliver(db: Session, f: OpsFile, stay: Stay, issue_label: str) -> tuple[str, str | None]:
    """(via, None) when queued, else (via, reason). Text only: a template would not carry the reply handling."""
    from app.services.booking_agenda_service import whatsapp_state
    from app.services.wa_booking_messages import Target, send_guest_text

    if (why := mid.guest_hold(db, f.tenant_id, stay.guest)) is not None:
        return "text", why
    if not whatsapp_state(db, f.tenant_id, stay.guest_id)["window_open"]:
        return "text", "the guest's 24-hour window is closed"
    target = Target("ops_file", f.id, "ops:", {"source": "ops", "ops_file_id": f.id}, "ops_file")
    text = f"Earlier we fixed {issue_label} — is everything comfortable ahead of checkout?"
    out = send_guest_text(db, f.tenant_id, stay.guest, text, target=target, event=KIND, sender_kind="system", autonomous=True)
    return "text", None if out["status"] in ("queued", "duplicate") else (out["reason"] or "not sent")


def run_tenant(db: Session, tenant_id: str, now: datetime, tz) -> None:
    local = now.astimezone(tz)
    if not enabled(db, tenant_id) or not (DAY_START <= local.time() < DAY_END):
        return
    rows = (
        db.query(OpsFile, Stay)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .filter(
            OpsFile.tenant_id == tenant_id,
            Stay.tenant_id == tenant_id,
            Stay.status.in_(("confirmed", "checked_in")),
            OpsFile.state.notin_(mid.ENDED),
            OpsFile.no_show_at.is_(None),
        )
        .all()
    )
    for f, stay in rows:
        try:
            if not (WINDOW_MIN <= _checkout_dt(stay, tz) - now <= WINDOW_MAX):
                continue
            issue = qualifying_issue(db, tenant_id, stay.id)
            if issue is None:
                continue
            row = auto._row(db, f, KIND, "guest")
            if row is None:
                continue
            via, reason = _deliver(db, f, stay, (issue.title or "the problem").split(":")[-1].strip().lower()[:80])
            row.via, row.reason, row.attempts = via, reason, (row.attempts or 0) + 1
            row.status = "skipped" if reason else "sent"
            if row not in db:
                db.add(row)
            if reason:
                log.info("ops_recovery_check_skipped", tenant_id=tenant_id, file_id=f.id, reason=reason)
            else:
                row.sent_at = now
                money.event(db, f, "Asked the guest if everything is comfortable before check-out.", auto=True)
            db.commit()
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            log.error("ops_recovery_check_failed", tenant_id=tenant_id, file_id=f.id, error=str(exc)[:300])


def on_guest_message(
    db: Session,
    tenant_id: str,
    guest_id: str | None,
    conversation_id: str | None,
    body: str | None,
    now: datetime | None = None,
    message_id: str | None = None,
) -> str | None:
    """The guest's answer to a check sent in the last 24 h: "positive" | "flagged", or None. Commits."""
    text = (body or "").strip()
    if not text or not guest_id:
        return None
    now = now or datetime.now(UTC)
    hit = (
        db.query(OpsAutoMessage, OpsFile, Stay)
        .join(OpsFile, OpsFile.id == OpsAutoMessage.file_id)
        .join(Stay, Stay.id == OpsFile.stay_id)
        .filter(
            OpsAutoMessage.tenant_id == tenant_id,
            OpsAutoMessage.kind == KIND,
            OpsAutoMessage.status == "sent",
            OpsAutoMessage.response.is_(None),
            Stay.tenant_id == tenant_id,
            Stay.guest_id == guest_id,
        )
        .order_by(OpsAutoMessage.sent_at.desc())
        .first()
    )
    if hit is None:
        return None
    row, f, stay = hit
    sent = row.sent_at if row.sent_at is None or row.sent_at.tzinfo else row.sent_at.replace(tzinfo=UTC)
    if sent is None or now - sent > ANSWER_WINDOW:
        return None
    positive = mid.is_positive(text) or good_news(text)
    answer = "ok" if positive else "flagged"
    claimed = db.execute(
        update(OpsAutoMessage)
        .where(OpsAutoMessage.id == row.id, OpsAutoMessage.response.is_(None))
        .values(response=answer)
        .execution_options(synchronize_session=False)
    ).rowcount
    if not claimed:
        return None
    if positive:
        money.event(db, f, "Pre-checkout check: the guest says everything is comfortable.", auto=True)
        db.commit()
        return "positive"
    money.event(db, f, "Pre-checkout check: the guest is not happy. An ops item was raised for the manager.", auto=True)
    db.commit()
    existing = db.query(OpsItem.id).filter_by(tenant_id=tenant_id, source_ref=f"recovery:{row.id}").first()
    if existing is None:
        _, send_ids = esc.create_item(
            db,
            tenant_id,
            title="Guest not happy before check-out"[:200],
            severity="high",
            duty="ops_manager",
            category="complaint",
            ring_now=True,
            source="guest_chat",
            source_ref=f"recovery:{row.id}",
            property_id=stay.property_id,
            stay_id=stay.id,
            guest_id=guest_id,
            conversation_id=conversation_id,
            summary=text[:500],
        )
        db.commit()
        from app.workers.tasks.ops_escalation import queue_delivery

        queue_delivery(tenant_id, send_ids)
    return "flagged"


def pending_or_unresolved(db: Session, tenant_id: str, stay_id: str) -> bool:
    return (
        db.query(OpsAutoMessage.id)
        .join(OpsFile, OpsFile.id == OpsAutoMessage.file_id)
        .filter(
            OpsAutoMessage.tenant_id == tenant_id,
            OpsFile.stay_id == stay_id,
            OpsAutoMessage.kind == KIND,
            OpsAutoMessage.status == "sent",
            (OpsAutoMessage.response.is_(None)) | (OpsAutoMessage.response == "flagged"),
        )
        .first()
        is not None
    )
