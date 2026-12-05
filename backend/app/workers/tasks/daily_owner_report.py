"""The owner's daily brief email (option C, owner pick 21 Oct 2026): morning brief at 08:00 IST (yesterday) and evening check at
19:00 IST (today so far), built by owner_brief_service and rendered by owner_brief_email.

Recipients: active OWNER / MANAGER users who keep it on (owner_brief_delivery: master switch, morning / evening each, channel
email / WhatsApp / both; Settings > Notifications). Each person's lines follow their own capabilities (owner_brief_lines); booking
money in the sentences needs ``bookings.read``. WhatsApp goes as the approved template or not at all (state recorded on the
person). Nothing is sent on a day with no activity and nothing to do. Task names and beat entries are unchanged.
"""

import asyncio

import structlog
from celery import shared_task

from app.core.config import settings
from app.core.database import SessionLocal, set_tenant_context
from app.models.tenant import Tenant
from app.models.user import User
from app.services import owner_brief_delivery as delivery
from app.services import owner_brief_email, owner_brief_service
from app.services.personal_calls import is_personal_tenant

log = structlog.get_logger()

PREF_KEY = delivery.MASTER
ALL_LINES = {"leads.read", "calls.read", "bookings.read", "revenue.read", "marketing.read"}


def _app_url() -> str:
    return (settings.FRONTEND_URL or "").rstrip("/")


def recipients(db, tenant_id: str, kind: str = "morning") -> list[User]:
    """People holding reports.business (owners / managers by default) who keep this brief (``kind``) on and have a way
    to get it (email, or WhatsApp chosen)."""
    users = (db.query(User).filter(User.tenant_id == tenant_id, User.is_active.is_(True), User.is_deleted.is_(False)).all())
    return [u for u in users if delivery.wants(u, kind) and (delivery.by_email(u) or delivery.by_whatsapp(u))
            and delivery.eligible(db, u)]


@shared_task(name="reports.send_daily_owner_report", bind=True, max_retries=2)
def send_daily_owner_report(self, tenant_id: str, day: str | None = None, to_email: str | None = None, kind: str = "morning"):
    """Build and email one workspace's brief. ``to_email`` sends one copy there instead (manual test), even on a quiet day.
    ``day`` is accepted for old callers and ignored: the brief always covers yesterday (morning) or today so far (evening)."""
    from app.services.authz_service import get_capabilities
    from app.services.email_service import _send

    db = SessionLocal()
    try:
        set_tenant_context(db, tenant_id)
        tenant = db.query(Tenant).filter_by(id=tenant_id).first()
        if not tenant:
            log.warning("owner_brief_tenant_missing", tenant_id=tenant_id)
            return {"tenant_id": tenant_id, "status": "no_tenant"}
        name = tenant.brand_name or tenant.name

        # (email or None, user or None, capabilities): a manual test copy reads like the owner's (every line).
        if to_email:
            targets = [(to_email, None, None)]
        else:
            targets = [(u.email if delivery.by_email(u) else None, u if delivery.by_whatsapp(u) else None, set(get_capabilities(db, u)))
                       for u in recipients(db, tenant_id, kind)]
        if not targets:
            log.info("owner_brief_no_recipients", tenant_id=tenant_id)
            return {"tenant_id": tenant_id, "status": "no_recipients"}

        briefs: dict[tuple, dict] = {}
        sent = failed = wa_sent = 0
        wa_held: dict[str, int] = {}
        for addr, wa_user, caps in targets:
            money = True if caps is None else "bookings.read" in caps
            key = (money, frozenset(caps) if caps is not None else None)
            if key not in briefs:
                briefs[key] = owner_brief_service.build(db, tenant, kind=kind, app_url=_app_url(), money=money,
                                                        caps=caps if caps is not None else ALL_LINES)
            brief = briefs[key]
            if not brief["worth_sending"] and not to_email:
                log.info("owner_brief_skipped_quiet_day", tenant_id=tenant_id, kind=kind, day=brief["day"])
                return {"tenant_id": tenant_id, "status": "quiet_day", "day": brief["day"]}
            if addr:
                ok = asyncio.run(_send(addr, owner_brief_email.subject(brief, name), owner_brief_email.html(brief, name),
                                       owner_brief_email.text(brief, name)))
                sent, failed = sent + bool(ok), failed + (not ok)
            if wa_user is not None:
                result = delivery.send_whatsapp(db, wa_user, brief, name)
                if result == "sent":
                    wa_sent += 1
                else:
                    wa_held[result] = wa_held.get(result, 0) + 1
        db.commit()                     # the WhatsApp outcome is kept on each person (Settings shows it)
        day_sent = next(iter(briefs.values()))["day"]
        log.info("owner_brief_sent", tenant_id=tenant_id, kind=kind, day=day_sent, sent=sent, failed=failed,
                 whatsapp_sent=wa_sent, whatsapp_held=wa_held)
        return {"tenant_id": tenant_id, "kind": kind, "day": day_sent, "sent": sent, "failed": failed,
                "whatsapp_sent": wa_sent, "whatsapp_held": wa_held}
    finally:
        db.close()


@shared_task(name="reports.daily_owner_report_all_tenants")
def daily_owner_report_all_tenants(kind: str = "morning"):
    """Fan out to every active workspace. Beat fires this at 08:00 (morning) and 19:00 (evening) IST."""
    if not settings.RESEND_API_KEY:
        # Without a key nothing can be sent; skip loudly instead of looking healthy.
        log.warning("owner_brief_skipped_no_email_key")
        return {"tenants_queued": 0, "reason": "no_email_key"}
    db = SessionLocal()
    try:
        # Personal (Yaad) workspaces get their own evening email (tasks personal.daily_digest), not the hotel brief.
        tenant_ids = [t.id for t in db.query(Tenant).filter(Tenant.is_active.is_(True)).all() if not is_personal_tenant(t)]
    finally:
        db.close()
    for tid in tenant_ids:
        send_daily_owner_report.delay(tid, kind=kind)
    log.info("owner_brief_queued", tenants=len(tenant_ids), kind=kind)
    return {"tenants_queued": len(tenant_ids), "kind": kind}
