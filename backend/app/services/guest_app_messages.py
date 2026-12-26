"""What the guest app sends on WhatsApp by itself, only while the business has it on:

  link       the private link, once, when the booking is first paid (guest_app.send_link_on_booking)
  reminder   3 days and 1 day before, only while something is still missing (guest_app.remind_missing), 9:30 to 20:00
  extra      "Your Bonfire night is booked": after a paid extra

Plain text in the guest's 24-hour window, else the approved template ``haip_trip_link_v1`` (link, reminder), else not sent
and said so where the team looks (Arrivals shows whether the link was opened). Each has its own key, so none goes twice.
"""

from __future__ import annotations

from datetime import datetime, timedelta

import structlog
from sqlalchemy.orm import Session

from app.models.guest_addons import GuestAddonOrder
from app.models.property import Stay
from app.models.tenant import Tenant
from app.services import guest_app, guest_app_config, guest_checkin, guest_login, ops_midstay_check
from app.services import wa_booking_messages as wa
from app.services.booking_agenda_service import tenant_today, whatsapp_state
from app.services.guest_names import best_first_name

log = structlog.get_logger()

LINK_TEMPLATE = "haip_trip_link_v1"  # {{1}} first name {{2}} what for {{3}} what to do; button = the link
REMIND_DAYS = (3, 1)


def _say(db: Session, stay: Stay, event: str, text: str, values: list[str] | None, actor_id: str | None = None) -> dict:
    guest = stay.guest
    if guest is None:
        return {"status": "skipped", "reason": "no guest on this booking"}
    kw = {
        "target": wa.Target(
            "booking", stay.id, f"gapp:{stay.id[:36]}:", {"source": "guest_app", "stay_id": stay.id}, "guest_app"
        ),
        "event": event,
        "actor_user_id": actor_id,
        "sender_kind": "human" if actor_id else "system",
        "autonomous": actor_id is None,
    }
    if whatsapp_state(db, stay.tenant_id, guest.id)["window_open"]:
        return wa.send_guest_text(db, stay.tenant_id, guest, text, **kw)
    if values is None:
        return {"status": "skipped", "reason": "the 24-hour window is closed"}
    token = guest_login.link_for(db, stay).rsplit("/", 1)[-1]
    return wa.send_guest_template(db, stay.tenant_id, guest, LINK_TEMPLATE, values, url_suffix=token, **kw)


def send_link(db: Session, stay: Stay, actor_id: str | None = None, event: str = "link") -> dict:
    name, title = best_first_name(db, stay.tenant_id, stay.guest), guest_app.title_for(db, stay)
    link = guest_login.link_for(db, stay)
    db.commit()
    todo = "Check in, choose extras and ask us anything here."
    text = (
        f"Hello {name}, this is your page for {title}, {guest_app.dates(stay)}. {todo}\n{link}\nPlease don't share it."
    )
    return _say(db, stay, event, text, [name, f"{title}, {guest_app.dates(stay)}", todo], actor_id)


def remind(db: Session, stay: Stay, event: str, actor_id: str | None = None) -> dict:
    """ "Still needed: 2 IDs and the balance." Nothing missing = nothing sent."""
    tenant = db.get(Tenant, stay.tenant_id)
    cfg = guest_app_config.get(tenant)
    from app.services import guest_addons

    link = guest_addons.ensure_link(db, stay)
    form = guest_checkin.form_for(db, stay)
    p = guest_checkin.progress(db, link, stay, cfg, guest_app.money_line(db, stay)["owed"], form)
    words = guest_checkin.missing_words(p)
    if not words:
        return {"status": "skipped", "reason": "nothing is missing"}
    need = " and ".join([", ".join(words[:-1]), words[-1]] if len(words) > 1 else words)
    name, title = best_first_name(db, stay.tenant_id, stay.guest), guest_app.title_for(db, stay)
    url = guest_login.link_for(db, stay)
    db.commit()
    text = f"Hello {name}, before {title} on {stay.check_in.day} {stay.check_in:%B} we still need {need}.\n{url}"
    return _say(db, stay, event, text, [name, f"{title}, {guest_app.dates(stay)}", f"We still need {need}."], actor_id)


def after_booking(db: Session, tenant_id: str, stay: Stay) -> None:
    """Called with the first payment on a booking. Best effort: the invoice must never wait for it."""
    cfg = guest_app_config.for_tenant(db, tenant_id)
    if not cfg.enabled or not cfg.send_link_on_booking or ops_midstay_check.guest_hold(db, tenant_id, stay.guest):
        return
    out = send_link(db, stay)
    log.info("guest_app_link", tenant_id=tenant_id, stay_id=stay.id, status=out["status"], reason=out.get("reason"))


def after_paid_extra(db: Session, tenant_id: str, order: GuestAddonOrder) -> None:
    stay = db.get(Stay, order.stay_id)
    if stay is None or not guest_app_config.for_tenant(db, tenant_id).enabled:
        return
    names = ", ".join(x["name"] for x in order.items)
    first = order.items[0] if order.items else {}
    when = f" for {order.wanted_on:%A %d %B}" if order.wanted_on else ""
    when += f", {_clock(first['ready_time'])}" if first.get("ready_time") else ""
    url = f"{guest_login.link_for(db, stay)}/order/{order.id}"
    db.commit()
    _say(db, stay, f"extra:{order.id}", f"Paid, thank you. {names} is booked{when}.\nSee who is on it: {url}", None)


def _clock(hhmm: str) -> str:
    h, m = int(hhmm[:2]), hhmm[3:]
    return f"{h % 12 or 12}{'' if m == '00' else ':' + m} {'am' if h < 12 else 'pm'}"


def run_tenant(db: Session, tenant_id: str, now: datetime, tz) -> None:
    """Hourly (ops_auto_messages): the two reminders before a trip."""
    cfg = guest_app_config.for_tenant(db, tenant_id)
    local = now.astimezone(tz)
    if not cfg.enabled or not cfg.remind_missing or not (9, 30) <= (local.hour, local.minute) < (20, 0):
        return
    today = tenant_today(db, tenant_id)
    stays = db.query(Stay).filter(
        Stay.tenant_id == tenant_id,
        Stay.status == "confirmed",
        Stay.check_in.in_([today + timedelta(days=d) for d in REMIND_DAYS]),
    )
    for stay in stays.all():
        try:
            if ops_midstay_check.guest_hold(db, tenant_id, stay.guest):
                continue
            remind(db, stay, f"remind:{(stay.check_in - today).days}")
        except Exception as exc:  # noqa: BLE001 -- one guest's failure never stops the others
            db.rollback()
            log.error("guest_app_reminder_failed", tenant_id=tenant_id, stay_id=stay.id, error=str(exc)[:200])
