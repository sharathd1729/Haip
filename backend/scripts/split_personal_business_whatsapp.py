"""One-off: move WhatsApp messages that sit in the wrong chat, now that the business number and staff phones each have
their own chat per guest (migration 245, services/wa_threads.py).

  * a message from the business number (a broadcast, a booking message) inside a staff phone's mirror -> the guest's
    business chat;
  * a staff phone's message (or an imported chat export) inside a business chat -> the guest's personal chat.

The other chat is opened when the guest has none, with the same lead, owner and AI-off. Nothing is deleted or sent, notes
stay where they are, a chat left empty is closed. Safe to run again: the second run finds nothing.

Usage (inside the API container; a DRY RUN unless --apply is given):
    docker compose -f docker-compose.prod.yml exec -T api \\
        python3 scripts/split_personal_business_whatsapp.py --tenant-slug SLUG
"""

import argparse
import os
import sys
import uuid
from datetime import timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import func, or_  # noqa: E402

from app.core.audit import append_audit  # noqa: E402
from app.core.database import SessionLocal, set_tenant_context  # noqa: E402
from app.models.conversation import ChannelType, Conversation, Message  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import wa_threads  # noqa: E402
from app.services.webhook_events import SUPPRESS_KEY  # noqa: E402

_PHONE_SOURCES = ("personal_bridge", "chat_export")  # Message.channel_metadata.source of what happened on a staff phone


def _iso(when) -> str:
    return (when if when.tzinfo else when.replace(tzinfo=timezone.utc)).astimezone(timezone.utc).isoformat()


def _touch(db, conv: Conversation) -> None:
    last = db.query(func.max(Message.created_at)).filter(Message.conversation_id == conv.id).scalar()
    if last is None:
        conv.is_open = False
    else:
        conv.last_message_at = _iso(last)


def run(db, tenant_id: str) -> dict:
    """Moves the messages inside the caller's transaction (commit or roll back there). Returns counts only."""
    out = {"to_business_messages": 0, "to_business_chats": 0, "to_personal_messages": 0, "to_personal_chats": 0, "chats_opened": 0, "chats_closed_empty": 0}
    from_phone = func.coalesce(Message.channel_metadata["source"].as_string(), "").in_(_PHONE_SOURCES)
    for personal in (True, False):  # the kind of chat being cleaned
        way = "to_business" if personal else "to_personal"
        rows = (
            db.query(Message.conversation_id, Message.id, Message.created_at, Message.channel_metadata)
            .join(Conversation, Conversation.id == Message.conversation_id)
            .filter(
                Message.tenant_id == tenant_id,
                Conversation.tenant_id == tenant_id,
                Conversation.channel == ChannelType.WHATSAPP,
                wa_threads.is_personal() if personal else Conversation.source.is_(None),
                or_(Message.is_internal.is_(None), Message.is_internal.is_(False)),
                ~from_phone if personal else from_phone,
            )
            .order_by(Message.created_at)
            .all()
        )
        wrong: dict[str, list] = {}
        for row in rows:
            wrong.setdefault(row.conversation_id, []).append(row)
        for conv_id, msgs in wrong.items():
            conv = db.query(Conversation).filter_by(id=conv_id, tenant_id=tenant_id).one()
            target = wa_threads.open_thread(db, tenant_id, conv.guest_id, personal=not personal)
            if target is None and not personal:  # a phone's chat is found by its WhatsApp id: never a second one for it
                target = (
                    db.query(Conversation)
                    .filter(Conversation.tenant_id == tenant_id, Conversation.guest_id == conv.guest_id, wa_threads.is_personal())
                    .order_by(Conversation.last_message_at.desc())
                    .first()
                )
                if target is not None and conv.is_open:
                    target.is_open = True
            if target is not None:
                target.inquiry_id = target.inquiry_id or conv.inquiry_id
                target.assigned_to = target.assigned_to or conv.assigned_to
            else:
                target = Conversation(
                    id=str(uuid.uuid4()),
                    tenant_id=tenant_id,
                    guest_id=conv.guest_id,
                    channel=ChannelType.WHATSAPP,
                    source=None if personal else wa_threads.PERSONAL,
                    channel_conversation_id=None if personal else next((m.channel_metadata.get("chat_jid") for m in msgs if m.channel_metadata.get("chat_jid")), None),
                    is_open=conv.is_open,
                    inquiry_id=conv.inquiry_id,
                    assigned_to=conv.assigned_to,
                    ai_mode="off" if (conv.ai_mode or "").lower() == "off" else None,
                    first_response_at=_iso(msgs[0].created_at) if personal else conv.first_response_at,
                    created_at=msgs[0].created_at,
                )
                db.add(target)
                db.flush()
                out["chats_opened"] += 1
            db.query(Message).filter(Message.tenant_id == tenant_id, Message.id.in_([m.id for m in msgs])).update(
                {Message.conversation_id: target.id}, synchronize_session=False
            )
            was_open = conv.is_open
            _touch(db, target)
            _touch(db, conv)
            out["chats_closed_empty"] += int(bool(was_open) and not conv.is_open)
            out[f"{way}_messages"] += len(msgs)
            out[f"{way}_chats"] += 1
            db.flush()
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    args = ap.parse_args()
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            raise SystemExit(f"No tenant with slug {args.tenant_slug!r}")
        tid = tenant.id
        set_tenant_context(db, tid)
        db.info[SUPPRESS_KEY] = True  # tidying old chats is not news for customers' webhooks
        out = run(db, tid)
        for key, n in out.items():
            print(f"  {key.replace('_', ' '):24} {n}")
        if args.apply:
            append_audit(db, tenant_id=tid, action="conversations.whatsapp_split", target_type="tenant", target_id=tid,
                         payload={"actor": "script:split_personal_business_whatsapp", **out})
            db.commit()
        else:
            db.rollback()
        print("APPLIED" if args.apply else "DRY RUN (nothing written; add --apply)")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
