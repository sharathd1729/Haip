"""Unit tests for Website Builder v2 AI Style Generator (website_design_ai.py & POST /website/design/generate)."""
from __future__ import annotations

from unittest.mock import MagicMock, patch

import httpx
import pytest

from app.core.url_safety import UnsafeURLError
from app.services import website_design_ai as dai
from tests.website_fixtures import wsite  # noqa: F401


# ── SSRF Protection ──────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("bad_url", [
    "http://127.0.0.1/style",
    "http://localhost:8000/",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/internal",
    "http://192.168.1.10/admin",
    "file:///etc/passwd",
    "ftp://example.com/theme.css",
])
def test_ssrf_blocks_private_loopback_and_non_http_urls(bad_url):
    with pytest.raises(UnsafeURLError):
        dai.fetch_url_style_cues(bad_url)


def test_ssrf_blocks_redirect_to_private_ip():
    hop1 = MagicMock()
    hop1.__enter__.return_value = hop1
    hop1.__exit__.return_value = False
    hop1.status_code = 302
    hop1.headers = {"location": "http://127.0.0.1/secret"}

    fake_client = MagicMock()
    fake_client.__enter__.return_value = fake_client
    fake_client.__exit__.return_value = False
    fake_client.stream.return_value = hop1

    def fake_assert(url: str, **kwargs):
        if "127.0.0.1" in url:
            raise UnsafeURLError("private address blocked")

    with patch.object(dai, "assert_public_url", side_effect=fake_assert), \
         patch.object(dai.httpx, "Client", return_value=fake_client):
        with pytest.raises(UnsafeURLError):
            dai.fetch_url_style_cues("https://public-example.com/")


def test_url_extractor_returns_cues_only_never_html_or_copy():
    html = """
    <html>
      <head>
        <meta name="theme-color" content="#2E5A4C">
        <style>
          body { background: #141615; color: #F2EFEA; font-family: "Playfair Display", serif; }
          .btn { background-color: #B87333; border-radius: 0px; }
          .card { border-radius: 2px; }
        </style>
      </head>
      <body>
        <h1>SECRET COPY MUST NEVER APPEAR</h1>
        <img src="https://cdn.example.com/photo.jpg" alt="hidden" />
      </body>
    </html>
    """
    cues = dai.extract_style_cues(html)
    serialized = str(cues)
    assert "SECRET COPY" not in serialized
    assert "<h1" not in serialized
    assert "photo.jpg" not in serialized
    assert cues["polarity"] == "dark"
    assert cues["fontClass"] == "serif"
    assert cues["radiusCue"] == "sharp"
    assert "#B87333" in cues["paletteHexes"] or "#2E5A4C" in cues["paletteHexes"]


def test_url_fetch_graceful_fallback_on_403_and_timeout():
    resp_403 = MagicMock()
    resp_403.__enter__.return_value = resp_403
    resp_403.__exit__.return_value = False
    resp_403.status_code = 403
    resp_403.headers = {}

    client_403 = MagicMock()
    client_403.__enter__.return_value = client_403
    client_403.__exit__.return_value = False
    client_403.stream.return_value = resp_403

    with patch.object(dai, "assert_public_url"), patch.object(dai.httpx, "Client", return_value=client_403):
        cues, warning = dai.fetch_url_style_cues("https://blocked.example.com")
        assert cues is None and "403" in (warning or "")

    client_timeout = MagicMock()
    client_timeout.__enter__.return_value = client_timeout
    client_timeout.__exit__.return_value = False
    client_timeout.stream.side_effect = httpx.TimeoutException("timeout")

    with patch.object(dai, "assert_public_url"), patch.object(dai.httpx, "Client", return_value=client_timeout):
        cues, warning = dai.fetch_url_style_cues("https://slow.example.com")
        assert cues is None and "timed out" in (warning or "").lower()


def test_url_fetch_caps_bytes_at_2mb():
    big_chunk = b"<style>body{background:#FAF9F6;color:#111;}</style>" + b"A" * (dai.MAX_FETCH_BYTES + 500_000)
    resp = MagicMock()
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    resp.status_code = 200
    resp.headers = {}
    resp.iter_bytes.return_value = [big_chunk]

    fake_client = MagicMock()
    fake_client.__enter__.return_value = fake_client
    fake_client.__exit__.return_value = False
    fake_client.stream.return_value = resp

    with patch.object(dai, "assert_public_url"), patch.object(dai.httpx, "Client", return_value=fake_client):
        cues, warning = dai.fetch_url_style_cues("https://large.example.com")
        assert warning is None
        assert cues is not None and cues["polarity"] == "light"


