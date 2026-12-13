"""Calls app, dual-SIM phones: delete calls a phone sent from a SIM its user has since unticked (the personal SIM).

HAIP never stored which SIM a call came from, so only the phone can say which of ITS calls were personal: it sends their
device_call_ids and HAIP deletes those calls (recording, transcript, scores, waiting recording). A person known ONLY from
these calls (no other call, chat or booking) was never a guest: they are erased whole through the DPDP erasure, so no
lead, task or timeline entry is left behind. Anyone else keeps their record and loses only these calls.

The caller commits, THEN deletes the returned files (media_storage.delete_tenant_objects), as for an erasure.
"""

from __future__ import annotations

import structlog
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.call import Call
from app.models.conversation import ChannelType, Conversation
from app.models.mobile_device import MobileCallPending, MobileDevice
from app.models.property import Stay
from app.models.score import CallScore
from app.models.transcript import Transcript
from app.services import dpdp_erasure_service
from app.services.mobile_device_service import PROVIDER, ivr_call_id_for

log = structlog.get_logger()


def _only_known_from(db: Session, tenant_id: str, guest_id: str, call_ids: set[str]) -> bool:
    """True when every call, chat and booking of this person is among the calls being deleted."""
    other_call = db.query(Call.id).filter(Call.tenant_id == tenant_id, Call.guest_id == guest_id,
                                          Call.id.notin_(call_ids)).first()
    if other_call:
        return False
    # A call opens a "voice" conversation of its own (call_ingest); only a real chat (WhatsApp, Instagram...) counts.
    chat = db.query(Conversation.id).filter(Conversation.tenant_id == tenant_id, Conversation.guest_id == guest_id,
                                         Conversation.channel != ChannelType.VOICE).first()
    stay = db.query(Stay.id).filter_by(tenant_id=tenant_id, guest_id=guest_id).first()
    return chat is None and stay is None


def _targets(db: Session, tenant_id: str, ivr_ids: list[str], call_ids: list[str] | None) -> list[tuple[str, str | None]]:
    """(call id, guest id) of the Calls-app calls with these ivr_call_ids + this workspace's calls with these ids."""
    return db.query(Call.id, Call.guest_id).filter(
        Call.tenant_id == tenant_id,
        ((Call.ivr_provider == PROVIDER) & Call.ivr_call_id.in_(ivr_ids or ["-"])) | Call.id.in_(call_ids or ["-"]),
    ).all()


def preview(db: Session, tenant_id: str, ivr_ids: list[str], call_ids: list[str] | None = None) -> dict:
    """What delete_calls would do, read-only (dry runs): {"calls", "people" (would be erased), "kept_guests"}."""
    calls = _targets(db, tenant_id, ivr_ids, call_ids)
    ids = {c for c, _ in calls}
    erase, kept = 0, []
    for gid in sorted({g for _, g in calls if g}):
        if _only_known_from(db, tenant_id, gid, ids):
            erase += 1
        else:
            kept.append(gid)
    return {"calls": len(ids), "people": erase, "kept_guests": kept}


def delete_calls(db: Session, tenant_id: str, ivr_ids: list[str], call_ids: list[str] | None = None) -> dict:
    """Delete the Calls-app calls with these ivr_call_ids (and recordings waiting for them), plus any call of this
    workspace whose id is in ``call_ids`` (IVR calls with a team number, "Not a lead"); a person known only from them is
    erased whole. Returns {"calls", "people", "files", "kept_guests"} (kept_guests = people who lost calls but stay,
    known from elsewhere); idempotent. Flushes; the caller audits and commits."""
    tid = tenant_id
    calls = _targets(db, tid, ivr_ids, call_ids)
    call_ids = {c for c, _ in calls}   # from here: every call being deleted
    files: list[str] = []
    people = 0
    kept: set[str] = set()
    for gid in {g for _, g in calls if g}:
        if _only_known_from(db, tid, gid, call_ids):
            files += dpdp_erasure_service.erase_guest(db, tid, gid)["files"]   # takes their calls with them
            people += 1
        else:
            kept.add(gid)
    left = [c for (c,) in db.query(Call.id).filter(Call.tenant_id == tid, Call.id.in_(call_ids or ["-"])).all()]
    if left:
        files += [k for (k,) in db.query(Call.recording_s3_key).filter(Call.id.in_(left),
                                                                      Call.recording_s3_key.isnot(None)).all() if k]
        db.query(Call).filter(Call.tenant_id == tid, Call.recovered_by_call_id.in_(left)).update(
            {Call.recovered_by_call_id: None}, synchronize_session=False)
        db.query(Transcript).filter(Transcript.call_id.in_(left)).delete(synchronize_session=False)
        db.query(CallScore).filter(CallScore.call_id.in_(left)).delete(synchronize_session=False)
        db.query(Call).filter(Call.tenant_id == tid, Call.id.in_(left)).delete(synchronize_session=False)
    # Recordings still waiting for one of these calls (or for a call that never arrived).
    pending = db.query(MobileCallPending).filter(MobileCallPending.tenant_id == tid,
                                                 MobileCallPending.ivr_call_id.in_(ivr_ids or ["-"]))
    files += [k for (k,) in pending.with_entities(MobileCallPending.recording_key).all() if k]
    pending.delete(synchronize_session=False)
    db.flush()
    return {"calls": len(call_ids), "people": people, "files": files, "kept_guests": sorted(kept)}


