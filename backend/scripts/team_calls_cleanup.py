"""One-off: delete Calls-app calls with team & office numbers that reached HAIP before the team list existed.

The team list (services/team_numbers.py) = every active staff member's own phone + the numbers an owner/manager added in
Settings > Calls app phones. New calls with them are already dropped at upload; this clears the older ones.

What it does (a DRY RUN unless you pass --apply; nothing is written in a dry run):
  For each team number, the Calls-app calls to or from it are deleted with their recordings, transcripts and scores. A
  person known only from those calls (no other call, no WhatsApp/Instagram chat, no booking) is erased whole through the
  DPDP erasure. Office IVR calls are not touched. Numbers print as their last 4 digits only.

Usage (inside the API container, against production):
    docker compose -f docker-compose.prod.yml exec api python3 scripts/team_calls_cleanup.py --tenant-slug rathaa
    docker compose -f docker-compose.prod.yml exec api python3 scripts/team_calls_cleanup.py --tenant-slug rathaa --apply
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.audit import append_audit  # noqa: E402
from app.core.database import SessionLocal, set_tenant_context  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import mobile_call_forget, team_numbers  # noqa: E402
from app.services.media_storage import delete_tenant_objects  # noqa: E402


def run(db, tenant: Tenant, apply: bool) -> dict:
    rows, files, total_calls, total_people = [], [], 0, 0
    for entry in team_numbers.listing(db, tenant):
        ivr_ids = mobile_call_forget.calls_with_number(db, tenant.id, entry["number"])
        if not ivr_ids:
            continue
        who = entry["name"] or entry["label"]
        if apply:
            out = mobile_call_forget.delete_calls(db, tenant.id, ivr_ids)
            files += out["files"]
            total_calls, total_people = total_calls + out["calls"], total_people + out["people"]
            rows.append((entry["number"][-4:], who, out["calls"], out["people"]))
        else:
            total_calls += len(ivr_ids)
            rows.append((entry["number"][-4:], who, len(ivr_ids), None))
    if apply and total_calls:
        append_audit(db, tenant_id=tenant.id, action="team_numbers.calls_deleted", target_type="team_number",
                     target_id="cleanup", payload={"actor": "script", "calls": total_calls, "people_erased": total_people})
    return {"rows": rows, "files": files, "calls": total_calls, "people": total_people}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument("--apply", action="store_true", help="delete (default: dry run, nothing written)")
    args = ap.parse_args()
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            print(f"No workspace with slug {args.tenant_slug!r}")
            return 1
        set_tenant_context(db, tenant.id)
        out = run(db, tenant, args.apply)
        print("APPLIED" if args.apply else "DRY RUN (nothing written; add --apply)")
        for last4, who, calls, people in out["rows"]:
            erased = f", {people} person(s) erased" if people is not None else ""
            print(f"  ...{last4} ({who}): {calls} call(s){erased}")
        print(f"Total: {out['calls']} call(s)" + (f", {out['people']} person(s) erased" if args.apply else ""))
        if args.apply:
            db.commit()
            delete_tenant_objects(tenant.id, out["files"])   # after commit: a rolled-back run never loses files
        else:
            db.rollback()
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
