"""Guest App Phase 4 services:
  * KB-grounded instant Q&A strictly from approved active KnowledgeEntry rows (no hallucination, no blocking LLM)
  * Post-checkout Loyalty & Referral Code generation + share link
  * Consented guest review submission directly into MarketingGuestReview (feeds Marketing Studio & Website Builder v2)
  * End-to-end referral code redemption tracking for direct bookings
"""
from __future__ import annotations

import re
import secrets
from datetime import UTC, datetime
from typing import Any, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.guest import Guest
from app.models.guest_referral import GuestReferral
from app.models.knowledge import KnowledgeEntry
from app.models.marketing import MarketingGuestReview
from app.models.property import Stay
from app.models.tenant import Tenant

_STOPWORDS = frozenset({"the", "is", "are", "for", "and", "or", "a", "an", "to", "in", "of", "at", "can", "i", "we", "you", "my", "our", "do", "does", "what", "when", "where", "how", "have", "has", "it", "there", "me", "with"})
DEFAULT_FRIEND_DISCOUNT_PCT = 10
DEFAULT_REFERRER_CREDIT_INR = 1000


def _tokens(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if len(w) >= 2 and w not in _STOPWORDS}


def answer_from_kb(db: Session, stay: Stay, question: str) -> dict[str, Any]:
    """Answer a guest question strictly from approved, active, non-stale KnowledgeEntry rows.
    Prefers property-scoped entries matching stay.property_id, then tenant-wide entries."""
    q_clean = (question or "").strip()
    if len(q_clean) < 2:
        return {"answered": False, "answer": "Please ask a short question about your stay.", "source": None, "entry_id": None}

    q_toks = _tokens(q_clean)
    entries = (
        db.query(KnowledgeEntry)
        .filter(
            KnowledgeEntry.tenant_id == stay.tenant_id,
            KnowledgeEntry.is_active.is_(True),
            KnowledgeEntry.review_status == "approved",
            KnowledgeEntry.stale_since.is_(None),
            or_(KnowledgeEntry.property_id.is_(None), KnowledgeEntry.property_id == stay.property_id),
        )
        .order_by(KnowledgeEntry.priority.desc())
        .limit(80)
        .all()
    )

    best_score = 0.0
    best: Optional[KnowledgeEntry] = None
    for e in entries:
        text = f"{e.question or ''} {e.content or ''}"
        e_toks = _tokens(text)
        if not e_toks or not q_toks:
            continue
        overlap = len(q_toks & e_toks)
        if overlap == 0:
            continue
        # Slight boost for property-specific entries
        score = overlap / max(1, len(q_toks)) + (0.15 if e.property_id == stay.property_id else 0.0)
        if score > best_score:
            best_score = score
            best = e

    if best is None or best_score < 0.25:
        if len(q_clean) >= 6:
            from app.services import kb_autolearn_service
            kb_autolearn_service.record_unanswered_question(
                db,
                stay.tenant_id,
                "guest_app",
                q_clean,
                inquiry_id=getattr(stay, "inquiry_id", None),
                property_id=stay.property_id,
            )
            db.flush()
        return {
            "answered": False,
            "answer": "I don't have a verified answer for that in the property guide yet. Tap Help to message our concierge team.",
            "source": None,
            "entry_id": None,
        }

    return {
        "answered": True,
        "answer": (best.content or "").strip()[:600],
        "question_matched": (best.question or "").strip()[:200] or None,
        "source": "Property Knowledge Base",
        "entry_id": best.id,
    }


def _gen_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "STAY-" + "".join(secrets.choice(alphabet) for _ in range(6))


