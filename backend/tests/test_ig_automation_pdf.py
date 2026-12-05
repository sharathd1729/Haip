"""Instagram automations: PDFs linked at the end of the final message (schemas IgDocument, ig_automation_extras
with_documents, endpoint follow_link). The DM carries a HAIP /l/ link so every tap is counted; the link opens a fresh
short-lived download of the stored file.
"""
import pytest

from app.models.ig_automation import IgAutomationEvent, IgTrackedLink
from app.services import ig_automation
from app.services.ig_quick_reply import dispatch_quick_reply
from tests.test_ig_automation_gaps import _headers
from tests.test_ig_automations import FakeIG, _auth, _guest, _rule, _tenant


@pytest.fixture
def ig(monkeypatch):
    fake = FakeIG()
    monkeypatch.setattr(ig_automation, "_adapter", lambda db, tenant_id: fake)
    return fake


def _doc(tenant_id, name="villas.pdf", label="Our villas"):
    return {"key": f"{tenant_id}/ig_automations/{name}", "label": label, "filename": name}


def test_a_dm_keyword_reply_ends_with_one_tracked_link_per_pdf(db, ig, monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "API_BASE_URL", "https://genhaip.com")
    t = _tenant(db)
    g, c = _guest(db, t.id)
    r = _rule(db, t.id, trigger="ig_dm_received",
              ac={"message": "Have a look!", "documents": [_doc(t.id), _doc(t.id, "b.pdf", "")]})
    dispatch_quick_reply(db, t.id, r, recipient_id="igsid", guest_id=g.id, conversation_id=c.id)
    name, _, text = ig.calls[-1]
    links = {row.target_url: row.code for row in db.query(IgTrackedLink).filter_by(rule_id=r.id)}
    first = links[f"file:{t.id}/ig_automations/villas.pdf|Our villas"]
    second = links[f"file:{t.id}/ig_automations/b.pdf|"]
    assert name == "text"
    assert text == (f"Have a look!\n\nOur villas: https://genhaip.com/api/v1/l/{t.slug}/{first}"
                    f"\n\nhttps://genhaip.com/api/v1/l/{t.slug}/{second}")


def test_no_public_api_url_means_no_pdf_line_never_the_storage_key(db, ig, monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "API_BASE_URL", "")
    t = _tenant(db)
    g, c = _guest(db, t.id)
    r = _rule(db, t.id, trigger="ig_dm_received", ac={"message": "Have a look!", "documents": [_doc(t.id)]})
    dispatch_quick_reply(db, t.id, r, recipient_id="igsid", guest_id=g.id, conversation_id=c.id)
    assert ig.calls[-1][2] == "Have a look!"


def test_the_pdf_link_opens_a_fresh_download_and_counts_the_tap(client, db, monkeypatch):
    seen = []

    def presign(key, filename, content_type="application/pdf", expires_in=900):
        seen.append((key, filename))
        return "https://r2.example/signed"

    monkeypatch.setattr("app.services.media_storage.get_presigned_download_url", presign)
    t, other = _tenant(db), _tenant(db)
    db.add(IgTrackedLink(tenant_id=t.id, rule_id="r1", code="pdf123", target_url=f"file:{t.id}/ig_automations/a.pdf|Villas"))
    db.commit()
    res = client.get(f"/api/v1/l/{t.slug}/pdf123", follow_redirects=False)
    assert res.status_code == 302 and res.headers["location"] == "https://r2.example/signed"
    assert seen == [(f"{t.id}/ig_automations/a.pdf", "Villas.pdf")]
    assert db.query(IgAutomationEvent).filter_by(tenant_id=t.id, kind="clicked").count() == 1
    assert client.get(f"/api/v1/l/{other.slug}/pdf123", follow_redirects=False).status_code == 404


def test_a_pdf_from_another_workspace_or_not_a_pdf_is_refused(client, db, tenant_and_user):
    t = tenant_and_user["tenant"]
    other = _tenant(db)
    base = {"name": "Brochure", "trigger": "ig_dm_received", "action": "send_instagram_quick_reply",
            "trigger_config": {"keywords": ["brochure"]}}
    for key in (f"{other.id}/ig_automations/a.pdf", f"{t.id}/ig_automations/a.jpg"):
        bad = client.post("/api/v1/automations", headers=_auth(tenant_and_user), json={
            **base, "action_config": {"message": "Here", "documents": [{"key": key, "label": "Villas"}]}})
        assert bad.status_code == 422 and "PDF" in bad.json()["detail"]
    ok = client.post("/api/v1/automations", headers=_auth(tenant_and_user), json={
        **base, "action_config": {"message": "Here", "documents": [_doc(t.id)]}})
    assert ok.status_code == 201 and ok.json()["action_config"]["documents"][0]["label"] == "Our villas"


def test_pdf_upload_needs_the_automations_capability(client, db, monkeypatch):
    from app.models.user import UserRole
    monkeypatch.setattr("app.services.media_storage.upload_ig_automation_media",
                        lambda tid, content, ct, ext: f"{tid}/ig_automations/x.{ext}")
    monkeypatch.setattr("app.services.media_storage.get_presigned_media_url", lambda key, expires_in=3600: "https://r2/x")
    t = _tenant(db)
    url = "/api/v1/instagram/automations/media"
    pdf = {"file": ("villas.pdf", b"%PDF-1.7\n" + b"0" * 100, "application/pdf")}
    r = client.post(url, headers=_headers(db, t.id, UserRole.MANAGER), files=pdf)
    assert r.status_code == 200 and r.json()["kind"] == "file" and r.json()["key"].endswith(".pdf")
    assert r.json()["filename"] == "villas.pdf"
    assert client.post(url, headers=_headers(db, t.id, UserRole.CONCIERGE), files=pdf).status_code == 403


def test_the_links_follow_the_thank_you_when_the_automation_asks_questions_first(db, monkeypatch):
    from app.core.config import settings
    from tests import test_ig_dm_form as form

    monkeypatch.setattr(settings, "API_BASE_URL", "https://genhaip.com")
    fake = form.FakeIG()
    monkeypatch.setattr("app.services.ig_automation._adapter", lambda db, tenant_id: fake)
    monkeypatch.setattr("app.services.ig_dm_form._schedule_reminder", lambda session: None)
    monkeypatch.setattr("app.services.ig_dm_form._refresh_summary", lambda tenant_id, inquiry_id: None)
    t, g, c, _inq, r = form._world(db, form={"enabled": True, "questions": [{"key": "dates", "text": "When?"}]})
    r.action_config = {**r.action_config, "documents": [_doc(t.id)]}
    db.commit()
    form._tap(db, t, g, c, r)
    form._say(db, t, g, "12 to 14 Dec")
    code = db.query(IgTrackedLink).filter_by(rule_id=r.id).one().code
    assert fake.last_text().endswith(f"\n\nOur villas: https://genhaip.com/api/v1/l/{t.slug}/{code}")
