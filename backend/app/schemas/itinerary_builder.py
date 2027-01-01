"""Pydantic v2 schemas for the multi-tenant Self-Service Itinerary & Structured Quotation Builder."""
from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator


KmMode = Literal["pooled", "per_day"]
StayType = Literal["jlr", "partner_estate", "guest_arranged", "custom"]
QuoteStatus = Literal["draft", "shared", "requested", "booked"]
KitBilling = Literal["per_trip", "per_day"]


class ThemeConfig(BaseModel):
    brand_name: str = Field("", max_length=120)
    tagline: str = Field("", max_length=200)
    logo_url: str = Field("", max_length=500)
    primary_color: str = Field("#1A1A1A", max_length=24)
    accent_color: str = Field("#8A6D3B", max_length=24)
    background_color: str = Field("#FAF9F6", max_length=24)
    surface_color: str = Field("#FFFFFF", max_length=24)
    text_color: str = Field("#1A1A1A", max_length=24)
    muted_text_color: str = Field("#66625A", max_length=24)
    border_color: str = Field("#E5DFD3", max_length=24)
    heading_font: str = Field("Cormorant Garamond", max_length=80)
    body_font: str = Field("Inter", max_length=80)


class KitItem(BaseModel):
    key: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=120)
    description: str = Field("", max_length=320)
    price: int = Field(..., ge=0)
    billing: KitBilling = "per_trip"
    badge: Optional[str] = Field(None, max_length=40)


class CaravanItem(BaseModel):
    key: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=120)
    tagline: str = Field("", max_length=160)
    description: str = Field("", max_length=500)
    max_guests: int = Field(6, ge=1, le=20)
    sleeping_capacity: int = Field(4, ge=1, le=20)
    theme_hint: str = Field("", max_length=80)
    image_url: str = Field("", max_length=500)
    highlights: list[str] = Field(default_factory=list)


class PricingRulesConfig(BaseModel):
    currency: str = Field("INR", max_length=8)
    base_daily_rate: int = Field(25000, ge=0)
    included_km_per_day: int = Field(250, ge=0)
    extra_km_rate: int = Field(100, ge=0)
    base_guests: int = Field(4, ge=1)
    extra_guest_rate_per_day: int = Field(0, ge=0)
    child_rate_per_day: int = Field(0, ge=0)
    pet_fee_per_trip: int = Field(0, ge=0)
    second_driver_rate_per_day: int = Field(0, ge=0)
    gst_percent: float = Field(18.0, ge=0, le=50)
    advance_percent: float = Field(50.0, ge=0, le=100)
    km_mode: KmMode = "pooled"
    default_validity_days: int = Field(7, ge=1, le=90)
    kits: list[KitItem] = Field(default_factory=list)


class InclusionsSection(BaseModel):
    vehicle: list[str] = Field(default_factory=list)
    crew_and_fuel: list[str] = Field(default_factory=list)
    refreshments: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)


class TermsConfig(BaseModel):
    booking_confirmation: list[str] = Field(default_factory=list)
    cancellation_policy: list[str] = Field(default_factory=list)
    stay_policies: dict[str, str] = Field(default_factory=dict)
    interstate_note: str = Field("", max_length=500)
    jlr_note: str = Field("", max_length=500)
    negotiable_note: str = Field("", max_length=300)
    general_disclaimer: str = Field("", max_length=500)


class ContactFooterConfig(BaseModel):
    company_legal_name: str = Field("", max_length=160)
    phone: str = Field("", max_length=40)
    whatsapp: str = Field("", max_length=40)
    email: str = Field("", max_length=160)
    website: str = Field("", max_length=240)
    address: str = Field("", max_length=320)
    cta_label: str = Field("Reserve Your Journey", max_length=80)
    cta_subtext: str = Field("", max_length=240)


