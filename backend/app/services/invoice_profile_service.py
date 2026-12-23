"""Invoice details settings: the seller profile (brand_config.invoice_profile), payment automation switches
(brand_config.payments) and the logo printed on invoices.

Logo: an uploaded one (re-encoded to PNG with Pillow, stored via media_storage) wins; otherwise the Branding page's
logo is reused when it is an uploaded image (a data: URL). An http(s) branding logo is never fetched: no outbound calls.
"""
from __future__ import annotations

import io
from datetime import datetime, timezone
from typing import Optional

import structlog
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.models.invoice import Invoice
from app.models.tenant import Tenant
from app.schemas.invoice import GST_STATES, InvoiceProfile, InvoiceSettingsIn, PaymentAutomation
from app.services import invoice_pdf, invoice_service, media_storage
from app.services.invoice_service import get_profile

log = structlog.get_logger()

_LOGO_TYPES = {"image/png", "image/jpeg", "image/webp"}
MAX_LOGO_BYTES = 2 * 1024 * 1024


class LogoError(ValueError):
    """An upload the user has to fix; the message is safe to show."""


def payment_automation(tenant: Tenant) -> PaymentAutomation:
    raw = (tenant.brand_config or {}).get("payments") or {}
    try:
        return PaymentAutomation(**raw)
    except ValueError:
        return PaymentAutomation()


def _branding_logo(tenant: Tenant) -> Optional[str]:
    return ((tenant.brand_config or {}).get("branding_theme") or {}).get("logoUrl")


def logo_source(tenant: Tenant, profile: Optional[InvoiceProfile] = None) -> Optional[str]:
    profile = profile or get_profile(tenant)
    if profile.logo_key:
        return "uploaded"
    if profile.use_branding_logo and invoice_pdf.logo_from_data_url(_branding_logo(tenant)):
        return "branding"
    return None


def logo_bytes(tenant: Tenant) -> Optional[bytes]:
    """The logo to print, or None. A storage error only drops the logo; the invoice still renders."""
    profile = get_profile(tenant)
    if profile.logo_key:
        try:
            return media_storage.download_media(profile.logo_key)
        except Exception as exc:  # noqa: BLE001
            log.warning("invoice_logo_download_failed", tenant_id=tenant.id, error=str(exc))
            return None
    if profile.use_branding_logo:
        return invoice_pdf.logo_from_data_url(_branding_logo(tenant))
    return None


def _stored_image(tenant_id: str, key: Optional[str]) -> Optional[bytes]:
    if not key:
        return None
    try:
        return media_storage.download_media(key)
    except Exception as exc:  # noqa: BLE001 -- the document still renders, without the image
        log.warning("invoice_image_download_failed", tenant_id=tenant_id, error=str(exc))
        return None


def render_pdf(tenant: Tenant, inv: Invoice) -> bytes:
    """The issued document as a PDF: today's logo, and the signature it was issued with."""
    key = ((inv.seller or {}).get("design") or {}).get("signature_key")
    return invoice_pdf.render(inv, logo=logo_bytes(tenant), signature=_stored_image(tenant.id, key))


