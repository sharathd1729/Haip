"""Money out (plan Phase 3) shapes: vendors, a bill's payable fields, and a payment of one or several bills."""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.invoice import gstin_problem
from app.services.tds import SECTIONS

_PAN_RE = re.compile(r"^[A-Z]{5}\d{4}[A-Z]$")
_IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
_UPI_RE = re.compile(r"^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,64}$")
TdsSection = Literal["194C", "194J", "194J-T", "194I-B", "194I-A", "194H"]
assert set(TdsSection.__args__) == set(SECTIONS)  # keep the two lists together


def _clean(v):
    return " ".join(v.split()) if isinstance(v, str) else v


class VendorIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    gstin: str | None = Field(default=None, max_length=15)
    pan: str | None = Field(default=None, max_length=10)
    msme: bool = False
    tds_section: TdsSection | None = None
    payment_terms_days: int | None = Field(default=None, ge=0, le=365)
    default_account: str | None = Field(default=None, max_length=60)
    note: str | None = Field(default=None, max_length=1000)
    # Where to pay them. The account number and UPI id are stored encrypted; only the last 4 digits are shown back.
    bank_holder: str | None = Field(default=None, max_length=120)
    bank_ifsc: str | None = Field(default=None, max_length=11)
    bank_account: str | None = Field(default=None, max_length=20)
    upi: str | None = Field(default=None, max_length=130)
    guest_id: str | None = Field(default=None, max_length=64)  # the guest or agent this vendor also is (netting)

    @field_validator("name", "note", "bank_holder")
    @classmethod
    def _trim(cls, v):
        return _clean(v)

    @field_validator("gstin", "pan", "bank_ifsc")
    @classmethod
    def _upper(cls, v):
        v = (v or "").strip().upper()
        return v or None

    @field_validator("bank_account")
    @classmethod
    def _digits(cls, v):
        v = re.sub(r"[\s-]", "", v or "")
        if v and not (v.isdigit() and 6 <= len(v) <= 18):
            raise ValueError("A bank account number is 6 to 18 digits.")
        return v or None

    @field_validator("upi")
    @classmethod
    def _upi(cls, v):
        v = (v or "").strip()
        if v and not _UPI_RE.match(v):
            raise ValueError("A UPI id looks like name@bank.")
        return v or None

    @model_validator(mode="after")
    def _check(self):
        if self.gstin and (why := gstin_problem(self.gstin)):
            raise ValueError(why)
        if self.pan and not _PAN_RE.match(self.pan):
            raise ValueError("A PAN is 5 letters, 4 digits, then a letter (e.g. ABCDE1234F).")
        if self.gstin and self.pan and self.gstin[2:12] != self.pan:
            raise ValueError("The PAN inside the GSTIN (characters 3 to 12) does not match the PAN typed.")
        if self.gstin and not self.pan:
            self.pan = self.gstin[2:12]
        if self.bank_ifsc and not _IFSC_RE.match(self.bank_ifsc):
            raise ValueError("An IFSC is 4 letters, a zero, then 6 letters or digits (e.g. HDFC0001234).")
        return self


class VendorPatch(VendorIn):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    msme: bool | None = None
    is_active: bool | None = None


class BillPatch(BaseModel):
    """A cost's payable fields. ``settle``: paid = paid on the spot from ``paid_from_account_id``; owed = the vendor is
    paid later (Bills › Pay); null = how it was paid is not recorded."""

    model_config = ConfigDict(extra="forbid")

    party_id: str | None = Field(default=None, max_length=64)
    bill_number: str | None = Field(default=None, max_length=60)
    due_on: date | None = None
    due_days: int | None = Field(default=None, ge=0, le=120)
    settle: Literal["paid", "owed"] | None = None
    paid_from_account_id: str | None = Field(default=None, max_length=64)

    @field_validator("bill_number")
    @classmethod
    def _trim(cls, v):
        return _clean(v) or None

    @model_validator(mode="after")
    def _check(self):
        if self.settle == "paid" and "paid_from_account_id" in self.model_fields_set and not self.paid_from_account_id:
            raise ValueError("Pick the bank, cash or card it was paid from.")
        return self


