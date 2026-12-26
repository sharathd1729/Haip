"""Guest app: the workspace's own settings (``brand_config.guest_app``) and what guests and staff send.

Nothing here is one client's words: request types and themes are neutral starting points, and the indemnity stays off until
the owner writes their own text. Services: guest_app_config, guest_app, ops_requests, staff_app.
"""

import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.ops import DUTIES, SEVERITIES
from app.schemas.ops_fleet import GuestEntryIn

ICONS = (
    "wrench",
    "bath",
    "utensils",
    "fuel",
    "route",
    "calendar",
    "bag",
    "star",
    "message",
    "shirt",
    "plane",
    "wifi",
    "snowflake",
    "bed",
    "flame",
    "plug",
    "droplets",
    "tv",
    "key",
    "car",
    "waves",
    "coffee",
    "shield",
    "wallet",
    "heart",
    "clock",
    "book",
    "siren",
    "sofa",
)
Icon = Literal[ICONS]  # type: ignore[valid-type]
THEMES = ("evergreen", "sunset", "ocean", "plum", "ink")
FONTS = ("modern", "elegant", "warm", "classic")
EMERGENCY = "emergency"
_KEY = re.compile(r"^[a-z][a-z0-9_]{1,29}$")
_HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _squash(v: str) -> str:
    return " ".join(v.split())


class RequestType(_Strict):
    key: str
    label: str = Field(min_length=2, max_length=40)
    icon: Icon = "message"
    duty: Literal[DUTIES]  # type: ignore[valid-type]
    severity: Literal[SEVERITIES] = "normal"  # type: ignore[valid-type]
    accept_minutes: int = Field(default=10, ge=1, le=1440)
    fix_minutes: int = Field(default=45, ge=5, le=10080)
    on: bool = True

    @field_validator("key")
    @classmethod
    def _key(cls, v: str) -> str:
        if not _KEY.match(v):
            raise ValueError("key: lower-case letters, digits and _")
        return v

    @field_validator("label")
    @classmethod
    def _label(cls, v: str) -> str:
        return _squash(v)


class Clause(_Strict):
    icon: Icon = "shield"
    title: str = Field(min_length=2, max_length=60)
    text: str = Field(min_length=2, max_length=8000)  # a lawyer's section, lettered points and all


class GuidePage(_Strict):
    icon: Icon = "book"
    title: str = Field(min_length=2, max_length=60)
    hint: str = Field(default="", max_length=80)
    body: str = Field(default="", max_length=4000)


class GuideCard(_Strict):
    """A small fact at the top of the guide (fresh water, parking, check-out time)."""

    icon: Icon = "droplets"
    label: str = Field(min_length=2, max_length=30)
    value: str = Field(min_length=1, max_length=40)
    hint: str = Field(default="", max_length=60)


class Guide(_Strict):
    wifi_name: str = Field(default="", max_length=60)
    wifi_password: str = Field(default="", max_length=60)  # shown to every guest with a live link
    card: GuideCard | None = None
    pages: list[GuidePage] = Field(default_factory=list, max_length=30)


class Features(_Strict):
    checkin: bool = True
    indemnity: bool = False  # needs the owner's own words first
    extras: bool = True
    route: bool = True
    requests: bool = True
    guide: bool = True
    rating: bool = True


