"""AI Style Generator for Website Builder v2 (POST /api/v1/website/design/generate).

Supports three modes:
  * prompt    — natural-language aesthetic brief ("warm minimalist villa in Goa")
  * url       — SSRF-protected fetch (6s timeout, 2 MB cap) extracting ONLY CSS palette hexes,
                light/dark polarity, font class hints, and border-radius cues (never HTML/images/copy)
  * brand_kit — seeds from HAIP's Marketing Brand Kit

Returns 3 distinct, WCAG AA-validated `siteConfig.design` directions:
  1. Closest Match
  2. Editorial Twist
  3. Dark / Evening

Uses HAIP's metered LLM router (`website_plan`) with a deterministic, zero-network fallback when
the LLM is unavailable or fails so the editor always stays responsive.
"""

from __future__ import annotations

import logging
import re
from collections import Counter
from typing import Any, Literal
from urllib.parse import urljoin

import httpx
from pydantic import BaseModel, Field

from app.core.url_safety import MAX_REDIRECTS, UnsafeURLError, assert_public_url

log = logging.getLogger(__name__)

FETCH_TIMEOUT_SECONDS = 6.0
MAX_FETCH_BYTES = 2 * 1024 * 1024  # 2 MB cap

# ── Curated Google Fonts Allowlist (20 display, 10 body) ─────────────────────────────────────
# Keep in sync with frontend/src/site-blocks/design/tokens.ts.

DISPLAY_FONTS: dict[str, str] = {
    "fraunces": "serif",
    "cormorant": "serif",
    "playfair": "serif",
    "instrument-serif": "serif",
    "dm-serif": "serif",
    "editorial-serif": "serif",  # alias -> libre-baskerville
    "libre-baskerville": "serif",
    "bodoni-moda": "serif",
    "lora": "serif",
    "merriweather": "serif",
    "newsreader": "serif",
    "spectral": "serif",
    "cormorant-infant": "serif",
    "yeseva-one": "display",
    "marcellus": "serif",
    "syne": "display",
    "bricolage": "sans",
    "plus-jakarta": "sans",
    "space-grotesk": "sans",
    "outfit": "sans",
    "urbanist": "sans",
}
# Canonical 20 display keys (drop alias key from canonical set).
CANONICAL_DISPLAY_FONTS: tuple[str, ...] = (
    "fraunces",
    "cormorant",
    "playfair",
    "instrument-serif",
    "dm-serif",
    "libre-baskerville",
    "bodoni-moda",
    "lora",
    "merriweather",
    "newsreader",
    "spectral",
    "yeseva-one",
    "marcellus",
    "cinzel",
    "syne",
    "bricolage",
    "plus-jakarta",
    "space-grotesk",
    "outfit",
    "urbanist",
)
DISPLAY_FONT_CLASSES: dict[str, str] = {
    "fraunces": "serif",
    "cormorant": "serif",
    "playfair": "serif",
    "instrument-serif": "serif",
    "dm-serif": "serif",
    "libre-baskerville": "serif",
    "bodoni-moda": "serif",
    "lora": "serif",
    "merriweather": "serif",
    "newsreader": "serif",
    "spectral": "serif",
    "yeseva-one": "display",
    "marcellus": "serif",
    "cinzel": "serif",
    "syne": "display",
    "bricolage": "sans",
    "plus-jakarta": "sans",
    "space-grotesk": "sans",
    "outfit": "sans",
    "urbanist": "sans",
}

CANONICAL_BODY_FONTS: tuple[str, ...] = (
    "inter",
    "dm-sans",
    "figtree",
    "manrope",
    "karla",
    "source-sans",
    "work-sans",
    "plus-jakarta-body",
    "lato",
    "ibm-plex-sans",
)

HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
RADIUS_RE = re.compile(r"border-radius\s*:\s*([^;}\n]+)", re.IGNORECASE)
BG_RE = re.compile(r"background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,6})\b", re.IGNORECASE)
STYLE_BLOCK_RE = re.compile(r"<style[^>]*>(.*?)</style>", re.IGNORECASE | re.DOTALL)
META_THEME_RE = re.compile(
    r'<meta[^>]+name=["\']theme-color["\'][^>]+content=["\'](#[0-9a-fA-F]{3,6})["\']',
    re.IGNORECASE,
)


