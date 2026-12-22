"""AI guest check: who is this person to the business? (owner, 13 Dec 2026, Rathaa: "personal calls, colleagues' office calls,
vendors, other businesses and collaboration requests are all becoming leads; they must be avoided and ignored").

No extra AI call. The two reads HAIP already pays for answer one more question each:
  - the ONE read of a recorded phone call (call_analysis, call-analysis-v8: ``contact_kind``), and
  - the lead summary over the chats (generate_ai_summary, leads360-summary-v12: ``analysis.contact_kind``).

  kind           meaning                                                         contact type set (contact_types)
  guest          asks about a stay / trip for themselves or their group          nothing
  travel_agent   books for clients (still sales)                                 nothing
  vendor         a supplier, or another business contacting us for its own      vendor
                 business (selling, deliveries, repairs, marketing, a property)
  collaboration  an influencer / creator / partnership / barter request          partner_collab
  colleague      a staff member or co-worker talking about work                  other
  personal       family, friends, a personal matter                              other
  wrong_number   a wrong number                                                  other
  unclear        not enough to tell ("hi", a missed call): the default           nothing

A non-guest answer counts only with a quote of the person's own words that is really in what the model read (``clean``);
without it the answer is ``unclear``.

What happens (``record``): the answer is kept on the enquiry (``custom_fields["ai_contact_kind"]``). With the workspace's
switch ON (``brand_config.ai_guest_check.enabled``, default off, changed only through PUT /ai-guest-check/settings) HAIP sets
the PERSON's contact type, so they leave every lead list, count, My day and alert (contact_types.real_lead_sql /
NOT_SALES), audited ``guest.contact_type_changed`` with ``by: "ai"``. Never when a person already chose a type (the column is
set) or waved this type away, never for someone with a booking or a won enquiry, and the AI never puts anyone back: a person
does, with the contact type control on the lead page. With the switch OFF the answer shows as a suggestion to confirm
(contact_types.suggestion). The caller commits.
"""

from __future__ import annotations

import asyncio
import re
from datetime import UTC, datetime, timedelta

import structlog
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.services import contact_types

KEY = "ai_guest_check"  # brand_config key
FIELD = "ai_contact_kind"  # inquiries.custom_fields key

GUEST, TRAVEL_AGENT, UNCLEAR = "guest", "travel_agent", "unclear"

log = structlog.get_logger()

KINDS = (GUEST, TRAVEL_AGENT, "vendor", "collaboration", "colleague", "personal", "wrong_number", UNCLEAR)
TO_TYPE = {
    "vendor": contact_types.VENDOR,
    "collaboration": contact_types.PARTNER,
    "colleague": contact_types.OTHER,
    "personal": contact_types.OTHER,
    "wrong_number": contact_types.OTHER,
}
LABELS = {
    GUEST: "Guest",
    TRAVEL_AGENT: "Travel agent",
    "vendor": "Vendor or another business",
    "collaboration": "Collaboration",
    "colleague": "Colleague",
    "personal": "Personal",
    "wrong_number": "Wrong number",
    UNCLEAR: "Not clear",
}

# The same wording for both reads (call_analysis.jinja PART 5 and the lead summary's analysis block).
RULES = """contact_kind: who this person is to the business, from what THEY said. kind is exactly one of:
  guest (asks about a stay or trip for themselves or their group, with or without dates) | travel_agent (books for
  clients) | vendor (a supplier, or another business contacting us for its own business: selling, deliveries, repairs,
  marketing, another property) | collaboration (influencer, creator, partnership or barter request) | colleague (a staff
  member or co-worker talking about work) | personal (family, friends, a personal matter) | wrong_number | unclear.
  Use unclear whenever there is not enough to tell (a greeting, one word, nobody spoke). Choose anything other than
  guest or unclear ONLY when their own words clearly show it, and then put those words, copied exactly, in quote.
  reason = one short sentence on what shows it, without names or numbers."""

SCHEMA = {
    "type": "object",
    "properties": {"kind": {"type": "string"}, "reason": {"type": "string"}, "quote": {"type": "string"}},
}

