"""TDS sections HAIP offers on a vendor payment (plan Phase 3). TDS is taken AT PAYMENT, never on the bill (Odoo's India
pack); the base is the bill's amount before GST when the GST is shown on the bill.

Rates and thresholds as of FY 2025-26 (Finance Act 2025: 194J professional fees and 194H commission thresholds raised;
194I rent threshold = Rs 50,000 a month). The Income-tax Act, 2025 renumbers these sections from 1 April 2026: every row
is marked for the client's CA to confirm, and a payment's TDS can always be typed by hand. With no PAN on the vendor,
TDS is 20% (old section 206AA).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal


@dataclass(frozen=True)
class Section:
    key: str
    label: str
    rate: Decimal  # percent
    rate_individual: Decimal | None  # percent when the vendor's PAN is a person's or a HUF's
    single: Decimal | None  # one payment above this needs TDS
    yearly: Decimal | None  # payments in the financial year above this need TDS
    monthly: Decimal | None = None  # rent: per month


SECTIONS: dict[str, Section] = {
    s.key: s
    for s in (
        Section("194C", "Contractors (repairs, housekeeping, transport, events)", Decimal(2), Decimal(1),
                Decimal(30000), Decimal(100000)),
        Section("194J", "Professional fees (CA, lawyer, architect, designer)", Decimal(10), None, None, Decimal(50000)),
        Section("194J-T", "Technical services, call centres", Decimal(2), None, None, Decimal(50000)),
        Section("194I-B", "Rent of land, building or furniture", Decimal(10), None, None, None, Decimal(50000)),
        Section("194I-A", "Rent of plant, machinery or equipment", Decimal(2), None, None, None, Decimal(50000)),
        Section("194H", "Commission and brokerage (agents)", Decimal(2), None, None, Decimal(20000)),
    )
}
NO_PAN_RATE = Decimal(20)
CA_NOTE = "Rates as of FY 2025-26. The Income-tax Act, 2025 renumbers these sections; your CA confirms them."


def is_person_pan(pan: str | None) -> bool:
    """A PAN's 4th letter says who holds it: P = a person, H = a Hindu undivided family."""
    return bool(pan) and len(pan) == 10 and pan[3].upper() in ("P", "H")


def rate(section: str, pan: str | None) -> Decimal | None:
    s = SECTIONS.get(section)
    if s is None:
        return None
    if not pan:
        return NO_PAN_RATE
    if s.rate_individual is not None and is_person_pan(pan):
        return s.rate_individual
    return s.rate


def amount(base, pct: Decimal | None) -> Decimal:
    if not pct:
        return Decimal(0)
    return (Decimal(str(base)) * pct / 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)


def fy_start(d: date) -> date:
    return date(d.year if d.month >= 4 else d.year - 1, 4, 1)


def due_date(paid_on: date) -> date:
    """TDS deducted in a month is paid to the government by the 7th of the next month; March's by 30 April."""
    if paid_on.month == 3:
        return date(paid_on.year, 4, 30)
    y, m = (paid_on.year + 1, 1) if paid_on.month == 12 else (paid_on.year, paid_on.month + 1)
    return date(y, m, 7)


def _inr(v) -> str:
    from app.services.invoice_pdf import inr_text

    return inr_text(v, paise=False).replace("Rs. ", "₹")


def threshold_note(section: str, this_base: Decimal, year_base: Decimal, month_base: Decimal) -> str | None:
    """Plain words when TDS applies because a limit is crossed (or is about to be), else None."""
    s = SECTIONS.get(section)
    if s is None:
        return None
    if s.monthly is not None:
        return f"Rent above {_inr(s.monthly)} a month needs TDS." if month_base > s.monthly else None
    if s.single is not None and this_base > s.single:
        return f"One payment above {_inr(s.single)} needs TDS."
    if s.yearly is not None and year_base > s.yearly:
        return f"Payments to this vendor this year are above {_inr(s.yearly)}: TDS applies."
    if s.yearly is not None and year_base > s.yearly * Decimal("0.8"):
        return f"Payments to this vendor this year are close to {_inr(s.yearly)}; TDS starts above it."
    return None


def below_note(section: str) -> str | None:
    """Why no TDS is suggested: the payment and the year are both under the section's limits."""
    s = SECTIONS.get(section)
    if s is None:
        return None
    if s.monthly is not None:
        return f"No TDS: rent is not above {_inr(s.monthly)} this month."
    parts = [f"{_inr(s.single)} a payment" if s.single is not None else None, f"{_inr(s.yearly)} a year" if s.yearly is not None else None]
    limits = " or ".join(p for p in parts if p)
    return f"No TDS: under the {section.split('-')[0]} limits ({limits})." if limits else None
