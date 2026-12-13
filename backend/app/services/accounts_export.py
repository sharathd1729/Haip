"""Accounts › Download for accountant: one Excel file per month, a sheet each for the P&L, bookings, expenses and GST.

It only lays out what accounts_pnl returns (period / expenses / gst): no number is worked out here.
"""

from __future__ import annotations

import io
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy.orm import Session

from app.models.tenant import Tenant
from app.services import accounts_pnl

_MONEY = "#,##,##0.00;[Red]-#,##,##0.00"  # Indian grouping (lakh, crore)
_HEAD = Font(bold=True, color="FFFFFF")
_FILL = PatternFill("solid", fgColor="145441")
_BAND = PatternFill("solid", fgColor="F1ECE2")
BASIS_WORDS = {
    "check_in": "month of check-in",
    "nights": "each night in its own month",
    "payment": "the day the money came in",
}


def _sheet(wb: Workbook, title: str, headers: list[str], rows: list[list], widths: list[int], money_cols: set[int]):
    ws = wb.create_sheet(title)
    ws.append(headers)
    for c in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=c)
        cell.font, cell.fill = _HEAD, _FILL
        cell.alignment = Alignment(horizontal="right" if c - 1 in money_cols else "left")
    for r in rows:
        ws.append(r)
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            if cell.column - 1 in money_cols and isinstance(cell.value, (int, float)):
                cell.number_format = _MONEY
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = w
    ws.freeze_panes = "A2"
    return ws


def build(db: Session, tenant: Tenant, month: str | None, today: date) -> tuple[str, bytes]:
    p = accounts_pnl.period(db, tenant, month, today)
    ex = accounts_pnl.expenses(db, tenant, p["month"], today)
    g = accounts_pnl.gst(db, tenant, p["month"], today)
    name = (tenant.brand_name or tenant.name or "business").strip()
    wb = Workbook()
    wb.remove(wb.active)

    basis = BASIS_WORDS.get(p["settings"]["basis"], p["settings"]["basis"])
    ws = _sheet(
        wb,
        "Profit and loss",
        ["Line", "Amount (Rs)", "% of net revenue"],
        [[r["label"], r.get("amount"), r.get("pct")] for r in p["statement"]],
        [44, 18, 18],
        {1},
    )
    for i, r in enumerate(p["statement"], start=2):
        if r["kind"] in ("group", "total", "result"):
            ws.cell(row=i, column=1).font = Font(bold=True)
            ws.cell(row=i, column=2).font = Font(bold=r["kind"] != "group")
        if r["kind"] == "result":
            for c in (1, 2, 3):
                ws.cell(row=i, column=c).fill = _BAND
    ws.append([])
    ws.append([f"{name}, {p['from']} to {p['to']}. Bookings count by {basis}. Amounts include GST unless said."])
    ws.append(["Estimated lines are the owner's percentages, not invoices from the channel."])
    if p["settings"]["claims_itc"]:
        ws.append(["GST on bills is claimed back, so bills count without it."])

    _sheet(
        wb,
        "Bookings",
        [
            "Guest",
            "Unit",
            "Check-in",
            "Check-out",
            "Channel",
            "Invoice",
            "GST %",
            "Part counted",
            "Revenue",
            "GST",
            "Net revenue",
            "Bills",
            "Fees (est.)",
            "Profit",
            "Margin %",
            "Share of overheads",
            "After overheads",
        ],
        [
            [
                b["guest"],
                b["unit"],
                b["check_in"],
                b["check_out"],
                b["channel"],
                b["invoice"] or "",
                b["gst_percent"],
                b["share"] if b["share"] is not None else 1,
                b["revenue"],
                b["gst"],
                b["net"],
                b["bills"],
                b["fees"],
                b["profit"],
                b["margin_pct"],
                b["overhead_share"],
                b["after_overheads"],
            ]
            for b in p["bookings"]
        ],
        [22, 16, 12, 12, 12, 18, 8, 12, 14, 12, 14, 12, 12, 14, 10, 16, 16],
        {8, 9, 10, 11, 12, 13, 15, 16},
    )

    rows = [
        [
            e["label"],
            e["category_label"],
            e["unit"] or "Whole business",
            "Monthly" if e["repeats"] == "monthly" else e["spent_on"],
            e["gst_amount"],
            e["amount"],
            e["vendor"] or "",
            e["note"] or "",
        ]
        for e in ex["overheads"]
    ]
    if ex["meta_ads"]:
        rows.append(
            [
                "Meta ads (read from Meta)",
                "Marketing",
                "Whole business",
                "Daily spend",
                None,
                ex["meta_ads"],
                "Meta",
                "",
            ]
        )
    for c in ex["bills"]["by_category"]:
        rows.append([f"Bills on bookings: {c['label']}", "Direct cost", "", "", None, c["amount"], "", ""])
    _sheet(
        wb,
        "Expenses",
        ["What", "Type", "For", "When", "GST on bill", "Amount", "Vendor", "Note"],
        rows,
        [34, 22, 18, 14, 14, 14, 18, 30],
        {4, 5},
    )

    gs = _sheet(
        wb,
        "GST",
        ["Invoice", "Status", "Date", "Guest", "Rate %", "Taxable", "CGST", "SGST", "IGST", "Total"],
        [
            [
                i["number"],
                i["status"],
                i["issued_on"],
                i["guest"],
                i["rate"],
                i["taxable"],
                i["cgst"],
                i["sgst"],
                i["igst"],
                i["total"],
            ]
            for i in g["invoices"]
        ],
        [20, 12, 12, 22, 8, 14, 12, 12, 12, 14],
        {5, 6, 7, 8, 9},
    )
    gs.append([])
    for label, value in (
        ("GST on invoices issued (output)", g["output"]["tax"]),
        ("GST typed on bills and overheads (input)", g["input"]["tax"]),
        ("To pay if input credit is claimed", g["payable_with_credit"]),
        ("To pay without input credit", g["payable_without_credit"]),
    ):
        gs.append([label, "", "", "", "", "", "", "", "", value])
        gs.cell(row=gs.max_row, column=10).number_format = _MONEY
    gs.append(["Superseded invoices are listed but not counted. Your accountant confirms what to file."])

    buf = io.BytesIO()
    wb.save(buf)
    safe = "".join(ch for ch in name if ch.isalnum() or ch in " -_").strip().replace(" ", "-")[:40] or "accounts"
    return f"{safe}-accounts-{p['month']}.xlsx", buf.getvalue()