def preview_pdf(tenant: Tenant, profile: InvoiceProfile) -> bytes:
    """A made-up invoice drawn with the details on screen (not yet saved). Nothing is stored, no number is taken."""
    stored = get_profile(tenant)
    profile = profile.model_copy(deep=True)
    profile.logo_key, profile.design.signature_key = stored.logo_key, stored.design.signature_key
    lines = [{"description": "Two nights, sample booking", "detail": "Sample dates", "quantity": 1, "amount": 24000},
             {"description": "Sample extra", "detail": "", "quantity": 1, "amount": 1500}]
    calc = invoice_service.compute(lines, profile.gst_rate if profile.gstin else 0, profile.state_code, None)
    inv = Invoice(
        kind="invoice", number=f"{profile.invoice_prefix}/SAMPLE", gst_rate=profile.gst_rate if profile.gstin else 0,
        taxable_value=calc["taxable_value"], cgst=calc["cgst"], sgst=calc["sgst"], igst=calc["igst"], total=calc["total"],
        amount_received=10000, balance_due=calc["total"] - 10000, place_of_supply=calc["place_of_supply"], lines=calc["lines"],
        seller=invoice_service.seller_snapshot(profile, tenant), booking_ref="#SAMPLE",
        buyer={"name": "Sample Guest", "phone": "+91 90000 00000", "email": "guest@example.com",
               "state": GST_STATES.get(calc["place_of_supply"] or "")},
        notes="Sample preview. Not an invoice.", issued_at=datetime.now(timezone.utc))
    logo = logo_bytes(tenant) if profile.use_branding_logo or profile.logo_key else None
    return invoice_pdf.render(inv, logo=logo, signature=_stored_image(tenant.id, stored.design.signature_key))


def save_signature(db: Session, tenant: Tenant, content: Optional[bytes], content_type: str, actor_id: str) -> dict:
    """Upload (content) or remove (None) the signature image. A new key per upload, like the logo."""
    cfg = dict(tenant.brand_config or {})
    profile = dict(cfg.get("invoice_profile") or {})
    key = None if content is None else media_storage.upload_invoice_logo(tenant.id, reencode_logo(content, content_type))
    profile["design"] = {**(profile.get("design") or {}), "signature_key": key}
    cfg["invoice_profile"] = profile
    tenant.brand_config = cfg
    append_audit(db, tenant_id=tenant.id, actor_user_id=actor_id,
                 action="settings.invoice_signature_uploaded" if key else "settings.invoice_signature_removed",
                 target_type="tenant", target_id=tenant.id, payload={})
    db.commit()
    db.refresh(tenant)
    return settings_out(db, tenant)


def payments_out(db: Session, tenant: Tenant) -> dict:
    """The switch as the owner sees it: their own choice, else the default (on once Razorpay + template are ready)."""
    from app.services import balance_reminder_service as brs

    st = brs.state(db, tenant)
    return {"auto_balance_reminder": st["on"], "auto_balance_reminder_source": st["source"],
            "auto_balance_reminder_blocker": st["blocker"],
            # only once the workspace has switched unpaid holds on
            **({"hold_hours": h} if (h := payment_automation(tenant).hold_hours) else {})}


def settings_out(db: Session, tenant: Tenant) -> dict:
    profile = get_profile(tenant)
    source = logo_source(tenant, profile)
    url = None
    if source == "uploaded":
        url = media_storage.get_presigned_media_url(profile.logo_key, expires_in=900)
    elif source == "branding":
        url = _branding_logo(tenant)
    signature = profile.design.signature_key
    return {"profile": profile.model_dump(), "payments": payments_out(db, tenant),
            "signature_url": media_storage.get_presigned_media_url(signature, expires_in=900) if signature else None,
            "logo_url": url, "logo_source": source, "missing": profile.missing_for_invoice(), "states": GST_STATES}


