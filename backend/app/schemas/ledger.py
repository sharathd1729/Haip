"""Shapes for the ledger under Accounts (services/ledger_*). Amounts are rupees with paise; a line is a debit OR a credit."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.ledger_chart import USER_GROUPS

_MAX = Decimal("10000000000")


class StartBooks(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start_on: date

    @field_validator("start_on")
    @classmethod
    def _first(cls, v: date) -> date:
        if v.day != 1:
            raise ValueError("Books start on the 1st of a month")
        return v


class ResetBooks(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: Literal["RESET"]


class AccountIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    group: Literal[USER_GROUPS]  # type: ignore[valid-type]
    code: str | None = Field(default=None, pattern=r"^\d{4,6}$")
    note: str | None = Field(default=None, max_length=500)

    @field_validator("name", "note")
    @classmethod
    def _trim(cls, v: str | None) -> str | None:
        return " ".join(v.split()) if isinstance(v, str) else v


class AccountPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    is_active: bool | None = None
    note: str | None = Field(default=None, max_length=500)


class JournalLineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    account_id: str = Field(min_length=1, max_length=64)
    debit: Decimal = Field(default=Decimal("0"), ge=0, le=_MAX, decimal_places=2)
    credit: Decimal = Field(default=Decimal("0"), ge=0, le=_MAX, decimal_places=2)
    property_id: str | None = Field(default=None, max_length=64)
    text: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def _one_side(self) -> JournalLineIn:
        if (self.debit > 0) == (self.credit > 0):
            raise ValueError("Each line is either a debit or a credit")
        return self


class JournalIn(BaseModel):
    """A manual journal. ``post`` false = saved as a draft (touches no balance). ``reverse_on`` = an accrual that cancels
    itself on that day (e.g. the 1st of next month)."""

    model_config = ConfigDict(extra="forbid")

    entry_date: date
    memo: str = Field(min_length=1, max_length=300)
    journal: Literal["MSC", "BNK", "CSH", "CRD", "SAL", "PUR"] = "MSC"
    lines: list[JournalLineIn] = Field(min_length=2, max_length=100)
    reverse_on: date | None = None
    post: bool = False

    @model_validator(mode="after")
    def _check(self) -> JournalIn:
        if self.reverse_on is not None and self.reverse_on <= self.entry_date:
            raise ValueError("An entry can only reverse itself after its own date")
        return self


class OpeningLineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    account_id: str = Field(min_length=1, max_length=64)
    debit: Decimal = Field(default=Decimal("0"), ge=0, le=_MAX, decimal_places=2)
    credit: Decimal = Field(default=Decimal("0"), ge=0, le=_MAX, decimal_places=2)

    @model_validator(mode="after")
    def _one_side(self) -> OpeningLineIn:
        if self.debit > 0 and self.credit > 0:
            raise ValueError("Each line is either a debit or a credit")
        return self


class OpeningIn(BaseModel):
    """Balances on the start date. Any difference goes to 'Opening balance difference' so the books still balance."""

    model_config = ConfigDict(extra="forbid")

    lines: list[OpeningLineIn] = Field(min_length=1, max_length=500)


class ReverseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    on: date | None = None
    reason: str = Field(min_length=1, max_length=200)
