"""Accounts (P&L) shapes: overheads typed by the business, and the workspace's accounting choices.

Settings live in ``tenants.brand_config["accounts"]`` (PUT /accounts/settings, owner/manager, audited); PATCH /tenants/me
refuses the key. Amounts are rupees and INCLUDE GST, like every money amount in HAIP; ``gst_amount`` is the GST printed on
the bill, when the person typed it.
"""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# Owner-approved list (13 Dec 2026). Meta ad spend is read from Meta on its own (never typed).
OVERHEAD_CATEGORIES: dict[str, str] = {
    "salaries": "Salaries",
    "rent": "Rent",
    "maintenance": "Maintenance and servicing",
    "insurance": "Insurance",
    "utilities": "Electricity and water",
    "software_phone": "Software and phone",
    "marketing": "Other marketing",
    "other": "Other",
}
BASES = ("check_in", "nights", "payment")
_CHANNEL_RE = re.compile(r"^[a-z0-9]{1,30}$")


def channel_key(raw: str | None) -> str:
    """One key per booking channel: "Booking.com" -> "bookingcom", None -> "direct"."""
    key = re.sub(r"[^a-z0-9]", "", (raw or "").lower())[:30]
    return key or "direct"


class AccountsSettings(BaseModel):
    """What the business chose. ``basis`` = which month a booking's money counts in: the month of check-in (default),
    each night in its own month, or the day the money came in. ``claims_itc`` = GST on bills is claimed back, so costs
    count without it. Fees are ESTIMATES the owner sets: commission % of the booking's revenue without GST per channel,
    and a payment-gateway % of every Razorpay payment."""

    model_config = ConfigDict(extra="forbid")

    basis: Literal["check_in", "nights", "payment"] = "check_in"
    claims_itc: bool = False
    channel_fees: dict[str, Decimal] = Field(default_factory=dict)
    gateway_fee_percent: Decimal | None = Field(default=None, ge=0, le=10)
    overhead_share: bool = True

    @field_validator("channel_fees")
    @classmethod
    def _fees(cls, v: dict[str, Decimal]) -> dict[str, Decimal]:
        out: dict[str, Decimal] = {}
        if len(v) > 20:
            raise ValueError("At most 20 channels")
        for k, pct in v.items():
            key = channel_key(k)
            if not _CHANNEL_RE.match(key):
                raise ValueError(f"Unknown channel name: {k}")
            if pct is None or pct < 0 or pct > 50:
                raise ValueError("A channel fee is between 0 and 50 percent")
            if pct > 0:
                out[key] = pct
        return out


class ExpenseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1, max_length=200)
    category: Literal[
        "salaries", "rent", "maintenance", "insurance", "utilities", "software_phone", "marketing", "other"
    ]
    amount: Decimal = Field(gt=0, le=Decimal("100000000"))
    gst_amount: Decimal | None = Field(default=None, ge=0)
    spent_on: date
    repeats: Literal["none", "monthly"] = "none"
    ends_on: date | None = None
    property_id: str | None = Field(default=None, max_length=64)
    vendor: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=1000)

    @field_validator("label", "vendor", "note")
    @classmethod
    def _trim(cls, v: str | None) -> str | None:
        return " ".join(v.split()) if isinstance(v, str) else v

    @model_validator(mode="after")
    def _check(self) -> ExpenseIn:
        if self.gst_amount is not None and self.gst_amount >= self.amount:
            raise ValueError("The GST on the bill must be less than the amount")
        if self.ends_on is not None:
            if self.repeats != "monthly":
                self.ends_on = None
            elif self.ends_on < self.spent_on:
                raise ValueError("A repeating expense cannot stop before it starts")
        return self


class ExpensePatch(BaseModel):
    """Every field optional; ``ends_on`` = the last day a monthly expense still counts (stop it from next month)."""

    model_config = ConfigDict(extra="forbid")

    label: str | None = Field(default=None, min_length=1, max_length=200)
    category: (
        Literal["salaries", "rent", "maintenance", "insurance", "utilities", "software_phone", "marketing", "other"]
        | None
    ) = None
    amount: Decimal | None = Field(default=None, gt=0, le=Decimal("100000000"))
    gst_amount: Decimal | None = Field(default=None, ge=0)
    spent_on: date | None = None
    repeats: Literal["none", "monthly"] | None = None
    ends_on: date | None = None
    property_id: str | None = Field(default=None, max_length=64)
    vendor: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=1000)
