"""Pull replies already typed in the Instagram app into HAIP's Inbox (one-off, after the message_echoes fix of 13 Dec 2026).

Meta sent HAIP no echo for an Instagram app reply until `message_echoes` was subscribed, and it does not re-send old ones,
so those chats still look unanswered ("Needs you"). This reads each open Instagram chat whose guest wrote in the last
--days back from Meta and files the business's replies HAIP lacks, exactly like a live echo: in the guest's existing
thread, as a person's reply ("Instagram app"); older AI drafts there expire; nothing answers it. Rules and guards:
app/services/instagram_app_replies.py.

A DRY RUN unless you pass --apply (it still READS from Meta: one call per chat, paced). Prints counts and HAIP
conversation ids only, never message text, names or Instagram ids. Safe to run again: filed replies are skipped by id.
Check `matched_by_id` in the dry run: it counts HAIP's own sends recognised by their Meta id; if it is 0 while
`matched_by_text` is high, Meta's thread ids differ from the send ids and only the text guard is keeping bot replies out.
A rate-limit answer from Meta stops the run ("stopped_rate_limited"); run it again later.

Usage (inside the API container, after the fix is deployed):
    python3 scripts/backfill_instagram_app_replies.py --tenant-slug rathaa [--days 3] [--limit 300]
    ... same command with --apply to write.
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.database import SessionLocal, set_tenant_context  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import instagram_app_replies  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument(
        "--days", type=int, default=3, help="chats whose guest wrote in the last N days (default 3, max 14)"
    )
    ap.add_argument("--limit", type=int, default=300, help="at most this many chats (default 300)")
    ap.add_argument("--apply", action="store_true", help="file the replies (default: dry run, nothing written)")
    args = ap.parse_args()
    if not 1 <= args.days <= 14 or not 1 <= args.limit <= 2000:
        print("--days must be 1-14 and --limit 1-2000")
        return 2
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            print(f"No tenant with slug {args.tenant_slug!r}")
            return 1
        set_tenant_context(db, tenant.id)
        out = instagram_app_replies.run(db, tenant.id, days=args.days, limit=args.limit, apply=args.apply)
        if out["status"] == "not_connected":
            print("Instagram is not connected for this workspace: nothing to read.")
            return 1
        head = "APPLIED" if args.apply else "DRY RUN (nothing written; add --apply)"
        print(f"{head}: status {out['status']}")
        print(f"  chats read from Meta:             {out['chats_checked']} (failed to read: {out['fetch_failed']})")
        print(f"  chats with app replies to file:   {out['chats_with_missing']}")
        print(f"  app replies to file:              {out['missing']}")
        print(f"  already in HAIP by Meta id:       {out['matched_by_id']}")
        print(f"  already in HAIP by same words:    {out['matched_by_text']}")
        print(f"  left alone (no text):             {out['no_text']}")
        if args.apply:
            print(f"  filed: {out['filed']}  failed: {out['file_failed']}")
        if out["conversation_ids"]:
            print("  conversations (HAIP ids, first 50):")
            for cid in out["conversation_ids"]:
                print(f"    {cid}")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