# ── WCAG AA Contrast Auto-Correction ─────────────────────────────────────────────────────────

def test_wcag_validator_auto_corrects_low_contrast_ink_muted_and_on_accent():
    result = dai.validate_design_tokens({
        "mode": "light",
        "bg": "#FFFFFF",
        "surface": "#F7F7F7",
        "ink": "#CCCCCC",      # intentionally unreadable
        "accent": "#F4D03F",   # bright yellow needs dark onAccent
        "fontDisplay": "fraunces",
        "fontBody": "inter",
        "radius": "soft",
        "spacing": "balanced",
        "headerStyle": "solid",
    })
    assert dai.contrast_ratio(result["textPrimary"], result["bg"]) >= 4.5
    assert dai.contrast_ratio(result["textPrimary"], result["surface"]) >= 4.5
    assert dai.contrast_ratio(result["textMuted"], result["bg"]) >= 4.5
    assert dai.contrast_ratio(result["textMuted"], result["surface"]) >= 4.5
    assert result["onAccent"] == "#0E0E0D"
    assert dai.contrast_ratio(result["onAccent"], result["accent"]) >= 4.5


def test_wcag_validator_handles_dark_mode_poor_ink():
    result = dai.validate_design_tokens({
        "mode": "dark",
        "bg": "#111211",
        "surface": "#1B1D1B",
        "ink": "#2B2D2B",      # unreadable dark-on-dark
        "accent": "#244A3C",
    })
    assert dai.contrast_ratio(result["textPrimary"], result["bg"]) >= 4.5
    assert dai.contrast_ratio(result["textMuted"], result["bg"]) >= 4.5
    assert result["onAccent"] == "#FFFFFF"


# ── Font Allowlist Snapping ──────────────────────────────────────────────────────────────────

def test_font_allowlist_counts_and_snapping():
    assert len(dai.CANONICAL_DISPLAY_FONTS) == 20
    assert len(dai.CANONICAL_BODY_FONTS) == 10
    assert dai.snap_display_font("Comic Sans MS") in dai.CANONICAL_DISPLAY_FONTS
    assert dai.snap_display_font("editorial serif") in dai.CANONICAL_DISPLAY_FONTS
    assert dai.snap_display_font("Cormorant Garamond") == "cormorant"
    assert dai.snap_body_font("Times New Roman") in dai.CANONICAL_BODY_FONTS
    assert dai.snap_body_font("IBM Plex Sans") == "ibm-plex-sans"


# ── Generation Modes ─────────────────────────────────────────────────────────────────────────

def test_generate_styles_returns_three_distinct_directions_for_all_modes():
    for mode, kwargs in [
        ("prompt", {"prompt": "Warm minimalist desert villa with terracotta accents"}),
        ("brand_kit", {"brand_kit": {"primary": "#2F5D46", "accent": "#B87333", "font": "serif"}}),
    ]:
        out = dai.generate_styles(mode=mode, use_llm=False, **kwargs)
        labels = [d["label"] for d in out["directions"]]
        assert labels == ["Closest Match", "Editorial Twist", "Dark / Evening"]
        for d in out["directions"]:
            design = d["design"]
            assert design["fontDisplay"] in dai.CANONICAL_DISPLAY_FONTS
            assert design["fontBody"] in dai.CANONICAL_BODY_FONTS
            assert dai.contrast_ratio(design["textPrimary"], design["bg"]) >= 4.5
            assert dai.contrast_ratio(design["textMuted"], design["bg"]) >= 4.5
            assert dai.contrast_ratio(design["onAccent"], design["accent"]) >= 4.5


# ── Async Celery Job + Polling + Tenant Isolation ────────────────────────────────────────────