class RouteStop(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    lat: Optional[float] = Field(None, ge=-90, le=90)
    lng: Optional[float] = Field(None, ge=-180, le=180)
    overnight: bool = False
    notes: str = Field("", max_length=300)


class DayPlan(BaseModel):
    day_number: int = Field(..., ge=1, le=60)
    title: str = Field(..., min_length=1, max_length=160)
    route: str = Field("", max_length=240)
    description: str = Field("", max_length=1200)
    highlights: list[str] = Field(default_factory=list)
    stay_location: str = Field("", max_length=160)
    km: float = Field(0, ge=0, le=5000)
    drive_hours: Optional[float] = Field(None, ge=0, le=48)
    rate_override: Optional[int] = Field(None, ge=0)
    parking_cost: int = Field(0, ge=0)
    meals_note: str = Field("", max_length=240)


class CustomAddonItem(BaseModel):
    key: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=140)
    amount: int = Field(..., ge=0)
    billing: KitBilling = "per_trip"
    note: str = Field("", max_length=240)


class PricingOverrides(BaseModel):
    pricing_mode: Literal["itemized", "lump_sum"] = "itemized"
    lump_sum_amount: Optional[int] = Field(None, ge=0)
    lump_sum_label: str = Field("", max_length=160)
    gst_mode: Literal["exclusive", "inclusive"] = "exclusive"
    custom_addons: list[CustomAddonItem] = Field(default_factory=list)
    km_mode: Optional[KmMode] = None
    base_daily_rate: Optional[int] = Field(None, ge=0)
    included_km_per_day: Optional[int] = Field(None, ge=0)
    extra_km_rate: Optional[int] = Field(None, ge=0)
    base_guests: Optional[int] = Field(None, ge=1)
    extra_guest_rate_per_day: Optional[int] = Field(None, ge=0)
    child_rate_per_day: Optional[int] = Field(None, ge=0)
    pet_fee_per_trip: Optional[int] = Field(None, ge=0)
    children_count: int = Field(0, ge=0, le=20)
    pet_count: int = Field(0, ge=0, le=10)
    nights_override: Optional[int] = Field(None, ge=0, le=60)
    waive_extra_guest_fee: bool = False
    gst_percent: Optional[float] = Field(None, ge=0, le=50)
    advance_percent: Optional[float] = Field(None, ge=0, le=100)
    include_second_driver: bool = False
    second_driver_rate_per_day: Optional[int] = Field(None, ge=0)
    include_parking_estimate: bool = False
    parking_per_night_override: Optional[int] = Field(None, ge=0)
    discount_amount: int = Field(0, ge=0)
    discount_label: str = Field("", max_length=120)
    day_rates: dict[str, int] = Field(default_factory=dict)


class CustomNotes(BaseModel):
    stay_type: StayType = "partner_estate"
    stay_parking_note: str = Field("", max_length=800)
    interstate_permit: bool = False
    interstate_note: str = Field("", max_length=500)
    jlr_applicable: bool = False
    jlr_note: str = Field("", max_length=500)
    negotiable_note: str = Field("", max_length=300)
    show_negotiable: bool = False
    custom_inclusions_override: Optional[InclusionsSection] = None
    custom_terms_override: Optional[list[str]] = None
    cancellation_override: Optional[list[str]] = None
    prepared_by: str = Field("", max_length=120)
    footer_note: str = Field("", max_length=400)
    pickup_location: str = Field("", max_length=160)
    return_note: str = Field("", max_length=160)
    validity_label: str = Field("", max_length=120)


class ItineraryConfigPayload(BaseModel):
    origin_name: str = Field("Base Location", max_length=120)
    origin_lat: float = Field(12.9716, ge=-90, le=90)
    origin_lng: float = Field(77.5946, ge=-180, le=180)
    theme: ThemeConfig = Field(default_factory=ThemeConfig)
    pricing_rules: PricingRulesConfig = Field(default_factory=PricingRulesConfig)
    inclusions: InclusionsSection = Field(default_factory=InclusionsSection)
    terms: TermsConfig = Field(default_factory=TermsConfig)
    caravans: list[CaravanItem] = Field(default_factory=list)
    contact_footer: ContactFooterConfig = Field(default_factory=ContactFooterConfig)