# The same question asked on its own. The lead summary asks it as one field of a long reply and the small model there leaves
# it out (22 Dec 2026: not one of the 1,030 cards had it), so it is asked again here with the answer required.
TASK = "contact_check"
PROMPT = (
    "You are given only what one person wrote to a hospitality business (stays and trips), newest first. "
    "Say who they are by calling who_is_this.\n\n" + RULES
)
TOOL = {
    "name": "who_is_this",
    "description": "Say who this person is to the business",
    "input_schema": {**SCHEMA, "required": ["kind"]},
}


def read(lines: list[str]) -> dict | None:
    """One small AI question about THEIR words -> a verdict (``clean``), or None: nothing to read, or no usable answer. Never
    raises; the next message asks again. The caller has the AI scope (whose call this is)."""
    from app.adapters.llm import get_llm

    text = "\n".join(t for t in lines if t)[:6000]
    if not text.strip():
        return None
    try:
        out = asyncio.run(get_llm(TASK).complete(system_prompt=PROMPT, user_message=text, tools=[TOOL], max_tokens=512))
    except Exception as exc:  # noqa: BLE001 -- never loses the summary that asked
        log.warning("contact_check_failed", error=type(exc).__name__)
        return None
    return clean(out.get("tool_use"), text)


_WORD = re.compile(r"[\w']+", re.UNICODE)


def _words(text: str) -> list[str]:
    return [w.lower() for w in _WORD.findall(text or "")]


def quote_found(quote: str, text: str) -> bool:
    """Is the quote really in what the model read? Exact (case and spacing ignored), or at least 80% of its words in order
    inside one stretch of the text (a transcript's punctuation and fillers differ from a model's copy)."""
    q, t = _words(quote), _words(text)
    if len(q) < 2 or not t:
        return False
    if " ".join(q) in " ".join(t):
        return True
    need = max(2, int(len(q) * 0.8 + 0.999))
    head = set(q[: len(q) - need + 1])  # a match must start on one of the first words
    for start in range(len(t)):
        if t[start] not in head:
            continue
        end = min(len(t), start + len(q) * 2)
        hit, i = 0, start
        for w in q:
            j = i
            while j < end and t[j] != w:
                j += 1
            if j < end:
                hit, i = hit + 1, j + 1
        if hit >= need:
            return True
    return False


def clean(raw, source_text: str) -> dict | None:
    """The model's answer -> {kind, reason, quote} or None. A non-guest kind without a quote found in the source is unclear."""
    if not isinstance(raw, dict):
        return None
    kind = str(raw.get("kind") or "").strip().lower().replace(" ", "_").replace("-", "_")
    if kind not in KINDS:
        return None
    reason = str(raw.get("reason") or "").strip()[:200] or None
    quote = str(raw.get("quote") or "").strip()[:240] or None
    if kind in TO_TYPE and not (quote and quote_found(quote, source_text)):
        return {"kind": UNCLEAR, "reason": None, "quote": None, "dropped": kind}
    return {"kind": kind, "reason": reason, "quote": quote if kind in TO_TYPE else None}


def settings_of(tenant) -> dict:
    """{enabled, places}: places = what counts as a lead per line (lead_check.PLACES), the client's choice."""
    from app.services.lead_check import PLACES

    raw = ((tenant.brand_config if tenant else None) or {}).get(KEY)
    raw = raw if isinstance(raw, dict) else {}
    chosen = raw.get("places") if isinstance(raw.get("places"), dict) else {}
    places = {p: chosen[p] if chosen.get(p) in values else default for p, (default, values) in PLACES.items()}
    return {"enabled": raw.get("enabled") is True, "places": places}


def enabled(db: Session, tenant_id: str) -> bool:
    from app.models.tenant import Tenant

    config = db.query(Tenant.brand_config).filter(Tenant.id == tenant_id).scalar() or {}
    raw = config.get(KEY) if isinstance(config, dict) else None
    return isinstance(raw, dict) and raw.get("enabled") is True


