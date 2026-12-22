"""One-off: recent calls whose two sides were labelled the wrong way round (services/call_analysis, speakers_swapped).

    python3 scripts/fix_call_speakers.py --tenant-slug X [--days 7]           # dry run: asks the AI, writes nothing
    python3 scripts/fix_call_speakers.py --tenant-slug X [--days 7] --apply

For each call with a transcript one small AI question: who is the team, who is the customer. Where the labels are wrong it
turns them over, rewrites the short call summary, and renames a guest who was given the team member's name from that call.
It does not run the call read again, so no score, task, alert or message is touched.
"""

import argparse
import asyncio
import json
import os
import sys
from datetime import UTC, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.adapters.llm import get_llm  # noqa: E402
from app.adapters.llm.scope import llm_scope  # noqa: E402
from app.core.audit import append_audit  # noqa: E402
from app.core.database import SessionLocal, set_tenant_context  # noqa: E402
from app.models.call import Call  # noqa: E402
from app.models.guest import Guest  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.models.transcript import Transcript  # noqa: E402
from app.services import call_analysis, contact_kind  # noqa: E402

PROMPT = (
    "One phone call between a travel or stay business and someone else. The AGENT / GUEST labels only come from who spoke "
    "first and are often the wrong way round. Decide from what is said who answers for the business, then call who_is_who: "
    "speakers_swapped = true when the lines labelled AGENT are really the other person's and the GUEST lines are the team's; "
    "customer_name = the other person's own first name only if they say it themselves (never the team member's); "
    "summary = at most three plain sentences on what they wanted and what was agreed."
)
TOOL = {
    "name": "who_is_who",
    "description": "Say which side of the call is the business",
    "input_schema": {
        "type": "object",
        "properties": {
            "speakers_swapped": {"type": "boolean"},
            "customer_name": {"type": "string"},
            "summary": {"type": "string"},
        },
        "required": ["speakers_swapped", "summary"],
    },
}


def ask(tenant_id: str, call_id: str, turns: list) -> dict:
    with llm_scope(tenant_id=tenant_id, module="calls", ref_type="call", ref_id=call_id):
        out = asyncio.run(
            get_llm(contact_kind.TASK).complete(
                system_prompt=PROMPT,
                user_message=call_analysis.transcript_text(turns)[:30_000],
                tools=[TOOL],
                max_tokens=600,
            )
        )
    return dict(out.get("tool_use") or {})


def fix(db, tenant_id: str, days: int, *, apply: bool) -> dict:
    counts = {"calls": 0, "swapped": 0, "renamed": 0, "failed": 0}
    since = datetime.now(UTC) - timedelta(days=days)
    rows = (
        db.query(Call, Transcript)
        .join(Transcript, Transcript.call_id == Call.id)
        .filter(Call.tenant_id == tenant_id, Transcript.tenant_id == tenant_id, Call.created_at >= since)
        .order_by(Call.created_at.asc())
        .all()
    )
    for call, row in rows:
        insights = call.ai_insights if isinstance(call.ai_insights, dict) else {}
        turns = json.loads(row.turns or "[]")
        if insights.get("speakers_swapped") or not call_analysis.has_speech(turns):
            continue
        counts["calls"] += 1
        try:
            said = ask(tenant_id, call.id, turns)
        except Exception as exc:  # noqa: BLE001
            print(f"  call {call.id}: not read ({type(exc).__name__})", flush=True)
            counts["failed"] += 1
            continue
        if said.get("speakers_swapped") is not True:
            continue
        counts["swapped"] += 1
        heard = (insights.get("heard_name") or "").strip()
        name = (said.get("customer_name") or "").strip()[:120]
        guest = db.query(Guest).filter_by(id=call.guest_id, tenant_id=tenant_id).first() if call.guest_id else None
        # Only a name HAIP itself took from this call (the team member's); never one from WhatsApp or typed by a person.
        wrong = bool(guest and heard and name and (guest.name or "").strip().lower() == heard.lower() != name.lower())
        counts["renamed"] += wrong
        print(f"  call {call.id}: labels wrong{', name too' if wrong else ''}", flush=True)
        if not apply:
            continue
        call_analysis._swap_speakers(db, tenant_id, call.id)
        call.ai_insights = {**insights, "speakers_swapped": True, **({"heard_name": name or None} if heard else {})}
        if said.get("summary"):
            call.ai_summary = str(said["summary"]).strip()[:2000]
        if wrong:
            guest.name = name
            append_audit(
                db, tenant_id=tenant_id, action="guest.renamed", target_type="guest", target_id=guest.id,
                payload={"actor": "system", "why": "call speakers were the wrong way round"},
            )
        db.commit()  # one call at a time: stopping half way keeps what was fixed
        set_tenant_context(db, tenant_id)
    return counts


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            print(f"no tenant {args.tenant_slug}")
            return 1
        set_tenant_context(db, tenant.id)
        out = fix(db, tenant.id, args.days, apply=args.apply)
        print(("done: " if args.apply else "would change: ") + str(out))
        if not args.apply:
            db.rollback()
            print("dry run, nothing was changed (run with --apply)")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