def _same_phone(db: Session, device: MobileDevice) -> list[MobileDevice]:
    """This device plus earlier registrations of the same phone: same person, same model. A reinstall gets a new install
    id (= a new device row) but keeps the phone's call log ids, so its older uploads carry the old row's id."""
    rows = db.query(MobileDevice).filter(MobileDevice.tenant_id == device.tenant_id, MobileDevice.user_id == device.user_id,
                                         MobileDevice.model == device.model).all() if device.model else []
    return [device, *[d for d in rows if d.id != device.id]]


def forget_calls(db: Session, device: MobileDevice, device_call_ids: list[str]) -> dict:
    """Delete this phone's calls with these device_call_ids: calls this device uploaded, or an earlier registration of the
    same phone (_same_phone). Another person's or another model's phone never matches."""
    ivr_ids = {ivr_call_id_for(d, c) for d in _same_phone(db, device) for c in device_call_ids}
    out = delete_calls(db, device.tenant_id, list(ivr_ids))
    if out["calls"]:
        append_audit(db, tenant_id=device.tenant_id, actor_user_id=device.user_id, action="mobile_device.calls_forgotten",
                     target_type="mobile_device", target_id=device.id,
                     payload={"calls": out["calls"], "people_erased": out["people"], "reason": "sim_unticked"})
    log.info("mobile_calls_forgotten", tenant_id=device.tenant_id, device_id=device.id, calls=out["calls"], people=out["people"])
    return out


def calls_with_number(db: Session, tenant_id: str, e164: str) -> list[str]:
    """ivr_call_ids of every Calls-app call to or from this number (team numbers: colleagues, office, suppliers)."""
    return [i for (i,) in db.query(Call.ivr_call_id).filter(
        Call.tenant_id == tenant_id, Call.ivr_provider == PROVIDER,
        (Call.from_number == e164) | (Call.to_number == e164)).all()]


def phone_system_calls_with_number(db: Session, tenant_id: str, e164: str) -> list[str]:
    """Ids of every IVR call (Vobiz, Mcube...) whose CUSTOMER number is this one: the caller of an inbound call, the number
    dialled on an outbound one. Never the office side (an inbound call's to_number is the office line). IVRs store numbers
    in their own formats, so rows are narrowed on the last 10 digits and confirmed on the E.164 form."""
    from app.models.call import CallDirection
    from app.services import phone_identity

    digits = "".join(ch for ch in e164 if ch.isdigit())[-10:]
    if len(digits) < 10:
        return []
    region = phone_identity.region_for_tenant(db, tenant_id)
    rows = db.query(Call.id, Call.direction, Call.from_number, Call.to_number).filter(
        Call.tenant_id == tenant_id, Call.ivr_provider.notin_(Call.OWN_PROVIDERS),
        ((Call.direction == CallDirection.INBOUND) & Call.from_number.like(f"%{digits}"))
        | ((Call.direction == CallDirection.OUTBOUND) & Call.to_number.like(f"%{digits}")),
    ).all()
    return [cid for cid, direction, frm, to in rows
            if phone_identity.normalize(to if direction == CallDirection.OUTBOUND else frm, region) == e164]