def save_settings(db: Session, tenant: Tenant, body: InvoiceSettingsIn, actor_id: str) -> dict:
    cfg = dict(tenant.brand_config or {})
    before = cfg.get("invoice_profile") or {}
    profile = body.profile.model_dump()
    # The logo is changed only through the logo endpoints; a settings save keeps whatever is stored.
    profile["logo_key"] = before.get("logo_key")
    old_design = before.get("design") or {}
    if "design" not in body.profile.model_fields_set and old_design:      # an older screen never wipes the design
        profile["design"] = old_design
    profile["design"]["signature_key"] = old_design.get("signature_key")   # changed only by the signature endpoints
    cfg["invoice_profile"] = profile
    changes = {k: {"from": before.get(k), "to": v} for k, v in profile.items() if before.get(k) != v}
    wanted = body.payments.auto_balance_reminder if body.payments is not None else None
    if wanted is not None:
        from app.services import balance_reminder_service as brs

        prev = cfg.get("payments") if isinstance(cfg.get("payments"), dict) else {}
        stored = prev.get("auto_balance_reminder")
        # A save that only repeats the default (never chosen + same as what the default gives now) stores nothing, so
        # saving the invoice details never pins the switch. Any other value is the owner's choice and is kept.
        if not (stored is None and wanted == (brs.why_blocked(db, tenant) is None)) and stored != wanted:
            cfg["payments"] = {**prev, "auto_balance_reminder": wanted}
            changes["auto_balance_reminder"] = {"from": stored, "to": wanted}
    if body.payments is not None and "hold_hours" in body.payments.model_fields_set:
        prev = cfg.get("payments") if isinstance(cfg.get("payments"), dict) else {}
        if prev.get("hold_hours") != body.payments.hold_hours:
            cfg["payments"] = {**prev, "hold_hours": body.payments.hold_hours}
            changes["hold_hours"] = {"from": prev.get("hold_hours"), "to": body.payments.hold_hours}
    tenant.brand_config = cfg
    append_audit(db, tenant_id=tenant.id, actor_user_id=actor_id, action="settings.invoice_profile_updated",
                 target_type="tenant", target_id=tenant.id, payload={"changes": changes})
    db.commit()
    db.refresh(tenant)
    return settings_out(db, tenant)


def reencode_logo(content: bytes, content_type: str) -> bytes:
    """Validate and re-encode an uploaded logo to a PNG at most 1200 x 480 px."""
    if not content:
        raise LogoError("The file is empty.")
    if len(content) > MAX_LOGO_BYTES:
        raise LogoError("The logo is larger than 2 MB. Use a smaller PNG or JPG.")
    if (content_type or "").split(";")[0].strip().lower() not in _LOGO_TYPES:
        raise LogoError("Use a PNG, JPG or WebP image for the logo.")
    try:
        from PIL import Image
        with Image.open(io.BytesIO(content)) as im:
            if im.format not in ("PNG", "JPEG", "WEBP"):
                raise LogoError("Use a PNG, JPG or WebP image for the logo.")
            if im.width * im.height > 25_000_000:
                raise LogoError("That image is too large. Use one under 5000 x 5000 pixels.")
            im.load()
            im = im.convert("RGBA")
            im.thumbnail((1200, 480))
            out = io.BytesIO()
            im.save(out, format="PNG", optimize=True)
            return out.getvalue()
    except LogoError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise LogoError("That file could not be read as an image.") from exc


def save_logo(db: Session, tenant: Tenant, content: bytes, content_type: str, actor_id: str) -> dict:
    png = reencode_logo(content, content_type)
    key = media_storage.upload_invoice_logo(tenant.id, png)
    cfg = dict(tenant.brand_config or {})
    profile = dict(cfg.get("invoice_profile") or {})
    old = profile.get("logo_key")
    profile["logo_key"] = key
    cfg["invoice_profile"] = profile
    tenant.brand_config = cfg
    append_audit(db, tenant_id=tenant.id, actor_user_id=actor_id, action="settings.invoice_logo_uploaded",
                 target_type="tenant", target_id=tenant.id, payload={"bytes": len(png), "replaced": bool(old)})
    db.commit()
    db.refresh(tenant)
    return settings_out(db, tenant)


def remove_logo(db: Session, tenant: Tenant, actor_id: str) -> dict:
    cfg = dict(tenant.brand_config or {})
    profile = dict(cfg.get("invoice_profile") or {})
    if profile.get("logo_key"):
        profile["logo_key"] = None
        cfg["invoice_profile"] = profile
        tenant.brand_config = cfg
        append_audit(db, tenant_id=tenant.id, actor_user_id=actor_id, action="settings.invoice_logo_removed",
                     target_type="tenant", target_id=tenant.id, payload={})
        db.commit()
        db.refresh(tenant)
    return settings_out(db, tenant)
