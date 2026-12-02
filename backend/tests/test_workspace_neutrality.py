"""Workspace neutrality (owner rule, Dec 2026): one client's content lives in that client's workspace, never in code that every
workspace gets. A new workspace's booking templates and invoices carry its own brand and no other client's wording; a template
or invoice note made in one workspace never shows in another; a workspace that already has the legacy templates keeps them."""
import io
import os
import re
import uuid
from unittest.mock import patch

import pytest
from cryptography.fernet import Fernet

os.environ.setdefault("ENCRYPTION_KEY", Fernet.generate_key().decode())

pytestmark = pytest.mark.usefixtures("capabilities_seeded")

from pypdf import PdfReader  # noqa: E402

from app.api.v1.endpoints.messaging import TemplateCategory, TemplateStatus, WATemplate  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402
from app.services import invoice_pdf, invoice_service, wa_booking_pack as pack  # noqa: E402
from tests.test_invoices import PROFILE, _setup, _user  # noqa: E402

OTHER_CLIENT = re.compile(r"\b(ratha|caravan|namaskara|coorg|tolls?)\b", re.I)


@pytest.fixture(autouse=True)
def _no_broker():
    with patch("app.workers.tasks.invoice_tasks.render_pdf.delay"), patch("app.workers.tasks.invoice_tasks.after_payment.delay"), \
         patch("app.workers.tasks.send_whatsapp.send_whatsapp_template.delay"):
        yield


def _tenant(db, brand):
    t = Tenant(id=str(uuid.uuid4()), name=brand, brand_name=brand, slug=f"w-{uuid.uuid4().hex[:6]}", plan="growth")
    db.add(t)
    db.commit()
    return t


def _pdf_text(pdf: bytes) -> str:
    return " ".join(page.extract_text() for page in PdfReader(io.BytesIO(pdf)).pages)


def test_a_new_workspace_gets_neutral_drafts_with_its_own_brand(db):
    t = _tenant(db, "Hill Villas")
    created = pack.create_drafts(db, t.id, None)["created"]
    assert set(created) == {pack.NEUTRAL.get(k, k) for k in pack.BY_NAME}
    for row in db.query(WATemplate).filter_by(tenant_id=t.id).all():
        text = " ".join(c.get("text", "") for c in row.components)
        assert not OTHER_CLIENT.search(text) and pack.BRAND not in text, (row.name, text)
    confirmed = db.query(WATemplate).filter_by(tenant_id=t.id, name=pack.NEUTRAL[pack.BOOKING_CONFIRMED]).one()
    assert "your Hill Villas booking is confirmed" in confirmed.components[1]["text"]
    assert pack.statuses(db, t.id)[pack.BOOKING_CONFIRMED] == "draft"          # keyed by purpose, whatever the name


def test_a_workspace_with_the_legacy_templates_keeps_them(db):
    t = _tenant(db, "Old Client")
    db.add(WATemplate(tenant_id=t.id, name=pack.BALANCE_DUE, language="en", category=TemplateCategory.UTILITY,
                      status=TemplateStatus.APPROVED, components=pack.BY_NAME[pack.BALANCE_DUE]["components"]))
    db.commit()
    assert pack.statuses(db, t.id)[pack.BALANCE_DUE] == "approved"
    assert pack.NEUTRAL[pack.BALANCE_DUE] not in pack.create_drafts(db, t.id, None)["created"]
    out = {o["key"]: o for o in pack.pack_out(db, t.id)}
    assert out[pack.BALANCE_DUE]["name"] == pack.BALANCE_DUE and out[pack.BALANCE_DUE]["status"] == "approved"


def test_templates_and_the_invoice_note_stay_in_their_workspace(client, db, tenant_and_user):
    from app.models.user import UserRole
    a = tenant_and_user["tenant"]
    b = _tenant(db, "Hill Villas")
    db.add(WATemplate(tenant_id=a.id, name="a_private_offer", language="en", category=TemplateCategory.MARKETING,
                      status=TemplateStatus.APPROVED, components=[{"type": "BODY", "text": "A only"}]))
    db.commit()
    stay_a = _setup(db, a, profile={**PROFILE, "invoice_note": "Workspace A terms apply."})
    stay_b = _setup(db, b)

    bh = _user(db, b.id, UserRole.OWNER)
    r = client.get("/api/v1/messaging/templates", headers=bh)
    assert r.status_code == 200 and "a_private_offer" not in [t["name"] for t in r.json()]
    assert set(pack.statuses(db, b.id).values()) == {None}

    text_a = _pdf_text(invoice_pdf.render(invoice_service.issue_invoice(db, a, stay_a, place_of_supply="29")))
    text_b = _pdf_text(invoice_pdf.render(invoice_service.issue_invoice(db, b, stay_b, place_of_supply="29")))
    assert "Workspace A terms apply." in text_a
    assert "Workspace A terms" not in text_b and not re.search(r"\btolls?\b", text_b, re.I)   # no code default either