def ensure_referral_code(db: Session, stay: Stay) -> GuestReferral:
    """Idempotently return or create a unique personal referral code for this stay/guest."""
    existing = (
        db.query(GuestReferral)
        .filter_by(tenant_id=stay.tenant_id, stay_id=stay.id)
        .first()
    )
    if existing:
        return existing

    code = _gen_code()
    for _ in range(10):
        clash = db.query(GuestReferral.id).filter_by(tenant_id=stay.tenant_id, referral_code=code).first()
        if not clash:
            break
        code = _gen_code()

    ref = GuestReferral(
        tenant_id=stay.tenant_id,
        referrer_guest_id=stay.guest_id,
        stay_id=stay.id,
        referral_code=code,
        friend_discount_pct=DEFAULT_FRIEND_DISCOUNT_PCT,
        referrer_credit_inr=DEFAULT_REFERRER_CREDIT_INR,
        uses_count=0,
        credits_earned_inr=0,
        status="active",
    )
    db.add(ref)
    db.flush()
    return ref


def loyalty_summary(db: Session, stay: Stay, tenant: Tenant) -> dict[str, Any]:
    """Return personal referral code, share URL, uses, earned credits, and review eligibility."""
    ref = ensure_referral_code(db, stay)
    existing_rev = (
        db.query(MarketingGuestReview.id)
        .filter_by(tenant_id=stay.tenant_id, external_id=f"guest-app-{stay.id}")
        .first()
    )
    slug = tenant.slug or "stay"
    return {
        "referral_code": ref.referral_code,
        "share_url": f"https://{slug}.sites.genhaip.com/?ref={ref.referral_code}",
        "friend_discount_pct": ref.friend_discount_pct,
        "referrer_credit_inr": ref.referrer_credit_inr,
        "uses_count": ref.uses_count,
        "credits_earned_inr": ref.credits_earned_inr,
        "status": ref.status,
        "review_submitted": existing_rev is not None,
    }


def submit_consented_review(
    db: Session,
    stay: Stay,
    *,
    rating: int,
    comment: str,
    consent_to_publish: bool,
) -> dict[str, Any]:
    """Save a verified post-stay review into MarketingGuestReview (consent-gated for public display)."""
    r_val = max(1, min(5, int(rating)))
    text = (comment or "").strip()[:1000]
    ext_id = f"guest-app-{stay.id}"
    guest = db.query(Guest).filter_by(id=stay.guest_id, tenant_id=stay.tenant_id).first()
    first_name = ((guest.name if guest and guest.name else "Guest").split()[0])[:40]
    now = datetime.now(UTC)

    rev = db.query(MarketingGuestReview).filter_by(tenant_id=stay.tenant_id, external_id=ext_id).first()
    if rev is None:
        rev = MarketingGuestReview(
            tenant_id=stay.tenant_id,
            source="direct",
            external_id=ext_id,
            reviewer=first_name,
            rating=r_val,
            comment=text,
            reviewed_at=now.isoformat(),
        )
        db.add(rev)
    else:
        rev.rating = r_val
        rev.comment = text
        rev.reviewer = first_name

    if consent_to_publish:
        rev.consent_at = now
        rev.consent_note = "Guest opted in via Guest App checkout review"
    else:
        rev.consent_at = None
        rev.consent_note = None
    db.flush()
    return {
        "id": rev.id,
        "rating": rev.rating,
        "consent_to_publish": rev.consent_at is not None,
        "source": rev.source,
    }


def apply_referral_code(db: Session, tenant_id: str, code: str) -> Optional[dict[str, Any]]:
    """Resolve and atomically record one use of an active referral code for a direct booking."""
    clean = (code or "").strip().upper()
    if not clean:
        return None
    ref = (
        db.query(GuestReferral)
        .filter_by(tenant_id=tenant_id, referral_code=clean, status="active")
        .first()
    )
    if ref is None:
        return None
    ref.uses_count = int(ref.uses_count or 0) + 1
    ref.credits_earned_inr = int(ref.credits_earned_inr or 0) + int(ref.referrer_credit_inr or 0)
    db.flush()
    return {
        "referral_code": ref.referral_code,
        "friend_discount_pct": ref.friend_discount_pct,
        "referrer_guest_id": ref.referrer_guest_id,
        "uses_count": ref.uses_count,
        "credits_earned_inr": ref.credits_earned_inr,
    }
