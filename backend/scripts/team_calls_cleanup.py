"""Clean up older calls with team & office numbers: Calls-app AND office-line (IVR) calls that reached HAIP before the number
was on the team list, and the leads they made.

The team list (services/team_numbers.py) = every active staff member's own phone (HAIP accounts + Ops staff profiles) + the
office line(s) + the numbers an owner/manager added in Settings > Calls app phones. New calls with them are already dropped
(Calls-app upload and IVR ingest); this clears the older ones. Put a number on the list first (Settings, or "Not a lead").

What it does per number (a DRY RUN unless you pass --apply; nothing is written in a dry run), through
services/team_number_cleanup.forget_number, the same step as "Not a lead":
  - deletes every call with it, with recordings, transcripts and scores: Calls-app calls to or from it, and office-line
    calls where it is the CUSTOMER (the caller of an inbound call, the number dialled on an outbound one);
  - a person known only from those calls (no other call, no WhatsApp/Instagram chat, no booking) is erased whole (DPDP);
  - anyone else keeps their record but leaves the leads: enquiries typed vendor, the person "Vendor" (supplier numbers) or
    "Other" (colleagues, office), unless someone already typed them as not a sale.
Office lines never delete office-line calls (old rows that show the office line as the caller are real guest calls).
Numbers print as their last 4 digits only. One audit row per run (team_numbers.calls_deleted, actor script).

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
from app.services import team_number_cleanup, team_numbers  # noqa: E402
from app.services.media_storage import delete_tenant_objects  # noqa: E402


def run(db, tenant: Tenant, apply: bool) -> dict:
    """rows = (last 4 digits, who, Calls-app calls, office-line calls, people erased, people kept off the leads)."""
    rows, files = [], []
    totals = {"calls": 0, "calls_app": 0, "ivr_calls": 0, "people": 0, "kept": 0}
    office = team_numbers.office_lines(db, tenant.id)
    for entry in team_numbers.listing(db, tenant):
        number = entry["number"]
        ivr = number not in office  # an office line never deletes office-line calls (team_number_cleanup)
        if apply:
            out = team_number_cleanup.forget_number(db, tenant.id, number, entry["label"], ivr=ivr)
            files += out["files"]
        else:
            out = team_number_cleanup.preview(db, tenant.id, number, ivr=ivr)
        if not out["calls"]:
            continue
        for key in totals:
            totals[key] += out[key]
        rows.append(
            (
                number[-4:],
                entry["name"] or entry["label"],
                out["calls_app"],
                out["ivr_calls"],
                out["people"],
                out["kept"],
            )
        )
    if apply and totals["calls"]:
        append_audit(
            db,
            tenant_id=tenant.id,
            action="team_numbers.calls_deleted",
            target_type="team_number",
            target_id="cleanup",
            payload={
                "actor": "script",
                "calls": totals["calls"],
                "calls_app": totals["calls_app"],
                "ivr_calls": totals["ivr_calls"],
                "people_erased": totals["people"],
                "people_kept": totals["kept"],
            },
        )
        db.flush()
    return {"rows": rows, "files": files, **totals}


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
        erased = "erased" if args.apply else "would be erased"
        for last4, who, app_calls, ivr_calls, people, kept in out["rows"]:
            print(
                f"  ...{last4} ({who}): {app_calls} Calls-app call(s), {ivr_calls} office-line call(s); "
                f"{people} person(s) {erased}, {kept} kept off the leads"
            )
        print(
            f"Total: {out['calls']} call(s) ({out['calls_app']} Calls app, {out['ivr_calls']} office line); "
            f"{out['people']} person(s) {erased}, {out['kept']} kept off the leads"
        )
        if args.apply:
            db.commit()
            delete_tenant_objects(tenant.id, out["files"])  # after commit: a rolled-back run never loses files
        else:
            db.rollback()
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
