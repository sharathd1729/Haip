"""Bank accounts, statement lines, matching rules and reconciliation (plan Phase 4) shapes."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.payables import PayLine, TdsSection

Bank = Literal["hdfc", "icici", "sbi", "axis", "kotak", "other"]


class BankAccountIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    bank: Bank | None = None
    last4: str | None = Field(default=None, pattern=r"^\d{4}$")
    kind: Literal["current", "savings", "card", "cash"] = "current"
    ledger_account_id: str | None = Field(default=None, max_length=64)  # an existing bank/cash account in the chart

    @field_validator("name")
    @classmethod
    def _trim(cls, v):
        return " ".join(v.split())


class BankAccountPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    bank: Bank | None = None
    last4: str | None = Field(default=None, pattern=r"^\d{4}$")
    is_active: bool | None = None


class ColumnMap(BaseModel):
    """Which heading in the file holds each field (the heading text as printed)."""

    model_config = ConfigDict(extra="forbid")

    date: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=80)
    reference: str | None = Field(default=None, max_length=80)
    debit: str | None = Field(default=None, max_length=80)
    credit: str | None = Field(default=None, max_length=80)
    amount: str | None = Field(default=None, max_length=80)
    balance: str | None = Field(default=None, max_length=80)


class RecordRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["payment", "deposit_in", "deposit_out", "settlement", "bill_payment", "ota_payout"]
    ref: str = Field(min_length=1, max_length=120)


class MatchIn(BaseModel):
    """``records`` = one line against one or several records (several guest payments in one deposit, a payment less a
    bank fee): ``refs`` + the difference as ``fee_amount`` to ``fee_account_id`` (default Bank charges).
    ``account`` + ``split: nights`` = the cost is spread over the units by nights sold that month."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["payment", "deposit_in", "deposit_out", "settlement", "bill_payment", "pay_bill", "account",
                  "transfer", "transfer_pair", "records", "ota_payout"]
    ref: str | None = Field(default=None, max_length=120)
    refs: list[RecordRef] = Field(default_factory=list, max_length=20)
    fee_account_id: str | None = Field(default=None, max_length=64)
    split: Literal["nights"] | None = None
    bills: list[PayLine] = Field(default_factory=list, max_length=50)
    tds_amount: Decimal | None = Field(default=None, ge=0)
    tds_section: TdsSection | None = None
    note: str | None = Field(default=None, max_length=200)


class ExcludeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=1, max_length=200)


class RuleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    contains: str = Field(min_length=2, max_length=80)
    direction: Literal["in", "out", "any"] = "any"
    account_id: str = Field(min_length=1, max_length=64)
    auto: bool = False
    bank_account_id: str | None = Field(default=None, max_length=64)
    split: Literal["nights"] | None = None


class ReconcileIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    period_end: date
    closing: Decimal | None = None
    note: str | None = Field(default=None, max_length=500)
