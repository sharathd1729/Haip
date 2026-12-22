"""Catch up: enquiries already posted in a marked group, or forwarded by a teammate, that never became leads.

    python3 scripts/leads_from_team_posts.py --tenant-slug X [--days 30]           # dry run, writes nothing
    python3 scripts/leads_from_team_posts.py --tenant-slug X [--days 30] --apply

Mark the group first: open it in the Inbox > This chat > "Make leads from enquiries posted here".
"""

import argparse
import os
import sys
from datetime import UTC, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.database import SessionLocal, set_tenant_context  # noqa: E402
from app.models.conversation import Conversation, Message  # noqa: E402
from app.models.guest import Guest  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import identity_service, team_enquiry, team_numbers  # noqa: E402


def run(db, tenant_id: str, days: int, *, apply: bool) -> dict:
    chats = db.query(Conversation).filter_by(tenant_id=tenant_id, source="personal_bridge").all()
    groups, forwards = [], []
    for c in chats:
        if (c.channel_conversation_id or "").endswith("@g.us"):
            if team_enquiry.marked(c.labels):
                groups.append(c.id)
        else:
            guest = db.query(Guest.phone).filter_by(id=c.guest_id, tenant_id=tenant_id).first()
            if guest and team_numbers.match(db, tenant_id, guest.phone):
                forwards.append(c.id)
    rows = (
        db.query(Message)
        .filter(Message.tenant_id == tenant_id, Message.created_at >= datetime.now(UTC) - timedelta(days=days))
        .filter(Message.conversation_id.in_(groups + forwards))
        .order_by(Message.created_at.asc())
        .all()
    )
    counts = {"marked_groups": len(groups), "teammate_chats": len(forwards), "enquiry_posts": 0, "new_leads": 0}
    seen: set[str] = set()
    for m in rows:
        if m.conversation_id in forwards and str(getattr(m.direction, "value", m.direction)).lower() != "inbound":
            continue
        facts = team_enquiry.read(db, tenant_id, m.body, m.created_at)
        if not facts:
            continue
        counts["enquiry_posts"] += 1
        if facts["phone"] in seen:
            continue
        seen.add(facts["phone"])
        guest_id = identity_service.find_person_by_phone(db, tenant_id, facts["phone"])
        if guest_id and team_enquiry.known(db, tenant_id, guest_id, m.created_at):
            continue
        counts["new_leads"] += 1
        if apply:
            team_enquiry.apply(db, tenant_id, m.body, m.created_at)
            db.commit()
            set_tenant_context(db, tenant_id)
    return counts


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument("--days", type=int, default=30)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            print(f"no tenant {args.tenant_slug}")
            return 1
        set_tenant_context(db, tenant.id)
        out = run(db, tenant.id, args.days, apply=args.apply)
        print(("done: " if args.apply else "would add: ") + str(out))
        if not args.apply:
            db.rollback()
            print("dry run, nothing was changed (run with --apply)")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