def test_design_generate_endpoint_queues_async_job_and_enforces_tenant_isolation(client, db, wsite):  # noqa: F811
    from app.workers.tasks import website_design as design_tasks

    with patch.object(design_tasks.generate_styles_task, "delay") as mock_delay, \
         patch.object(dai, "generate_styles") as mock_sync:
        r = client.post(
            "/api/v1/website/design/generate",
            json={"mode": "prompt", "prompt": "Quiet coastal minimalism"},
            headers=wsite["owner_h"],
        )
        assert r.status_code == 202, r.text
        data = r.json()
        assert data["status"] == "pending" and data["job_id"]
        mock_delay.assert_called_once()
        mock_sync.assert_not_called()  # NEVER blocks HTTP worker

    job_id = data["job_id"]
    poll = client.get(f"/api/v1/website/design/generate/{job_id}", headers=wsite["owner_h"])
    assert poll.status_code == 200 and poll.json()["status"] == "pending"

    # Run worker task directly and verify polling returns ready + directions
    with patch("app.adapters.llm.get_llm", side_effect=RuntimeError("no AI in tests")):
        design_tasks.generate_styles_task(job_id, wsite["tenant"].id, "brand_kit", None, None, {"primary": "#145441"})
    done = client.get(f"/api/v1/website/design/generate/{job_id}", headers=wsite["owner_h"])
    assert done.status_code == 200
    assert done.json()["status"] == "ready"
    assert len(done.json()["result"]["directions"]) == 3

    # Cross-tenant job lookup is strictly blocked (404)
    assert design_tasks.get_job("other-tenant-id", job_id) is None


def test_public_site_meta_returns_tenant_id_matching_revalidate_tags(client, db, wsite):  # noqa: F811
    from app.services import website_revalidate as rev
    from tests.website_fixtures import host_of, publish_live

    publish_live(client, wsite)
    host = host_of(wsite)
    r = client.get(f"/api/v1/public/sites/{host}/meta")
    assert r.status_code == 200, r.text
    meta = r.json()
    assert meta["tenant_id"] == wsite["tenant"].id
    assert meta["host"] == host

    tags = rev.build_tags(domains=[host], tenant_id=meta["tenant_id"], scope="all")
    assert tags == [
        f"site:{host}",
        f"tenant:{wsite['tenant'].id}:media",
        f"tenant:{wsite['tenant'].id}:rates",
        f"tenant:{wsite['tenant'].id}:reviews",
    ]


def test_the_style_job_really_uses_the_ai_answer(monkeypatch):
    """27 Dec 2026: the coroutine was never awaited, so every client got the built-in presets and the job still said ready."""
    direction = {"label": "Closest Match", "rationale": "Calm. " * 60, "mode": "light", "bg": "#FAF8F3", "surface": "#FFFFFF",
                 "ink": "#1B1B18", "accent": "#145441", "fontDisplay": "fraunces", "fontBody": "figtree", "radius": "soft",
                 "spacing": "balanced", "headerStyle": "solid"}
    answer = {"directions": [{**direction, "label": n} for n in ("Closest Match", "Editorial Twist", "Dark / Evening")]}
    seen = []

    class Adapter:
        provider = "gemini"

        async def complete(self, *, system_prompt, user_message, max_tokens, tools):
            assert "$ref" not in str(tools)      # Gemini answers 400 to it
            seen.append(tools[0]["name"])
            return {"tool_use": answer}

    def fake_llm(task, tenant_id=None):
        assert (task, tenant_id) == ("website_plan", "t1")      # calls without a workspace are blocked
        return Adapter()

    monkeypatch.setattr("app.adapters.llm.get_llm", fake_llm)
    out = dai.generate_styles(mode="prompt", prompt="calm villa", tenant_id="t1")
    assert out["source"] == "llm" and len(out["directions"]) == 3 and seen == ["return_style_directions"]

    monkeypatch.setattr("app.adapters.llm.get_llm", lambda *a, **k: 1 / 0)
    assert dai.generate_styles(mode="prompt", prompt="calm villa", tenant_id="t1")["source"] == "heuristic"


def test_an_unreachable_reference_site_still_gives_styles():
    """The log line itself raised TypeError, so a refused connection failed the whole job."""
    client = MagicMock()
    client.__enter__.return_value = client
    client.get.side_effect = client.stream.side_effect = dai.httpx.ConnectError("refused")
    with patch.object(dai, "assert_public_url"), patch.object(dai.httpx, "Client", return_value=client):
        out = dai.generate_styles(mode="url", url="https://example.com", use_llm=False)
    assert out["warning"] and len(out["directions"]) == 3