class GuestAppConfig(_Strict):
    enabled: bool = False
    features: Features = Field(default_factory=Features)
    theme: Literal[THEMES] = "evergreen"  # type: ignore[valid-type]
    font: Literal[FONTS] = "warm"  # type: ignore[valid-type]
    logo_key: str | None = Field(default=None, max_length=300)
    cover_key: str | None = Field(default=None, max_length=300)
    phone: str = Field(default="", max_length=20)  # what "Call us" dials
    emergency_phone: str = Field(default="", max_length=20)
    code_on_new_phone: bool = False  # the link alone is not enough: a new phone also needs the WhatsApp code
    scan_ids: bool = False  # the photo of an ID is read by Google's model; the owner switches it on knowingly
    send_link_on_booking: bool = True
    remind_missing: bool = True
    tell_on_whatsapp: bool = True  # "Ravi is looking after this" outside the app too
    next_offer: str = Field(default="", max_length=120)
    indemnity_title: str = Field(default="Indemnity", min_length=2, max_length=60)  # what the business calls the paper
    indemnity: list[Clause] = Field(default_factory=list, max_length=30)
    sign_with: Literal["name", "draw"] = "name"  # the typed name + today's date, or also a finger signature
    request_types: list[RequestType] = Field(default_factory=list, max_length=20)  # empty = the defaults
    guides: dict[str, Guide] = Field(default_factory=dict)  # "default" or a property id
    quick_replies: list[str] = Field(default_factory=list, max_length=8)

    @field_validator("phone", "emergency_phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        v = re.sub(r"[^\d+]", "", v)
        if v and not re.fullmatch(r"\+?\d{8,15}", v):
            raise ValueError("Write the phone number with its country code, like +91 98765 43210")
        return v

    @field_validator("quick_replies")
    @classmethod
    def _quick(cls, v: list[str]) -> list[str]:
        return [_squash(x)[:80] for x in v if x.strip()]

    @model_validator(mode="after")
    def _check(self) -> "GuestAppConfig":
        keys = [t.key for t in self.request_types]
        if len(keys) != len(set(keys)):
            raise ValueError("Two request types share a key")
        if EMERGENCY in keys:
            raise ValueError("Emergency is always there and is not a request type")
        if self.features.indemnity and not self.indemnity:
            raise ValueError("Write your indemnity first, then switch it on")
        if len(self.guides) > 60:
            raise ValueError("Too many guides")
        return self


# ── What an extra shows in the app (property_addons.details) ────────────────


class AddonDetails(_Strict):
    tagline: str = Field(default="", max_length=60)
    includes: list[str] = Field(default_factory=list, max_length=8)
    group: str = Field(default="", max_length=20)  # the filter chip: Evenings, Food, Comfort
    ready_time: str | None = None  # HH:MM the team must have it ready by
    pick_day: bool = False  # the guest chooses which day
    new_time: str | None = None  # an early check-in / late check-out: the booking's new time once paid
    photo_key: str | None = Field(default=None, max_length=300)  # set by the upload endpoint only

    @field_validator("ready_time", "new_time")
    @classmethod
    def _time(cls, v: str | None) -> str | None:
        if v and not _HHMM.match(v):
            raise ValueError("Write the time as HH:MM")
        return v or None

    @field_validator("includes")
    @classmethod
    def _inc(cls, v: list[str]) -> list[str]:
        return [_squash(x)[:80] for x in v if x.strip()]


# ── From the guest ──────────────────────────────────────────────────────────


class CodeIn(_Strict):
    phone: str = Field(min_length=6, max_length=24)


class VerifyIn(CodeIn):
    code: str = Field(min_length=6, max_length=12)


class PersonIn(_Strict):
    """One traveller, saved as soon as their ID is added (guest_checkin). Same fields as the guest details form."""

    entry: GuestEntryIn


class FinishIn(_Strict):
    emergency_name: str = Field(default="", max_length=200)
    emergency_phone: str = Field(default="", max_length=40)
    food: str = Field(default="", max_length=1000)
    requests: str = Field(default="", max_length=2000)
    answers: dict[str, str] = Field(default_factory=dict)
    agreed: bool = False
    signed_name: str = Field(default="", max_length=200)
    consent_version: str = Field(default="", max_length=40)


class SignIn(_Strict):
    name: str = Field(min_length=2, max_length=80)
    sha: str = Field(min_length=64, max_length=64)  # of the words the guest saw
    agreed: bool = False
    signature: str | None = Field(default=None, max_length=20000)  # sign_with "draw": an SVG path drawn with the finger

    @field_validator("signature")
    @classmethod
    def _path(cls, v: str | None) -> str | None:
        if not v:
            return None
        if not re.fullmatch(r"[ML0-9 .,]+", v) or v.count("L") < 5:
            raise ValueError("Please sign with your finger")
        return v


class PickIn(_Strict):
    addon_id: str = Field(min_length=1, max_length=64)
    quantity: int = Field(default=1, ge=1, le=20)
    wanted_on: date | None = None  # the evening the guest picked (extras with pick_day)


class AppOrderIn(_Strict):
    items: list[PickIn] = Field(min_length=1, max_length=30)


class RequestIn(_Strict):
    type: str = Field(max_length=30)
    text: str = Field(default="", max_length=1000)
    client_id: str = Field(min_length=8, max_length=64)  # made by the phone: a double tap opens one request
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)


