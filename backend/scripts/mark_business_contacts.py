"""One-off: mark enquiries from other businesses as lead type "vendor", so they leave the guest lead counts and My day.

A guest-type enquiry becomes vendor when its person NEVER wrote like a guest: at least one inbound message is another business's
auto-reply / advert or a WhatsApp template ("[template]"), and every other inbound message is only an "ok", a reel or empty
(contact_noise). Anyone who asked anything real stays a guest. Same rule new chats get at auto-create (lead_auto_create).

A DRY RUN unless you pass --apply. Each change is audited (lead.type_changed, actor system).

Usage (inside the API container, against production):
    docker compose -f docker-compose.prod.yml exec api python3 scripts/mark_business_contacts.py --tenant-slug rathaa
    docker compose -f docker-compose.prod.yml exec api python3 scripts/mark_business_contacts.py --tenant-slug rathaa --apply
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.audit import append_audit  # noqa: E402
from app.core.database import SessionLocal  # noqa: E402
from app.models.conversation import Conversation, Message, MessageDirection  # noqa: E402
from app.models.inquiry import Inquiry  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import contact_noise  # noqa: E402


def wrote_like_a_business(bodies: list) -> bool:
    reasons = [contact_noise.reason(b) for b in bodies if (b or "").strip()]
    return "business" in reasons and all(r in ("business", "ack", "shared_media") for r in reasons)


def candidates(db, tenant_id: str) -> list:
    rows = (
        db.query(Inquiry)
        .filter(
            Inquiry.tenant_id == tenant_id,
            Inquiry.guest_id.isnot(None),
            (Inquiry.lead_type.is_(None)) | (Inquiry.lead_type == "guest"),
        )
        .all()
    )
    out = []
    for inq in rows:
        bodies = [
            b
            for (b,) in db.query(Message.body)
            .join(Conversation, Conversation.id == Message.conversation_id)
            .filter(
                Conversation.tenant_id == tenant_id,
                Conversation.guest_id == inq.guest_id,
                Message.direction == MessageDirection.INBOUND,
            )
            .limit(200)
        ]
        if wrote_like_a_business(bodies):
            out.append(inq)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            print(f"no tenant {args.tenant_slug}")
            return 1
        found = candidates(db, tenant.id)
        for inq in found:
            print(f"{'MARK' if args.apply else 'would mark'} vendor: enquiry {inq.id} (guest {inq.guest_id})")
            if args.apply:
                inq.lead_type = "vendor"
                append_audit(
                    db,
                    tenant_id=tenant.id,
                    action="lead.type_changed",
                    actor_user_id=None,
                    target_type="inquiry",
                    target_id=inq.id,
                    payload={
                        "from": "guest",
                        "to": "vendor",
                        "actor": "system",
                        "why": "only business messages (scripts/mark_business_contacts.py)",
                    },
                )
        if args.apply:
            db.commit()
        print(f"{len(found)} enquiry(ies) {'marked' if args.apply else 'to mark (dry run; add --apply)'}")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