def put_settings(db: Session, tenant, user, is_on: bool, places: dict | None = None) -> dict:
    """Owner/manager switch + rules per place; one audit row when something changes. Switched off, everybody the lead check
    still holds counts as a lead again (lead_check.release_all). The caller commits."""
    from app.core.audit import append_audit
    from app.services import lead_check

    before = settings_of(tenant)
    after = {"enabled": bool(is_on), "places": {**before["places"], **(places or {})}}
    tenant.brand_config = {**(tenant.brand_config or {}), KEY: after}
    flag_modified(tenant, "brand_config")
    released = lead_check.release_all(db, tenant.id) if before["enabled"] and not is_on else 0
    if before != after:
        append_audit(
            db,
            tenant_id=tenant.id,
            actor_user_id=user.id,
            action="ai_guest_check.settings_changed",
            target_type="tenant",
            target_id=tenant.id,
            payload={"before": before, "after": after, "released": released},
        )
    return settings_of(tenant)


def _blocked(db: Session, tenant_id: str, guest) -> str | None:
    """Why HAIP must not set this person's type on its own, else None."""
    from app.models.inquiry import Inquiry
    from app.models.pipeline_stage import PipelineStage
    from app.models.property import Stay

    if guest.contact_type:
        return "chosen"  # a person (or the team-number cleanup) already decided
    if (
        db.query(Stay.id)
        .filter(Stay.tenant_id == tenant_id, Stay.guest_id == guest.id, Stay.status != "cancelled")
        .first()
    ):
        return "booked"
    won = (
        db.query(Inquiry.id)
        .join(PipelineStage, PipelineStage.id == Inquiry.stage_id)
        .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == guest.id, PipelineStage.is_closed_won.is_(True))
        .first()
    )
    return "won" if won else None


def record(
    db: Session,
    tenant_id: str,
    *,
    guest_id: str | None,
    inquiry_id: str | None,
    verdict: dict | None,
    source: str,
    ref_id: str | None = None,
) -> str | None:
    """Keep the answer on the enquiry and, when the switch is on, take a non-guest off the leads. Returns what happened:
    ``applied`` | ``kept`` (stored, nothing changed) | ``blocked:<why>`` | None (nothing to keep)."""
    from app.core.audit import append_audit
    from app.models.guest import Guest
    from app.models.inquiry import Inquiry

    if not verdict or not guest_id:
        return None
    guest = db.query(Guest).filter_by(id=guest_id, tenant_id=tenant_id).first()
    if guest is None:
        return None
    inquiry = db.query(Inquiry).filter_by(id=inquiry_id, tenant_id=tenant_id).first() if inquiry_id else None
    if inquiry is None:
        inquiry = (
            db.query(Inquiry)
            .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == guest_id)
            .order_by(Inquiry.created_at.desc())
            .first()
        )
    kind = verdict["kind"]
    target = TO_TYPE.get(kind)
    result = "kept"
    if target and enabled(db, tenant_id):
        why = _blocked(db, tenant_id, guest)
        if why is None and guest.contact_type_dismissed == target:
            why = "dismissed"
        if why:
            result = f"blocked:{why}"
        else:
            guest.contact_type = target
            append_audit(
                db,
                tenant_id=tenant_id,
                actor_user_id=None,
                action="guest.contact_type_changed",
                target_type="guest",
                target_id=guest.id,
                payload={
                    "before": contact_types.GUEST,
                    "after": target,
                    "by": "ai",
                    "actor": "ai_guest_check",
                    "kind": kind,
                    "source": source,
                    "ref_id": ref_id,
                },
            )
            result = "applied"
    if inquiry is not None:
        stored = {
            "kind": kind,
            "reason": verdict.get("reason"),
            "quote": verdict.get("quote"),
            "source": source,
            "ref_id": ref_id,
            "at": datetime.now(UTC).isoformat(),
            "applied": result == "applied",
        }
        previous = (inquiry.custom_fields or {}).get(FIELD) if isinstance(inquiry.custom_fields, dict) else None
        previous = previous if isinstance(previous, dict) else {}
        # The answer that took someone off the leads stays as the lead page's note; an unclear read never wipes a clearer
        # one; otherwise the newest answer wins.
        if not previous.get("applied") and (kind != UNCLEAR or previous.get("kind") in (None, UNCLEAR)):
            inquiry.custom_fields = {**(inquiry.custom_fields or {}), FIELD: stored}
            flag_modified(inquiry, "custom_fields")
    db.flush()
    return result