class TextIn(_Strict):
    text: str = Field(min_length=1, max_length=1000)


class AnswerIn(_Strict):
    fixed: bool
    text: str = Field(default="", max_length=500)


class RatingIn(_Strict):
    stars: int = Field(ge=1, le=5)
    words: str = Field(default="", max_length=1000)


class StayChangeOfferIn(_Strict):
    """Staff offer a guest an early check-in, late check-out or extra night, paid on one link."""

    stay_change: Literal["early_check_in", "late_check_out", "extra_night"]
    addon_id: str | None = Field(default=None, max_length=64)  # preferred: the published add-on's price and time
    amount: float | None = Field(default=None, gt=0, le=10_000_000)  # only when there is no add-on for it
    new_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    note: str | None = Field(default=None, max_length=200)


# ── From the team ───────────────────────────────────────────────────────────


class ExtendIn(_Strict):
    minutes: Literal[15, 30, 60]


class JoinIn(_Strict):
    target_item_id: str = Field(min_length=1, max_length=64)


class ManualAnswerIn(_Strict):
    fixed: bool
    note: str = Field(default="", max_length=500)


class OnWayIn(_Strict):
    minutes: int = Field(ge=1, le=600)


class FixedIn(_Strict):
    cause: str = Field(default="", max_length=80)
    note: str = Field(default="", max_length=500)


class AssignIn(_Strict):
    staff_id: str = Field(max_length=64)


class ProgressIn(_Strict):
    progress: Literal["preparing", "on_way", "delivered"]


class MoveOrderIn(_Strict):
    """The team cannot deliver a paid extra as planned: another day, or a refund (made by a person in Razorpay)."""

    action: Literal["another_day", "refund", "refund_done"]
    wanted_on: date | None = None
    note: str = Field(default="", max_length=200)

    @model_validator(mode="after")
    def _day(self) -> "MoveOrderIn":
        if self.action == "another_day" and not self.wanted_on:
            raise ValueError("Choose the new day")
        return self


class ChainStepIn(_Strict):
    type: Literal["on_shift", "duty", "role", "staff"]
    duty: Literal[DUTIES] | None = None  # type: ignore[valid-type]
    role: Literal["owner", "manager", "concierge", "foh", "reservations"] | None = None
    staff_id: str | None = Field(default=None, max_length=64)
    wait_minutes: int = Field(default=5, ge=0, le=1440)  # 0 = the next person at the same moment

    @model_validator(mode="after")
    def _whole(self) -> "ChainStepIn":
        if (self.type == "role" and not self.role) or (self.type == "staff" and not self.staff_id):
            raise ValueError("Choose who this step alerts")
        return self


class AlertRuleIn(_Strict):
    label: str = Field(min_length=2, max_length=40)
    icon: Icon = "message"
    duty: Literal[DUTIES]  # type: ignore[valid-type]
    severity: Literal[SEVERITIES]  # type: ignore[valid-type]
    accept_minutes: int = Field(ge=1, le=1440)
    fix_minutes: int = Field(ge=5, le=10080)
    on: bool = True
    steps: list[ChainStepIn] = Field(min_length=1, max_length=6)


class PushIn(_Strict):
    endpoint: str = Field(min_length=20, max_length=1000, pattern=r"^https://")
    p256dh: str = Field(min_length=10, max_length=200)
    auth: str = Field(min_length=5, max_length=100)


class LineIn(_Strict):
    status: Literal["green", "red", "pending"]
    note: str | None = Field(default=None, max_length=500)
