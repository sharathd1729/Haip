"""One-off cleanup of the leads a workspace already has, so suppliers, private and missed calls leave the pipeline.

    python3 scripts/clean_open_leads.py --tenant-slug X           # dry run: what would change (nothing is written)
    python3 scripts/clean_open_leads.py --tenant-slug X --read    # let the AI read the open chats it has not judged yet
    python3 scripts/clean_open_leads.py --tenant-slug X --apply   # do it (the lead check must be switched on first)

It does three things, all reversible, and deletes nothing:
  1. the phone's automatic greetings stop counting as a reply (same rule as new messages);
  2. people the AI read as supplier / collaboration / private get that contact type (undo on the lead page);
  3. the lead check runs over everybody (lead_check.recheck): missed calls and "cannot tell it is a guest" leave the
     leads until they talk. Switching the check off puts them back.
"""

import argparse
import os
import sys
from datetime import UTC, datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.database import SessionLocal  # noqa: E402
from app.models.conversation import ChannelType, Conversation, Message, MessageDirection  # noqa: E402
from app.models.guest import Guest  # noqa: E402
from app.models.inquiry import Inquiry  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import contact_kind, lead_check  # noqa: E402
from app.services.lead_task_closer import stage_sets  # noqa: E402
from app.services.whatsapp_personal_service import is_auto_reply  # noqa: E402

USD_PER_READ = 0.007  # what a lead summary has cost on average


def open_leads(db, tenant_id: str) -> list[Inquiry]:
    """One enquiry per person who counts as a lead and is still open (the newest)."""
    won, closed = stage_sets(db, tenant_id)
    newest: dict[str, Inquiry] = {}
    for i in (
        db.query(Inquiry)
        .join(Guest, Guest.id == Inquiry.guest_id)
        .filter(
            Inquiry.tenant_id == tenant_id,
            Guest.lead_identified_at.isnot(None),
            Guest.is_deleted.is_(False),
            Inquiry.folded_into_id.is_(None),
        )
        .order_by(Inquiry.created_at.asc())
    ):
        if i.stage_id not in won | closed:
            newest[i.guest_id] = i
    return list(newest.values())


def verdict_of(inquiry: Inquiry) -> dict | None:
    v = (inquiry.ai_analysis or {}).get("contact_kind") if isinstance(inquiry.ai_analysis, dict) else None
    return v if isinstance(v, dict) and v.get("kind") else None


def unread(db, tenant_id: str) -> list[Inquiry]:
    """Open leads who wrote to us and whom the AI has not judged."""
    wrote = {
        g
        for (g,) in db.query(Conversation.guest_id)
        .join(Message, Message.conversation_id == Conversation.id)
        .filter(
            Conversation.tenant_id == tenant_id,
            Message.tenant_id == tenant_id,
            Conversation.channel.in_([ChannelType.WHATSAPP, ChannelType.INSTAGRAM]),
            Message.direction == MessageDirection.INBOUND,
        )
        .distinct()
    }
    return [i for i in open_leads(db, tenant_id) if i.guest_id in wrote and verdict_of(i) is None]


def old_greetings(db, tenant_id: str) -> list[Message]:
    """Automatic greetings stored before HAIP told them apart."""
    out, asked = [], {}
    for m in (
        db.query(Message)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .filter(
            Conversation.tenant_id == tenant_id,
            Message.tenant_id == tenant_id,
            Conversation.source == "personal_bridge",
        )
        .order_by(Message.created_at.asc())
        .yield_per(500)
    ):
        if m.direction == MessageDirection.INBOUND:
            asked[m.conversation_id] = m.created_at
        elif m.sender_kind == "bridge_live" and is_auto_reply(m.body, m.created_at, asked.get(m.conversation_id)):
            out.append(m)
    return out


def clean(db, tenant_id: str) -> dict:
    """Make the changes in this session (the caller commits or rolls back)."""
    greetings = old_greetings(db, tenant_id)
    for m in greetings:
        m.sender_kind = "automation_away"
    marked: dict[str, int] = {}
    for i in open_leads(db, tenant_id):
        v = verdict_of(i)
        if (
            v
            and contact_kind.record(db, tenant_id, guest_id=i.guest_id, inquiry_id=i.id, verdict=v, source="summary")
            == "applied"
        ):
            marked[v["kind"]] = marked.get(v["kind"], 0) + 1
        db.flush()
    checked = lead_check.recheck(db, tenant_id, datetime(2000, 1, 1, tzinfo=UTC), apply=True)
    return {"greetings": len(greetings), "marked_not_a_guest": marked, **checked}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tenant-slug", required=True)
    group = ap.add_mutually_exclusive_group()
    group.add_argument("--read", action="store_true")
    group.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            print(f"no tenant {args.tenant_slug}")
            return 1
        on = lead_check.is_on(db, tenant.id)
        if args.read:
            from app.workers.tasks.generate_ai_summary import generate_ai_summary

            todo = unread(db, tenant.id)
            for n, i in enumerate(todo):
                generate_ai_summary.apply_async(args=[i.id, tenant.id], kwargs={"force": True}, countdown=n * 4)
            print(
                f"queued {len(todo)} chats to be read, about ${len(todo) * USD_PER_READ:.2f}, "
                f"done in about {len(todo) * 4 // 60 + 1} minutes"
            )
            return 0
        if args.apply and not on:
            print("Switch the lead check on first: Settings > Lead rules > Check every new number.")
            return 1
        if not on:  # the dry run needs the check's own rules; nothing is kept
            tenant.brand_config = {**(tenant.brand_config or {}), "ai_guest_check": {"enabled": True}}
            db.flush()
        print(f"open leads now: {len(open_leads(db, tenant.id))}; chats not read yet: {len(unread(db, tenant.id))}")
        out = clean(db, tenant.id)
        print(("done: " if args.apply else "would change: ") + str(out))
        if args.apply:
            db.commit()
            print(f"open leads after: {len(open_leads(db, tenant.id))}")
        else:
            db.flush()
            print(f"open leads after: {len(open_leads(db, tenant.id))}")
            db.rollback()
            print("dry run, nothing was changed (run with --apply)")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
