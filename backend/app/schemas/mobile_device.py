"""HAIP Calls app (Android): device registration, device settings and call-log upload (docs/MOBILE_CALL_TRACKING_SPEC.md, step 1)."""

from __future__ import annotations

import re
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

_HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class WorkingHours(BaseModel):
    """Local time in the workspace timezone. start > end means an overnight shift (22:00-06:00)."""

    start: str
    end: str

    @field_validator("start", "end")
    @classmethod
    def _hhmm(cls, v: str) -> str:
        if not _HHMM.match(v):
            raise ValueError("use HH:MM, 24-hour")
        return v


class DeviceSettings(BaseModel):
    # Unknown keys are refused (422), so a personal_numbers list can never be sent here: numbers the staff member marks
    # personal stay on the phone, which drops those calls before upload. Hashes would be reversible (small number space).
    model_config = ConfigDict(extra="forbid")

    # "Unknown numbers are enquiries": working_hours (default) = on inside the staff member's working hours, off outside;
    # always / never. With no working hours set, working_hours behaves like always.
    unknown_numbers: Literal["working_hours", "always", "never"] = "working_hours"
    working_hours: WorkingHours | None = None


class DeviceRegister(BaseModel):
    device_id: str = Field(min_length=1, max_length=100)
    model: str | None = Field(None, max_length=100)
    android_version: str | None = Field(None, max_length=20)
    app_version: str | None = Field(None, max_length=20)
    settings: DeviceSettings | None = None


class DeviceCallIn(BaseModel):
    device_call_id: str = Field(min_length=1, max_length=100)
    number: str = Field(min_length=1, max_length=40)
    direction: Literal["in", "out"]
    started_at: AwareDatetime
    duration_sec: int = Field(ge=0, le=86400)
    answered: bool
    sim_slot: int | None = Field(None, ge=0, le=9)
    # The name saved for this number in the phone's contacts (CallLog CACHED_NAME). Sent only by the Yaad app, and kept
    # only in a personal workspace (it is the person's own address book); ignored elsewhere.
    contact_name: str | None = Field(None, max_length=120)


class DeviceCallBatch(BaseModel):
    calls: list[DeviceCallIn] = Field(min_length=1, max_length=200)


class ForgetCallsIn(BaseModel):
    """Dual-SIM phones: calls this phone already sent from a SIM its user has unticked (the personal SIM)."""

    device_call_ids: list[str] = Field(min_length=1, max_length=500)


class TeamNumberIn(BaseModel):
    """A colleague, office line, driver or supplier: calls with this number are not leads (team_numbers)."""

    number: str = Field(min_length=4, max_length=40)
    label: str = Field(default="colleague", pattern="^(colleague|office|supplier)$")


class NotALeadIn(BaseModel):
    label: str = Field(default="colleague", pattern="^(colleague|office|supplier)$")


class ContactNameIn(BaseModel):
    number: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=120)


class ContactNameBatch(BaseModel):
    """Yaad's one-time catch-up: the saved names of numbers already sent, so older calls show names too."""

    names: list[ContactNameIn] = Field(min_length=1, max_length=500)