def _answers(db: Session, tenant_id: str, guest_id: str) -> list[dict]:
    from app.models.inquiry import Inquiry

    rows = (
        db.query(Inquiry.custom_fields)
        .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == guest_id)
        .order_by(Inquiry.created_at.desc())
        .limit(20)
        .all()
    )
    out = []
    for (cf,) in rows:
        a = cf.get(FIELD) if isinstance(cf, dict) else None
        if isinstance(a, dict) and a.get("kind") in TO_TYPE:
            out.append(a)
    return out


def note(db: Session, tenant_id: str, guest) -> dict | None:
    """For the lead page: when HAIP's AI set this person's current type, {kind, label, reason, at}."""
    if not guest or not guest.contact_type:
        return None
    for a in _answers(db, tenant_id, guest.id):
        if a.get("applied") and TO_TYPE.get(a["kind"]) == guest.contact_type:
            return {"kind": a["kind"], "label": LABELS[a["kind"]], "reason": a.get("reason"), "at": a.get("at")}
    return None


def suggestion(db: Session, tenant_id: str, guest) -> tuple[str, str] | None:
    """(contact type, reason) from the AI's newest non-guest answer, for contact_types.suggestion. Only while nobody has chosen a
    type: a person who set "Guest" is not asked again."""
    if guest.contact_type:
        return None
    answers = _answers(db, tenant_id, guest.id)
    if not answers:
        return None
    a = answers[0]
    reason = a.get("reason") or LABELS[a["kind"]]
    return TO_TYPE[a["kind"]], f"HAIP's AI: {reason}"


def recent(db: Session, tenant_id: str, days: int = 30, limit: int = 50) -> list[dict]:
    """People HAIP's AI took off the leads lately and who are still off, newest first (the Lead rules card)."""
    from app.models.audit_event import AuditEvent
    from app.models.guest import Guest
    from app.models.inquiry import Inquiry

    since = datetime.now(UTC) - timedelta(days=days)
    rows = (
        db.query(AuditEvent.target_id, AuditEvent.payload, AuditEvent.created_at)
        .filter(
            AuditEvent.tenant_id == tenant_id,
            AuditEvent.action == "guest.contact_type_changed",
            AuditEvent.created_at >= since,
        )
        .order_by(AuditEvent.created_at.desc())
        .limit(500)
        .all()
    )
    seen, out = set(), []
    for gid, payload, at in rows:
        if gid in seen or not isinstance(payload, dict) or payload.get("by") != "ai":
            continue
        seen.add(gid)
        guest = db.query(Guest).filter_by(id=gid, tenant_id=tenant_id).first()
        if guest is None or guest.is_deleted or guest.contact_type != payload.get("after"):
            continue  # erased, or a person changed it since
        inq = (
            db.query(Inquiry.id)
            .filter(Inquiry.tenant_id == tenant_id, Inquiry.guest_id == gid)
            .order_by(Inquiry.created_at.desc())
            .first()
        )
        answer = next((a for a in _answers(db, tenant_id, gid) if a.get("applied")), None) or {}
        kind = payload.get("kind") or answer.get("kind")
        out.append(
            {
                "guest_id": gid,
                "inquiry_id": inq[0] if inq else None,
                "name": guest.name,
                "kind": kind,
                "label": LABELS.get(kind, contact_types.LABELS.get(guest.contact_type, "")),
                "reason": answer.get("reason"),
                "source": payload.get("source"),
                "at": at.isoformat() if hasattr(at, "isoformat") else str(at),
            }
        )
        if len(out) >= limit:
            break
    return out
