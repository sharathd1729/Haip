"""Unit tests for Website Builder v2 AI Style Generator (website_design_ai.py & POST /website/design/generate)."""
from __future__ import annotations

from unittest.mock import MagicMock, patch

import httpx
import pytest

from app.core.url_safety import UnsafeURLError
from app.services import website_design_ai as dai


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
