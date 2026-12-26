"""Accounts shapes for approvals, petty cash, OTA payouts and the bills mailbox (plan Phases 3-4, migration 234)."""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

DOC_TYPES = ("bill", "bill_payment", "journal", "refund", "deposit_deduction")
DOC_LABELS = {
    "bill": "Bills",
    "bill_payment": "Bill payments",
    "journal": "Manual journals",
    "refund": "Refunds to guests",
    "deposit_deduction": "Deposit deductions",
}
_WHO_RE = re.compile(r"^(role:(owner|manager|compliance|reservations)|user:[A-Za-z0-9-]{1,64})$")


def _who(v: list[str]) -> list[str]:
    out = []
    for w in v:
        if not _WHO_RE.match(w):
            raise ValueError(f"Unknown approver: {w}")
        if w not in out:
            out.append(w)
    return out


class ApprovalRule(BaseModel):
    """"Under ₹5,000 approves itself; over ₹50,000 needs the owner." The first rule whose range holds the amount wins."""

    model_config = ConfigDict(extra="forbid")

    min_amount: Decimal | None = Field(default=None, ge=0)
    max_amount: Decimal | None = Field(default=None, gt=0)
    then: Literal["auto", "one", "chain"] = "one"
    approvers: list[str] = Field(default_factory=list, max_length=5)

    @field_validator("approvers")
    @classmethod
    def _approvers(cls, v):
        return _who(v)

    @model_validator(mode="after")
    def _check(self):
        if self.min_amount is not None and self.max_amount is not None and self.min_amount >= self.max_amount:
            raise ValueError("A rule's 'from' amount must be below its 'up to' amount.")
        if self.then != "auto" and not self.approvers:
            raise ValueError("Pick who approves.")
        return self


class ApprovalType(BaseModel):
    """One document type. Off by default (the owner switches it on). ``mode``: one = any one approver; chain = each in
    order; rules = by amount (up to 10, as Zoho)."""

    model_config = ConfigDict(extra="forbid")

    on: bool = False
    mode: Literal["one", "chain", "rules"] = "one"
    approvers: list[str] = Field(default_factory=lambda: ["role:owner"], max_length=5)
    rules: list[ApprovalRule] = Field(default_factory=list, max_length=10)
    allow_self: bool = False

    @field_validator("approvers")
    @classmethod
    def _approvers(cls, v):
        return _who(v)

    @model_validator(mode="after")
    def _check(self):
        if self.on and self.mode != "rules" and not self.approvers:
            raise ValueError("Pick who approves.")
        if self.on and self.mode == "rules" and not self.rules:
            raise ValueError("Add at least one rule.")
        return self


class ApprovalSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bill: ApprovalType = Field(default_factory=ApprovalType)
    bill_payment: ApprovalType = Field(default_factory=ApprovalType)
    journal: ApprovalType = Field(default_factory=ApprovalType)
    refund: ApprovalType = Field(default_factory=ApprovalType)
    deposit_deduction: ApprovalType = Field(default_factory=ApprovalType)


class DecideIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = Field(default=None, max_length=300)


# ── Petty cash ───────────────────────────────────────────────────────────────────────────────────────────────────────


class FloatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    holder_name: str | None = Field(default=None, max_length=120)
    holder_user_id: str | None = Field(default=None, max_length=64)
    holder_staff_id: str | None = Field(default=None, max_length=64)
    property_id: str | None = Field(default=None, max_length=64)
    fixed_amount: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("10000000"))
    ledger_account_id: str | None = Field(default=None, max_length=64)  # an existing cash account; empty = a new one


class FloatPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    holder_name: str | None = Field(default=None, max_length=120)
    holder_user_id: str | None = Field(default=None, max_length=64)
    holder_staff_id: str | None = Field(default=None, max_length=64)
    property_id: str | None = Field(default=None, max_length=64)
    fixed_amount: Decimal | None = Field(default=None, ge=0, le=Decimal("10000000"))
    is_active: bool | None = None


PETTY_CATEGORIES = {  # what a spend becomes once approved: a bill (ops_expenses) or a running cost (account_expenses)
    "groceries": "ops", "consumables": "ops", "repair": "ops", "fuel": "ops", "toll": "ops", "parking": "ops",
    "maintenance": "overhead", "utilities": "overhead", "software_phone": "overhead", "salaries": "overhead",
    "marketing": "overhead", "other": "overhead",
}


class VoucherIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    direction: Literal["in", "out"]
    voucher_date: date
    amount: Decimal = Field(gt=0, le=Decimal("10000000"))
    gst_amount: Decimal | None = Field(default=None, ge=0)
    category: str | None = Field(default=None, max_length=40)
    label: str | None = Field(default=None, max_length=200)
    from_account_id: str | None = Field(default=None, max_length=64)  # a top-up's source
    property_id: str | None = Field(default=None, max_length=64)
    receipt_key: str | None = Field(default=None, max_length=300)
    note: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _check(self):
        if self.direction == "out":
            if self.category not in PETTY_CATEGORIES:
                raise ValueError("Pick what the money was spent on.")
            if not self.label:
                raise ValueError("Say what it was for.")
            if self.gst_amount is not None and self.gst_amount >= self.amount:
                raise ValueError("The GST must be less than the amount.")
        elif not self.from_account_id:
            raise ValueError("Pick where the top-up came from.")
        return self


class CountIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    counted_on: date
    counted: Decimal = Field(ge=0, le=Decimal("10000000"))
    note: str | None = Field(default=None, max_length=500)


# ── OTA payouts ──────────────────────────────────────────────────────────────────────────────────────────────────────


class PayoutLineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stay_id: str | None = Field(default=None, max_length=64)
    booking_ref: str | None = Field(default=None, max_length=80)
    guest: str | None = Field(default=None, max_length=120)
    gross: Decimal = Field(ge=0, le=Decimal("100000000"))
    commission: Decimal = Field(default=Decimal(0), ge=0)
    commission_gst: Decimal = Field(default=Decimal(0), ge=0)
    tds: Decimal = Field(default=Decimal(0), ge=0)
    tcs: Decimal = Field(default=Decimal(0), ge=0)


class PayoutIn(BaseModel):
    """What an OTA paid out. ``net`` = gross - commission - its GST - TDS - TCS - other; HAIP checks it adds up."""

    model_config = ConfigDict(extra="forbid")

    channel: str = Field(min_length=1, max_length=40)
    payout_date: date
    reference: str | None = Field(default=None, max_length=80)
    account_id: str | None = Field(default=None, max_length=64)
    other: Decimal = Field(default=Decimal(0), ge=0)
    net: Decimal = Field(ge=0, le=Decimal("100000000"))
    lines: list[PayoutLineIn] = Field(min_length=1, max_length=300)
    note: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _check(self):
        t = lambda k: sum((getattr(ln, k) for ln in self.lines), Decimal(0))  # noqa: E731
        expect = t("gross") - t("commission") - t("commission_gst") - t("tds") - t("tcs") - self.other
        if abs(expect - self.net) > Decimal("1"):
            raise ValueError(
                f"The lines say ₹{expect:,.2f} should reach the bank, but the payout says ₹{self.net:,.2f}. "
                "Check the commission, TDS and TCS."
            )
        return self


class PayoutColumns(BaseModel):
    """Which column of an OTA's payout file holds what (the file's own headings)."""

    model_config = ConfigDict(extra="forbid")

    booking_ref: str | None = Field(default=None, max_length=80)
    guest: str | None = Field(default=None, max_length=80)
    gross: str | None = Field(default=None, min_length=1, max_length=80)  # empty = just read the headings + a guess
    commission: str | None = Field(default=None, max_length=80)
    commission_gst: str | None = Field(default=None, max_length=80)
    tds: str | None = Field(default=None, max_length=80)
    tcs: str | None = Field(default=None, max_length=80)
    check_in: str | None = Field(default=None, max_length=80)


# ── Bills mailbox ────────────────────────────────────────────────────────────────────────────────────────────────────


class MailboxIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    address: str = Field(min_length=3, max_length=200)
    password: str = Field(min_length=1, max_length=200)
    imap_host: str | None = Field(default=None, max_length=200)
    imap_port: int | None = Field(default=None, ge=1, le=65535)

    @field_validator("address")
    @classmethod
    def _addr(cls, v):
        v = v.strip().lower()
        if "@" not in v:
            raise ValueError("Enter the mailbox address.")
        return v
