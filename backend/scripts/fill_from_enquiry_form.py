"""One-off: fill open leads from the website enquiry messages they already sent (app/services/enquiry_form.py).

    python3 scripts/fill_from_enquiry_form.py --tenant-slug X           # dry run: what would change (nothing is written)
    python3 scripts/fill_from_enquiry_form.py --tenant-slug X --apply

Only empty fields are filled, the newest message first. No AI, no cost.
"""

import argparse
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.database import SessionLocal, set_tenant_context  # noqa: E402
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import enquiry_form  # noqa: E402
from scripts.clean_open_leads import open_leads  # noqa: E402


def fill(db, tenant_id: str) -> tuple[int, Counter]:
    """(leads changed, {field: how many}). The caller commits or rolls back."""
    leads, fields = 0, Counter()
    for inquiry in open_leads(db, tenant_id):
        messages = (
            db.query(Message.body, Message.created_at)
            .join(Conversation, Conversation.id == Message.conversation_id)
            .filter(
                Conversation.tenant_id == tenant_id,
                Message.tenant_id == tenant_id,
                Conversation.guest_id == inquiry.guest_id,
                Conversation.channel == ChannelType.WHATSAPP,
                Message.direction == MessageDirection.INBOUND,
                Message.body.like("%:%"),
            )
            .order_by(Message.created_at.desc())
            .all()
        )
        written: set[str] = set()
        for body, sent in messages:
            written.update(enquiry_form.apply(db, inquiry, body, sent, only_empty=True))
        if written:
            leads += 1
            fields.update(written)
    return leads, fields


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
        set_tenant_context(db, tenant.id)
        leads, fields = fill(db, tenant.id)
        print(("done: " if args.apply else "would change: ") + f"{leads} leads {dict(fields)}")
        if args.apply:
            db.commit()
        else:
            db.rollback()
            print("dry run, nothing was changed (run with --apply)")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
