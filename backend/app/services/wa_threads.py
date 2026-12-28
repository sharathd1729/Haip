"""A guest has up to TWO open WhatsApp chats (owner, 28 Dec 2026), never one shared by both numbers:

* the business number's (Cloud API): broadcasts, booking messages, the guest's replies. HAIP and the team answer here;
* the read-only mirror of a staff phone (``Conversation.source == "personal_bridge"``).

The unique index ``ix_conversations_one_open_per_guest_channel`` (migration 245) allows one open chat of each kind. Pick a
guest's WhatsApp chat through ``open_thread``, never by channel alone, or the two numbers mix again.
"""

from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.conversation import ChannelType, Conversation
from app.models.inquiry import Inquiry

PERSONAL = "personal_bridge"


def is_personal():
    """SQL: this conversation is a staff phone's mirror. NULL-safe (every business chat has source NULL)."""
    return func.coalesce(Conversation.source, "") == PERSONAL


def open_thread(db: Session, tenant_id: str, guest_id: str, *, personal: bool = False) -> Optional[Conversation]:
    """The guest's open WhatsApp chat on the business number, or (``personal=True``) on a staff phone."""
    return (
        db.query(Conversation)
        .filter(
            Conversation.tenant_id == tenant_id,
            Conversation.guest_id == guest_id,
            Conversation.channel == ChannelType.WHATSAPP,
            Conversation.is_open.is_(True),
            is_personal() if personal else ~is_personal(),
        )
        .order_by(Conversation.last_message_at.desc())
        .first()
    )


def link_lead(db: Session, conv: Conversation) -> Optional[Conversation]:
    """A chat with no lead yet, whose guest has the other kind of chat open, belongs to the lead they already have (booked
    ones too), so it never makes a second one. Returns that other chat."""
    other = open_thread(db, conv.tenant_id, conv.guest_id, personal=not conv.is_personal_bridge)
    if other is None:
        return None
    if not conv.inquiry_id:
        newest = (
            db.query(Inquiry.id)
            .filter(Inquiry.tenant_id == conv.tenant_id, Inquiry.guest_id == conv.guest_id, Inquiry.folded_into_id.is_(None))
            .order_by(Inquiry.created_at.desc())
            .limit(1)
            .scalar()
        )
        conv.inquiry_id = other.inquiry_id or newest
        conv.assigned_to = conv.assigned_to or other.assigned_to
    return other


def carry_over(db: Session, conv: Conversation) -> None:
    """Call on a NEW WhatsApp chat before it is added: same lead and owner as the guest's other chat, and an AI that is
    off for the guest stays off."""
    other = link_lead(db, conv)
    if other is not None and (other.ai_mode or "").lower() == "off":
        conv.ai_mode = "off"


def only_on_staff_phone(db: Session, tenant_id: str, guest_id: str) -> bool:
    """The guest talks to us on a staff phone and has no open business chat they ever wrote in: HAIP starts nothing with
    them from that number by itself. A broadcast we sent them does not count as them using it."""
    from app.services.booking_agenda_service import whatsapp_state

    if open_thread(db, tenant_id, guest_id, personal=True) is None:
        return False
    business = whatsapp_state(db, tenant_id, guest_id)
    return business["conversation_id"] is None or business["last_inbound_at"] is None
