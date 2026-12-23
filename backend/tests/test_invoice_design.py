"""The invoice design: kept when an older screen saves, stored with what is issued, and previewed without taking a number."""
from app.models.invoice import Invoice, InvoiceSequence
from app.services.invoice_service import get_profile, seller_snapshot
from tests.test_increment1_defect_specs import _h
from tests.test_quote_calculator_api import w  # noqa: F401  (fixture)

URL = "/api/v1/settings/invoice-profile"
DESIGN = {"style": "band", "color": "#8a3ffc", "terms": "No refunds after check-in", "show_upi_qr": True,
          "bank": {"account_number": "000111222333", "ifsc": "demo0123456", "upi_id": "demo@okbank"}}


def save(client, user, **profile):
    return client.put(URL, json={"profile": {"legal_name": "Demo LLP", **profile}}, headers=_h(user))


def test_the_design_is_saved_and_an_older_screen_cannot_wipe_it(client, db, w):
    r = save(client, w.owner, design=DESIGN)
    assert r.status_code == 200, r.text
    assert r.json()["profile"]["design"]["color"] == "#8A3FFC" and r.json()["profile"]["design"]["bank"]["ifsc"] == "DEMO0123456"
    r = save(client, w.owner)                      # a save that knows nothing about the design
    assert r.json()["profile"]["design"]["style"] == "band"
    db.refresh(w.t)                                # what an invoice issued now would keep
    assert seller_snapshot(get_profile(w.t), w.t)["design"]["terms"] == "No refunds after check-in"


def test_bad_bank_details_are_refused(client, db, w):
    r = save(client, w.owner, design={"bank": {"ifsc": "nope"}})
    assert r.status_code == 422


def test_preview_is_a_pdf_and_takes_no_number(client, db, w):
    r = client.post(f"{URL}/preview", json={"legal_name": "Demo LLP", "design": DESIGN}, headers=_h(w.owner))
    assert r.status_code == 200 and r.content[:4] == b"%PDF" and r.headers["content-type"] == "application/pdf"
    assert db.query(Invoice).filter_by(tenant_id=w.t.id).count() == 0
    assert db.query(InvoiceSequence).filter_by(tenant_id=w.t.id).count() == 0
    assert client.post(f"{URL}/preview", json={}, headers=_h(w.res)).status_code == 403