class PayLine(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bill_type: Literal["ops", "overhead"]
    bill_ref: str = Field(min_length=1, max_length=80)
    amount: Decimal = Field(gt=0, le=Decimal("100000000"))


class PayIn(BaseModel):
    """Pay one or several bills of one vendor. ``mode`` (as Odoo's India pack offers at payment): pay = money leaves
    ``account_id`` (TDS held back when ``tds_amount`` > 0, "TDS and pay"; none = "payment only"); tds_only = only the
    TDS is booked against the bills (no money moves; ``account_id`` is not needed and ``tds_amount`` = the lines)."""

    model_config = ConfigDict(extra="forbid")

    paid_on: date
    mode: Literal["pay", "tds_only"] = "pay"
    account_id: str | None = Field(default=None, max_length=64)
    lines: list[PayLine] = Field(min_length=1, max_length=50)
    tds_amount: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("100000000"))
    tds_section: TdsSection | None = None
    reference: str | None = Field(default=None, max_length=80)
    note: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _check(self):
        if self.tds_amount and not self.tds_section:
            raise ValueError("Pick the TDS section for the amount held back.")
        total = sum((ln.amount for ln in self.lines), Decimal(0))
        if self.mode == "tds_only":
            if not self.tds_amount or self.tds_amount != total:
                raise ValueError("Booking TDS only: the TDS must equal what it takes off the bills.")
        else:
            if not self.account_id:
                raise ValueError("Pick where the money was paid from.")
            if self.tds_amount >= total:
                raise ValueError("TDS must be less than the amount being paid off.")
        if len({(ln.bill_type, ln.bill_ref) for ln in self.lines}) != len(self.lines):
            raise ValueError("A bill appears twice in this payment.")
        return self


class AdvanceIn(BaseModel):
    """Pay a vendor before there is a bill. TDS may be held back on an advance too; a later bill is paid from the
    advance (Pay from: "Advance paid to <vendor>")."""

    model_config = ConfigDict(extra="forbid")

    party_id: str = Field(min_length=1, max_length=64)
    paid_on: date
    account_id: str = Field(min_length=1, max_length=64)
    amount: Decimal = Field(gt=0, le=Decimal("100000000"))  # what leaves the account
    tds_amount: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("100000000"))
    tds_section: TdsSection | None = None
    reference: str | None = Field(default=None, max_length=80)
    note: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _check(self):
        if self.tds_amount and not self.tds_section:
            raise ValueError("Pick the TDS section for the amount held back.")
        return self


class NettingIn(BaseModel):
    """Set what we owe a vendor against what they owe us on a booking (a partner or agent who is both), in one go."""

    model_config = ConfigDict(extra="forbid")

    stay_id: str = Field(min_length=1, max_length=64)
    amount: Decimal = Field(gt=0, le=Decimal("100000000"))
    on: date
    note: str | None = Field(default=None, max_length=500)


class VoidIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=1, max_length=200)


class BillIn(BaseModel):
    """Add bill: an overhead cost (account_expenses) with its payable fields in one step."""

    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1, max_length=200)
    category: Literal["salaries", "rent", "maintenance", "insurance", "utilities", "software_phone", "marketing", "other"]
    amount: Decimal = Field(gt=0, le=Decimal("100000000"))
    gst_amount: Decimal | None = Field(default=None, ge=0)
    bill_date: date
    property_id: str | None = Field(default=None, max_length=64)
    party_id: str | None = Field(default=None, max_length=64)
    bill_number: str | None = Field(default=None, max_length=60)
    due_on: date | None = None
    settle: Literal["paid", "owed"] = "owed"
    paid_from_account_id: str | None = Field(default=None, max_length=64)
    receipt_key: str | None = Field(default=None, max_length=300)
    receipt_amount: Decimal | None = Field(default=None, ge=0)  # the total HAIP read from the receipt
    note: str | None = Field(default=None, max_length=1000)

    @field_validator("label", "bill_number", "note")
    @classmethod
    def _trim(cls, v):
        return _clean(v) or None if v is not None else v

    @model_validator(mode="after")
    def _check(self):
        if self.gst_amount is not None and self.gst_amount >= self.amount:
            raise ValueError("The GST on the bill must be less than the amount.")
        if self.settle == "paid" and not self.paid_from_account_id:
            raise ValueError("Pick the bank, cash or card it was paid from.")
        if self.due_on and self.due_on < self.bill_date:
            raise ValueError("A bill cannot be due before its date.")
        return self
