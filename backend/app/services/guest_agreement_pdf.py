"""The paper a guest signed in the guest app, as an A4 PDF: the frozen words, who signed, when, and the drawn signature if the
business asks for one. Made from ``guest_addon_links.indemnity`` only, so it always says exactly what the guest saw.
"""

from __future__ import annotations

import io
import re

from fastapi import HTTPException
from reportlab.graphics.shapes import Drawing, Path
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.core.tenant_tz import get_tz
from app.models.guest_addons import GuestAddonLink
from app.models.tenant import Tenant
from app.services.ops_trip_report import _safe

INK, MUTED, RULE = HexColor("#111413"), HexColor("#5C6461"), HexColor("#D9DEDC")
BODY = ParagraphStyle("b", fontName="Helvetica", fontSize=9.5, leading=13.5, textColor=INK)
HEAD = ParagraphStyle("h", parent=BODY, fontName="Helvetica-Bold", fontSize=11, leading=14, spaceBefore=9, spaceAfter=3)
TITLE = ParagraphStyle("t", parent=HEAD, fontSize=19, leading=23, spaceBefore=6, spaceAfter=8)
SMALL = ParagraphStyle("s", parent=BODY, fontSize=8, leading=11, textColor=MUTED)
# The quotes and dashes a lawyer's text is full of. Built-in Helvetica has no others.
PLAIN = str.maketrans(
    {"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2022": "-", "\u2026": "...", "\u00a0": " "}
)


def _words(text: str) -> str:
    t = str(text).translate(PLAIN)
    try:
        t.replace("\u20b9", "").replace("\u2013", "").replace("\u2014", "").replace("\u2192", "").encode("latin-1")
    except UnicodeEncodeError:
        # shortcut: English only, a signed paper must never print "?"; add a shaped font when a business writes in Hindi
        raise HTTPException(
            status_code=409, detail="A PDF is not ready for this language. You can read it here."
        ) from None
    return _safe(t).replace("\n", "<br/>")


def _signature(path: str) -> Drawing:
    """The finger path (M and L only, 350 x 150, y down) on a 70 x 30 mm drawing (y up)."""
    k = 70 * mm / 350
    d, p = (
        Drawing(70 * mm, 30 * mm),
        Path(strokeColor=INK, strokeWidth=1.3, fillColor=None, strokeLineCap=1, strokeLineJoin=1),
    )
    for op, x, y in re.findall(r"([ML])\s*([\d.]+)[ ,]+([\d.]+)", path):
        (p.moveTo if op == "M" else p.lineTo)(float(x) * k, (150 - float(y)) * k)
    d.add(p)
    return d


def render(tenant: Tenant, link: GuestAddonLink) -> bytes:
    if link.signed_at is None or not link.indemnity:
        raise HTTPException(status_code=404, detail="Nothing is signed yet.")
    d = link.indemnity
    when = link.signed_at.astimezone(get_tz(tenant))
    at = f"{when.day} {when:%B %Y}, {when:%I:%M %p}".replace(", 0", ", ")
    story = [Paragraph(_words(tenant.name), SMALL), Paragraph(_words(d.get("title") or "Indemnity"), TITLE)]
    facts = [["Guest", d["name"]], *(d.get("booking") or [])]
    table = Table(
        [[Paragraph(_words(a), SMALL), Paragraph(_words(b), BODY)] for a, b in facts], colWidths=[28 * mm, None]
    )
    table.setStyle(
        TableStyle(
            [
                ("LINEBELOW", (0, 0), (-1, -1), 0.5, RULE),
                ("LEFTPADDING", (0, 0), (0, -1), 0),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        )
    )
    story += [table, Spacer(1, 3 * mm)]
    for i, c in enumerate(d["clauses"], 1):
        story += [Paragraph(f"{i}. {_words(c['title'])}", HEAD), Paragraph(_words(c["text"]), BODY)]
    covers = d.get("covers") or 1
    end = [Spacer(1, 8 * mm)]
    if d.get("signature"):
        end.append(_signature(d["signature"]))
    end += [
        Paragraph(f"Signed by {_words(d['name'])}", HEAD),
        Paragraph(f"{at}{f', for all {covers} guests on this booking' if covers > 1 else ''}", BODY),
        Paragraph(f"Signed in the guest app. Check code of the words: {d['sha'][:16]}", SMALL),
    ]
    story.append(KeepTogether(end))
    buf = io.BytesIO()
    foot = (
        f"{tenant.name} | {d.get('title') or 'Indemnity'} | {d['name']}".translate(PLAIN)
        .encode("latin-1", "ignore")
        .decode("latin-1")
    )

    def page(canvas, doc):
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(MUTED)
        canvas.drawString(20 * mm, 11 * mm, foot[:110])
        canvas.drawRightString(A4[0] - 20 * mm, 11 * mm, f"Page {doc.page}")

    SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=18 * mm,
        bottomMargin=20 * mm,
        title=d.get("title") or "Indemnity",
    ).build(story, onFirstPage=page, onLaterPages=page)
    return buf.getvalue()