class TemplatePayload(BaseModel):
    slug: str = Field(..., min_length=2, max_length=100, pattern=r"^[a-z0-9][a-z0-9\-]*$")
    name: str = Field(..., min_length=2, max_length=160)
    subtitle: str = Field("", max_length=280)
    category: str = Field("circuit", max_length=60)
    stops: list[RouteStop] = Field(default_factory=list)
    default_days: int = Field(2, ge=1, le=30)
    days: list[DayPlan] = Field(default_factory=list)
    stay_type: StayType = "partner_estate"
    default_parking_per_night: int = Field(0, ge=0)
    interstate: bool = False
    default_permits_note: str = Field("", max_length=500)
    hero_image_url: str = Field("", max_length=500)
    is_active: bool = True
    sort_order: int = 0


class RouteKmRequest(BaseModel):
    stops: list[RouteStop] = Field(..., min_length=1, max_length=20)
    origin_name: Optional[str] = Field(None, max_length=120)
    origin_lat: Optional[float] = Field(None, ge=-90, le=90)
    origin_lng: Optional[float] = Field(None, ge=-180, le=180)
    round_trip: bool = True


class GenerateItineraryRequest(BaseModel):
    template_slug: Optional[str] = Field(None, max_length=100)
    title: Optional[str] = Field(None, max_length=200)
    stops: list[RouteStop] = Field(default_factory=list, max_length=20)
    departure_date: Optional[str] = Field(None, max_length=32)
    duration_days: Optional[int] = Field(None, ge=1, le=30)
    guest_count: int = Field(4, ge=1, le=30)
    caravan_key: Optional[str] = Field(None, max_length=80)
    selected_kits: list[str] = Field(default_factory=list)
    km_mode: Optional[KmMode] = None
    include_second_driver: bool = False
    include_parking_estimate: bool = False
    custom_total_km: Optional[float] = Field(None, ge=0, le=20000)


class QuoteCreateRequest(BaseModel):
    inquiry_id: Optional[str] = None
    booking_id: Optional[str] = None
    template_id: Optional[str] = None
    template_slug: Optional[str] = None
    quote_ref: Optional[str] = Field(None, max_length=64)
    valid_until: Optional[str] = Field(None, max_length=32)
    guest_name: Optional[str] = Field(None, max_length=160)
    guest_phone: Optional[str] = Field(None, max_length=40)
    guest_email: Optional[str] = Field(None, max_length=160)
    title: Optional[str] = Field(None, max_length=200)
    subtitle: Optional[str] = Field(None, max_length=320)
    route_label: Optional[str] = Field(None, max_length=320)
    departure_date: Optional[str] = Field(None, max_length=32)
    duration_days: int = Field(2, ge=1, le=30)
    guest_count: int = Field(4, ge=1, le=30)
    caravan_key: Optional[str] = Field(None, max_length=80)
    stops: list[RouteStop] = Field(default_factory=list)
    route_geometry: Optional[dict[str, Any]] = None
    days: list[DayPlan] = Field(default_factory=list)
    selected_kits: list[str] = Field(default_factory=list)
    pricing_overrides: PricingOverrides = Field(default_factory=PricingOverrides)
    custom_notes: CustomNotes = Field(default_factory=CustomNotes)
    status: QuoteStatus = "draft"