def normalize_hex(raw: str, fallback: str = "#181816") -> str:
    s = (raw or "").strip()
    if not re.fullmatch(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})", s):
        return fallback.upper()
    if len(s) == 4:
        return f"#{s[1]}{s[1]}{s[2]}{s[2]}{s[3]}{s[3]}".upper()
    return s.upper()


def relative_luminance(hex_color: str) -> float:
    h = normalize_hex(hex_color).lstrip("#")

    def ch(i: int) -> float:
        c = int(h[i : i + 2], 16) / 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4)


def contrast_ratio(a: str, b: str) -> float:
    hi, lo = sorted((relative_luminance(a), relative_luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def mix_hex(a: str, b: str, ratio_a: float) -> str:
    ah = normalize_hex(a).lstrip("#")
    bh = normalize_hex(b).lstrip("#")
    t = max(0.0, min(1.0, ratio_a))
    return "#" + "".join(
        f"{round(int(ah[i : i + 2], 16) * t + int(bh[i : i + 2], 16) * (1 - t)):02X}" for i in (0, 2, 4)
    )


def ensure_contrast(fg: str, backgrounds: list[str], min_ratio: float = 4.5) -> str:
    """Nudge fg toward pure black or pure white until it satisfies min_ratio on every background."""
    base = normalize_hex(fg)
    if all(contrast_ratio(base, bg) >= min_ratio for bg in backgrounds):
        return base
    # Pick target pole based on average luminance of backgrounds.
    avg_lum = sum(relative_luminance(bg) for bg in backgrounds) / max(len(backgrounds), 1)
    target = "#0B0B0A" if avg_lum > 0.42 else "#FFFFFF"
    for step in range(1, 21):
        candidate = mix_hex(target, base, step / 20.0)
        if all(contrast_ratio(candidate, bg) >= min_ratio for bg in backgrounds):
            return candidate
    return target


def pick_on_accent(accent: str) -> str:
    a = normalize_hex(accent, "#244A3C")
    best = "#FFFFFF" if contrast_ratio("#FFFFFF", a) >= contrast_ratio("#0E0E0D", a) else "#0E0E0D"
    return best


def snap_display_font(raw: str | None, fallback: str = "fraunces") -> str:
    val = (raw or "").strip().lower().replace(" ", "-").replace("_", "-")
    if val in CANONICAL_DISPLAY_FONTS:
        return val
    # Fuzzy keyword snapping into the curated allowlist.
    for key in CANONICAL_DISPLAY_FONTS:
        if key in val or val in key:
            return key
    if any(w in val for w in ("display", "bold", "modern", "grotesk", "sans", "geometric")):
        return "bricolage"
    if any(w in val for w in ("luxury", "classic", "editorial", "elegant", "serif")):
        return "cormorant"
    if any(w in val for w in ("heritage", "vintage", "royal", "traditional")):
        return "playfair"
    return fallback if fallback in CANONICAL_DISPLAY_FONTS else "fraunces"


def snap_body_font(raw: str | None, fallback: str = "figtree") -> str:
    val = (raw or "").strip().lower().replace(" ", "-").replace("_", "-")
    if val in CANONICAL_BODY_FONTS:
        return val
    for key in CANONICAL_BODY_FONTS:
        if key in val or val in key:
            return key
    if "plex" in val:
        return "ibm-plex-sans"
    if "jakarta" in val:
        return "plus-jakarta-body"
    if "source" in val:
        return "source-sans"
    if "work" in val:
        return "work-sans"
    if "dm" in val:
        return "dm-sans"
    return fallback if fallback in CANONICAL_BODY_FONTS else "figtree"


def _snap_enum(raw: Any, allowed: tuple[str, ...], fallback: str) -> str:
    s = str(raw or "").strip().lower()
    return s if s in allowed else fallback


def validate_design_tokens(raw: dict[str, Any]) -> dict[str, Any]:
    """Deterministic WCAG AA validator & normalizer for a generated `siteConfig.design` direction."""
    mode = _snap_enum(raw.get("mode"), ("light", "dark"), "light")
    default_bg = "#101210" if mode == "dark" else "#FAF9F6"
    default_surface = "#191B18" if mode == "dark" else "#FFFFFF"
    default_ink = "#F4F2ED" if mode == "dark" else "#181816"
    default_accent = "#C8A96B" if mode == "dark" else "#244A3C"

    bg = normalize_hex(str(raw.get("bg") or default_bg), default_bg)
    surface = normalize_hex(str(raw.get("surface") or default_surface), default_surface)
    raw_ink = normalize_hex(str(raw.get("ink") or default_ink), default_ink)
    raw_accent = normalize_hex(str(raw.get("accent") or default_accent), default_accent)

    # Guarantee textPrimary (ink) >= 4.5:1 on BOTH bg and surface.
    ink = ensure_contrast(raw_ink, [bg, surface], min_ratio=4.5)
    # Derive & guarantee textMuted >= 4.5:1 on BOTH bg and surface.
    muted = ensure_contrast(mix_hex(ink, bg, 0.68), [bg, surface], min_ratio=4.5)
    # Auto-solve onAccent against accent.
    on_accent = pick_on_accent(raw_accent)

    return {
        "mode": mode,
        "bg": bg,
        "surface": surface,
        "ink": ink,
        "textPrimary": ink,
        "textMuted": muted,
        "accent": raw_accent,
        "onAccent": on_accent,
        "fontDisplay": snap_display_font(raw.get("fontDisplay")),
        "fontBody": snap_body_font(raw.get("fontBody")),
        "radius": _snap_enum(raw.get("radius"), ("sharp", "soft", "pill"), "soft"),
        "spacing": _snap_enum(raw.get("spacing"), ("compact", "balanced", "spacious"), "balanced"),
        "headerStyle": _snap_enum(raw.get("headerStyle"), ("overlay", "solid", "minimal"), "overlay"),
        "enforceGuestConsent": True,
        "contrast": {
            "inkOnBg": round(contrast_ratio(ink, bg), 2),
            "inkOnSurface": round(contrast_ratio(ink, surface), 2),
            "mutedOnBg": round(contrast_ratio(muted, bg), 2),
            "onAccentRatio": round(contrast_ratio(on_accent, raw_accent), 2),
        },
    }


# ── Safe SSRF-Protected URL Style Cue Extractor (no HTML/images/copy stored) ─────────────────


def _is_neutral_hex(h: str) -> bool:
    c = normalize_hex(h).lstrip("#")
    r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
    return max(r, g, b) - min(r, g, b) < 18


def extract_style_cues(raw_text: str) -> dict[str, Any]:
    """Extract ONLY abstract design cues from HTML/CSS bytes: palette hexes, polarity, font class, radius."""
    css_chunks = STYLE_BLOCK_RE.findall(raw_text)
    meta_colors = [normalize_hex(m) for m in META_THEME_RE.findall(raw_text)]
    css_text = "\n".join(css_chunks)

    # Fallback: scan inline style declarations only (never text copy).
    if len(css_text) < 40:
        css_text = " ".join(re.findall(r'style=["\']([^"\']{1,400})["\']', raw_text, re.IGNORECASE))

    all_hex = [normalize_hex(h) for h in HEX_RE.findall(css_text)] + meta_colors
    freq = Counter(all_hex)
    chromatic = [h for h, _ in freq.most_common(24) if not _is_neutral_hex(h)]
    neutrals = [h for h, _ in freq.most_common(24) if _is_neutral_hex(h)]

    bg_hits = [normalize_hex(h) for h in BG_RE.findall(css_text)]
    if bg_hits:
        avg_bg_lum = sum(relative_luminance(h) for h in bg_hits[:10]) / min(len(bg_hits), 10)
        polarity: Literal["light", "dark"] = "dark" if avg_bg_lum < 0.25 else "light"
    else:
        polarity = "light"

    # Font class cue (strictly serif | sans | display).
    font_lower = css_text.lower()
    if any(
        k in font_lower for k in ("playfair", "cormorant", "garamond", "baskerville", "fraunces", "serif", "bodoni")
    ):
        font_class = "serif"
    elif any(k in font_lower for k in ("syne", "display", "cinzel", "yeseva")):
        font_class = "display"
    else:
        font_class = "sans"

    # Border radius cue.
    px_vals: list[float] = []
    for raw_r in RADIUS_RE.findall(css_text)[:60]:
        for m in re.findall(r"(\d+(?:\.\d+)?)\s*(px|rem)", raw_r.lower()):
            num = float(m[0])
            px_vals.append(num * 16.0 if m[1] == "rem" else num)
    if px_vals:
        med = sorted(px_vals)[len(px_vals) // 2]
        radius_cue = "sharp" if med <= 3 else ("pill" if med >= 20 else "soft")
    else:
        radius_cue = "soft"

    return {
        "paletteHexes": chromatic[:6],
        "neutralHexes": neutrals[:4],
        "polarity": polarity,
        "fontClass": font_class,
        "radiusCue": radius_cue,
    }


def fetch_url_style_cues(url: str) -> tuple[dict[str, Any] | None, str | None]:
    """SSRF-protected streaming GET (6s timeout, 2MB cap, public IPs only on every hop).
    Returns (cues_or_none, warning_or_none)."""
    clean_url = (url or "").strip()
    if not clean_url:
        return None, "Please enter a valid URL."
    if not re.match(r"^https?://", clean_url, re.IGNORECASE):
        clean_url = "https://" + clean_url

    current = clean_url
    try:
        with httpx.Client(timeout=FETCH_TIMEOUT_SECONDS, follow_redirects=False) as client:
            for _ in range(MAX_REDIRECTS + 1):
                assert_public_url(current)
                with client.stream(
                    "GET",
                    current,
                    headers={"User-Agent": "HAIP-DesignCueReader/1.0 (+https://genhaip.com)"},
                ) as resp:
                    if 300 <= resp.status_code < 400 and resp.headers.get("location"):
                        current = urljoin(current, resp.headers["location"])
                        continue
                    if resp.status_code >= 400:
                        return None, f"Site returned HTTP {resp.status_code}; generated inspired alternatives instead."
                    chunks: list[bytes] = []
                    total = 0
                    for chunk in resp.iter_bytes():
                        total += len(chunk)
                        if total > MAX_FETCH_BYTES:
                            chunks.append(chunk[: max(0, MAX_FETCH_BYTES - (total - len(chunk)))])
                            break
                        chunks.append(chunk)
                    raw_text = b"".join(chunks).decode("utf-8", errors="ignore")
                    return extract_style_cues(raw_text), None
        raise UnsafeURLError("Too many redirects.")
    except UnsafeURLError:
        raise
    except httpx.TimeoutException:
        return None, "Site timed out after 6 seconds; generated fallback directions."
    except Exception as exc:  # noqa: BLE001 -- graceful degradation on blocked scraping
        log.warning("design_url_fetch_failed", error=type(exc).__name__)
        return None, "Reference site blocked automated reading; generated fallback directions."


# ── Deterministic Direction Builder (used directly or as fallback when LLM is unavailable) ───


def _prompt_hue_defaults(prompt: str) -> tuple[str, str, str, str, str, str]:
    p = (prompt or "").lower()
    if any(w in p for w in ("desert", "terracotta", "rajasthan", "clay", "ochre", "warm", "sand")):
        return ("#9E4B2E", "#F8F2EA", "#FFFFFF", "#251C17", "cormorant", "dm-sans")
    if any(w in p for w in ("ocean", "coast", "goa", "sea", "blue", "beach", "indigo", "mediterranean")):
        return ("#1C5D7A", "#F4F7F8", "#FFFFFF", "#15212B", "instrument-serif", "inter")
    if any(w in p for w in ("forest", "jungle", "coorg", "green", "coffee", "estate", "nature", "botanical")):
        return ("#244A3C", "#F6F4EE", "#FFFFFF", "#18201B", "fraunces", "figtree")
    if any(w in p for w in ("minimal", "modern", "architect", "concrete", "mono", "japanese", "zen")):
        return ("#2E2E2B", "#F5F4F1", "#FFFFFF", "#141413", "bricolage", "inter")
    if any(w in p for w in ("luxury", "royal", "gold", "heritage", "palace", "boutique")):
        return ("#7A5C2E", "#F9F6F0", "#FFFFFF", "#1D1915", "playfair", "manrope")
    return ("#2F5D46", "#FAF9F6", "#FFFFFF", "#181816", "fraunces", "figtree")


def _build_deterministic_directions(
    mode: str,
    prompt: str = "",
    cues: dict[str, Any] | None = None,
    brand_kit: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    base_accent, base_bg, base_surface, base_ink, disp, body = _prompt_hue_defaults(prompt)
    base_mode: Literal["light", "dark"] = "light"
    radius = "soft"

    if mode == "brand_kit" and brand_kit:
        if brand_kit.get("primary"):
            base_accent = normalize_hex(str(brand_kit["primary"]), base_accent)
        if brand_kit.get("font") == "sans":
            disp, body = "bricolage", "dm-sans"
        elif brand_kit.get("font") == "serif":
            disp, body = "fraunces", "figtree"
    elif mode == "url" and cues:
        if cues.get("paletteHexes"):
            base_accent = cues["paletteHexes"][0]
        base_mode = cues.get("polarity", "light")
        if base_mode == "dark":
            base_bg, base_surface, base_ink = "#111210", "#1B1C19", "#F4F2ED"
        radius = cues.get("radiusCue", "soft")
        fc = cues.get("fontClass", "serif")
        if fc == "sans":
            disp, body = "bricolage", "inter"
        elif fc == "display":
            disp, body = "syne", "dm-sans"
        else:
            disp, body = "cormorant", "manrope"

    # Secondary accent for Editorial Twist (mix gently for warmth/contrast).
    twist_accent = normalize_hex(
        (cues.get("paletteHexes") or [None, None])[1]
        if cues and len(cues.get("paletteHexes") or []) > 1
        else mix_hex(base_accent, "#A8641C", 0.55)
    )
    evening_accent = ensure_contrast(mix_hex(base_accent, "#E8D2A2", 0.45), "#101211", min_ratio=3.5)

    closest = {
        "id": "closest-match",
        "label": "Closest Match",
        "rationale": "Faithfully reflects your selected cues with balanced contrast and clean hospitality typography.",
        "design": validate_design_tokens(
            {
                "mode": base_mode,
                "bg": base_bg,
                "surface": base_surface,
                "ink": base_ink,
                "accent": base_accent,
                "fontDisplay": disp,
                "fontBody": body,
                "radius": radius,
                "spacing": "balanced",
                "headerStyle": "overlay" if base_mode == "dark" else "solid",
            }
        ),
    }
    editorial = {
        "id": "editorial-twist",
        "label": "Editorial Twist",
        "rationale": "Generous magazine-style whitespace, high-contrast serif pairing, and refined sharp framing.",
        "design": validate_design_tokens(
            {
                "mode": "light",
                "bg": "#F7F4EE",
                "surface": "#FFFFFF",
                "ink": "#1A1917",
                "accent": twist_accent,
                "fontDisplay": "instrument-serif" if disp != "instrument-serif" else "bodoni-moda",
                "fontBody": "source-sans",
                "radius": "sharp",
                "spacing": "spacious",
                "headerStyle": "minimal",
            }
        ),
    }
    evening = {
        "id": "dark-evening",
        "label": "Dark / Evening",
        "rationale": "Atmospheric evening canvas with luminous ink contrast and warm lifted accent tones.",
        "design": validate_design_tokens(
            {
                "mode": "dark",
                "bg": "#101211",
                "surface": "#191C1A",
                "ink": "#F3F0EA",
                "accent": evening_accent,
                "fontDisplay": "cormorant" if disp != "cormorant" else "playfair",
                "fontBody": "manrope",
                "radius": "soft",
                "spacing": "spacious",
                "headerStyle": "overlay",
            }
        ),
    }
    return [closest, editorial, evening]


class _DirectionOut(BaseModel):
    label: str = Field(..., description="One of: Closest Match, Editorial Twist, Dark / Evening")
    rationale: str = Field(..., max_length=200)
    mode: Literal["light", "dark"]
    bg: str = Field(..., description="Hex #RRGGBB")
    surface: str = Field(..., description="Hex #RRGGBB")
    ink: str = Field(..., description="Hex #RRGGBB")
    accent: str = Field(..., description="Hex #RRGGBB")
    fontDisplay: str = Field(..., description=f"One of: {', '.join(CANONICAL_DISPLAY_FONTS)}")
    fontBody: str = Field(..., description=f"One of: {', '.join(CANONICAL_BODY_FONTS)}")
    radius: Literal["sharp", "soft", "pill"]
    spacing: Literal["compact", "balanced", "spacious"]
    headerStyle: Literal["overlay", "solid", "minimal"]


class _StyleSetOut(BaseModel):
    directions: list[_DirectionOut] = Field(..., min_length=3, max_length=3)


def _try_llm_directions(
    mode: str,
    prompt: str,
    cues: dict[str, Any] | None,
    brand_kit: dict[str, Any] | None,
) -> list[dict[str, Any]] | None:
    """Optional structured LLM call via HAIP's metered router. Returns None on any error."""
    try:
        from app.adapters.llm import get_llm

        llm = get_llm("website_plan")
        system = (
            "You are a luxury hospitality brand art director. Return exactly 3 distinct website design token "
            "directions via the tool: 'Closest Match', 'Editorial Twist', and 'Dark / Evening'. "
            f"fontDisplay MUST be one of: {', '.join(CANONICAL_DISPLAY_FONTS)}. "
            f"fontBody MUST be one of: {', '.join(CANONICAL_BODY_FONTS)}. "
            "Return only hex colors (#RRGGBB), never copy or HTML."
        )
        user_payload = {
            "mode": mode,
            "prompt": (prompt or "")[:600],
            "url_cues": cues,
            "brand_kit": {k: brand_kit.get(k) for k in ("primary", "accent", "font")} if brand_kit else None,
        }
        tool = {
            "name": "return_style_directions",
            "description": "Return 3 distinct siteConfig.design directions.",
            "input_schema": _StyleSetOut.model_json_schema(),
        }
        import json

        res = llm.complete(
            system=system,
            messages=[{"role": "user", "content": json.dumps(user_payload)}],
            tools=[tool],
            tool_choice={"type": "tool", "name": "return_style_directions"},
            max_tokens=900,
        )
        raw_input = None
        if hasattr(res, "tool_calls") and res.tool_calls:
            raw_input = res.tool_calls[0].get("input") or res.tool_calls[0].get("arguments")
        elif isinstance(res, dict) and res.get("tool_calls"):
            tc = res["tool_calls"][0]
            raw_input = tc.get("input") or tc.get("arguments")
        if not isinstance(raw_input, dict):
            return None
        parsed = _StyleSetOut.model_validate(raw_input)
        out = []
        for idx, d in enumerate(parsed.directions):
            slug_id = re.sub(r"[^a-z0-9]+", "-", d.label.lower()).strip("-") or f"direction-{idx + 1}"
            out.append(
                {
                    "id": slug_id,
                    "label": d.label,
                    "rationale": d.rationale,
                    "design": validate_design_tokens(d.model_dump()),
                }
            )
        return out
    except Exception as exc:  # noqa: BLE001 -- graceful deterministic fallback
        log.info("design_ai_llm_fallback", reason=type(exc).__name__)
        return None


def generate_styles(
    *,
    mode: Literal["prompt", "url", "brand_kit"],
    prompt: str | None = None,
    url: str | None = None,
    brand_kit: dict[str, Any] | None = None,
    use_llm: bool = True,
) -> dict[str, Any]:
    """Generate 3 distinct WCAG-AA validated siteConfig.design directions."""
    cues: dict[str, Any] | None = None
    warning: str | None = None

    if mode == "url":
        cues, warning = fetch_url_style_cues(url or "")

    directions = _try_llm_directions(mode, prompt or "", cues, brand_kit) if use_llm else None
    source = "llm" if directions else "heuristic"
    if not directions:
        directions = _build_deterministic_directions(mode, prompt or "", cues, brand_kit)

    return {
        "mode": mode,
        "source": source,
        "cues": cues,
        "warning": warning,
        "directions": directions,
        "allowlist": {
            "display": list(CANONICAL_DISPLAY_FONTS),
            "body": list(CANONICAL_BODY_FONTS),
        },
    }
