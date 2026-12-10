"""One-off: take back the chats the lead rotation handed out before the person shared a phone number.

Until Dec 2026 round robin gave every new chat an owner, so a plain Instagram DM showed "Owner: Rajat" though nobody had seen it.
Now only a person with a usable phone number (guests.lead_identified_at) is a lead and gets an owner. This script clears the
owner of OPEN enquiries that:
  - were assigned by a rule (round robin / balanced / returning guest / reassigned), never by a person;
  - belong to someone with no phone number on file (not a lead);
  - nobody on the team has contacted since (lead_assignment_service.contacted_since: a person's message, quote or call).
The guest's open conversations held by that owner are cleared too, so Inbox "Mine" matches. They stay in the Inbox for anyone to
pick up, and the rotation assigns them the moment the person shares a number. One audit row per tenant lists every change.

A DRY RUN unless you pass --apply. Usage (inside the API container):
    docker compose -f docker-compose.prod.yml exec api python3 scripts/unassign_no_phone_leads.py --tenant-slug jade-hospitainment
    docker compose -f docker-compose.prod.yml exec api python3 scripts/unassign_no_phone_leads.py --tenant-slug jade-hospitainment --apply
"""
import argparse
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import and_  # noqa: E402

from app.core.audit import append_audit  # noqa: E402
from app.core.database import SessionLocal  # noqa: E402
from app.models.conversation import Conversation  # noqa: E402
from app.models.guest import Guest  # noqa: E402
from app.models.inquiry import Inquiry  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.models.user import User  # noqa: E402
from app.services import lead_assignment_service as svc  # noqa: E402


def candidates(db, tenant_id: str) -> list[Inquiry]:
    rows = (
        svc._open_leads_query(db, tenant_id)
        .join(Guest, and_(Guest.id == Inquiry.guest_id, Guest.tenant_id == Inquiry.tenant_id))
        .filter(Inquiry.assigned_to.isnot(None), Inquiry.assignment_method.in_(svc.AUTO_METHODS),
                Guest.lead_identified_at.is_(None))
        .all()
    )
    contacted = svc.contacted_since(db, tenant_id, rows)
    return [i for i in rows if i.id not in contacted]


def unassign(db, tenant_id: str, rows: list[Inquiry]) -> None:
    for inq in rows:
        db.query(Conversation).filter(
            Conversation.tenant_id == tenant_id, Conversation.guest_id == inq.guest_id,
            Conversation.is_open.is_(True), Conversation.assigned_to == inq.assigned_to,
        ).update({Conversation.assigned_to: None}, synchronize_session=False)
        inq.assigned_to, inq.assigned_at, inq.assignment_method = None, None, None
    append_audit(db, tenant_id=tenant_id, action="lead.unassigned_no_phone", target_type="tenant", target_id=tenant_id,
                 payload={"actor": "system", "count": len(rows), "inquiry_ids": [i.id for i in rows]})


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    args = ap.parse_args()
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            print(f"No tenant with slug {args.tenant_slug!r}")
            return 1
        rows = candidates(db, tenant.id)
        names = dict(db.query(User.id, User.name).filter(User.tenant_id == tenant.id).all())
        per_owner = Counter(names.get(i.assigned_to, i.assigned_to) for i in rows)
        print(f"{len(rows)} open chats with no phone number, assigned by the rotation and not contacted:")
        for owner, n in per_owner.most_common():
            print(f"  {owner}: {n}")
        if not args.apply:
            print("Dry run: nothing changed. Re-run with --apply to clear these owners.")
            return 0
        unassign(db, tenant.id, rows)
        db.commit()
        print(f"Cleared the owner of {len(rows)} chats.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