class QuoteUpdateRequest(BaseModel):
    inquiry_id: Optional[str] = None
    booking_id: Optional[str] = None
    quote_ref: Optional[str] = Field(None, max_length=64)
    valid_until: Optional[str] = Field(None, max_length=32)
    guest_name: Optional[str] = Field(None, max_length=160)
    guest_phone: Optional[str] = Field(None, max_length=40)
    guest_email: Optional[str] = Field(None, max_length=160)
    title: Optional[str] = Field(None, max_length=200)
    subtitle: Optional[str] = Field(None, max_length=320)
    route_label: Optional[str] = Field(None, max_length=320)
    departure_date: Optional[str] = Field(None, max_length=32)
    duration_days: Optional[int] = Field(None, ge=1, le=30)
    guest_count: Optional[int] = Field(None, ge=1, le=30)
    caravan_key: Optional[str] = Field(None, max_length=80)
    caravan_name: Optional[str] = Field(None, max_length=160)
    stops: Optional[list[RouteStop]] = None
    route_geometry: Optional[dict[str, Any]] = None
    days: Optional[list[DayPlan]] = None
    selected_kits: Optional[list[str]] = None
    pricing_overrides: Optional[PricingOverrides] = None
    custom_notes: Optional[CustomNotes] = None
    status: Optional[QuoteStatus] = None
    edit_note: Optional[str] = Field(None, max_length=240)


# ── AI Prompt-to-Edit structured patch (strictly validated; ZERO computed totals allowed) ──

class DayPatchItem(BaseModel):
    day_number: int = Field(..., ge=1, le=60)
    title: Optional[str] = Field(None, max_length=160)
    route: Optional[str] = Field(None, max_length=240)
    description: Optional[str] = Field(None, max_length=1200)
    highlights: Optional[list[str]] = None
    stay_location: Optional[str] = Field(None, max_length=160)
    km: Optional[float] = Field(None, ge=0, le=5000)
    drive_hours: Optional[float] = Field(None, ge=0, le=48)
    rate_override: Optional[int] = Field(None, ge=0)
    parking_cost: Optional[int] = Field(None, ge=0)
    meals_note: Optional[str] = Field(None, max_length=240)


class PromptEditPatch(BaseModel):
    """Strict structured JSON patch produced by the LLM worker. Pricing totals are NEVER accepted here."""
    summary: str = Field(..., min_length=1, max_length=320)
    title: Optional[str] = Field(None, max_length=200)
    subtitle: Optional[str] = Field(None, max_length=320)
    route_label: Optional[str] = Field(None, max_length=320)
    duration_days: Optional[int] = Field(None, ge=1, le=30)
    guest_count: Optional[int] = Field(None, ge=1, le=30)
    caravan_key: Optional[str] = Field(None, max_length=80)
    day_updates: list[DayPatchItem] = Field(default_factory=list)
    add_days: list[DayPlan] = Field(default_factory=list)
    remove_day_numbers: list[int] = Field(default_factory=list)
    add_kits: list[str] = Field(default_factory=list)
    remove_kits: list[str] = Field(default_factory=list)
    km_mode: Optional[KmMode] = None
    include_second_driver: Optional[bool] = None
    include_parking_estimate: Optional[bool] = None
    stay_type: Optional[StayType] = None
    stay_parking_note: Optional[str] = Field(None, max_length=800)
    interstate_permit: Optional[bool] = None
    jlr_applicable: Optional[bool] = None
    show_negotiable: Optional[bool] = None
    negotiable_note: Optional[str] = Field(None, max_length=300)


class PromptEditRequest(BaseModel):
    prompt: str = Field(..., min_length=3, max_length=1000)


class PublicPromptEditRequest(BaseModel):
    prompt: str = Field(..., min_length=3, max_length=1000)
    itinerary: dict[str, Any]


class PublicSubmitRequest(BaseModel):
    guest_name: str = Field(..., min_length=2, max_length=160)
    guest_phone: str = Field(..., min_length=8, max_length=32)
    guest_email: Optional[str] = Field(None, max_length=160)
    notes: Optional[str] = Field(None, max_length=1000)
    itinerary: dict[str, Any]
    website: Optional[str] = Field(None, max_length=200)  # honeypot

    @field_validator("guest_name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        val = v.strip()
        if len(val) < 2:
            raise ValueError("Please enter your full name.")
        return val


class SendWhatsAppQuoteRequest(BaseModel):
    phone: Optional[str] = Field(None, max_length=32)
    message: Optional[str] = Field(None, max_length=2000)
    share_base_url: Optional[str] = Field(None, max_length=300)
