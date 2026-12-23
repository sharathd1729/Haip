"""Invoice details (seller profile) and invoice API shapes.

The seller profile lives in ``tenants.brand_config["invoice_profile"]``; booking payment automation switches live in
``brand_config["payments"]``. Both are validated here so the settings page and the invoice code read one shape.
"""
from __future__ import annotations

import re
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

# GST state codes (first two digits of a GSTIN, and the "place of supply" code on an invoice).
GST_STATES: dict[str, str] = {
    "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
    "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
    "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
    "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
    "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
    "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
    "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
    "97": "Other Territory",
}

_GSTIN_RE = re.compile(r"^(\d{2})([A-Z]{5}\d{4}[A-Z])([1-9A-Z])Z([0-9A-Z])$")
_GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_PREFIX_RE = re.compile(r"^[A-Z0-9][A-Z0-9-]{0,9}$")
_SAC_RE = re.compile(r"^\d{4,8}$")


def gstin_check_char(first14: str) -> str:
    """The GSTIN check character (mod-36 weighted sum over the first 14 characters)."""
    total = 0
    for i, ch in enumerate(first14):
        product = _GSTIN_CHARS.index(ch) * (2 if i % 2 else 1)
        total += product // 36 + product % 36
    return _GSTIN_CHARS[(36 - total % 36) % 36]


def gstin_problem(value: str) -> Optional[str]:
    """Why a GSTIN is not valid, in plain words, or None when it is."""
    v = (value or "").strip().upper()
    if len(v) != 15:
        return "A GSTIN has exactly 15 characters."
    m = _GSTIN_RE.match(v)
    if not m:
        return "That is not the GSTIN format (2-digit state code, 10-character PAN, entity number, Z, check character)."
    if m.group(1) not in GST_STATES:
        return f"{m.group(1)} is not a GST state code."
    if gstin_check_char(v[:14]) != v[14]:
        return "The last character of this GSTIN does not match the rest. Check it for a typing mistake."
    return None


class BankDetails(BaseModel):
    """Where the business wants to be paid, printed on invoices. A UPI or bank payment does not record itself in HAIP."""
    account_name: Optional[str] = Field(None, max_length=100)
    bank_name: Optional[str] = Field(None, max_length=100)
    account_number: Optional[str] = Field(None, max_length=20)
    ifsc: Optional[str] = Field(None, max_length=11)
    upi_id: Optional[str] = Field(None, max_length=80)

    @field_validator("*", mode="before")
    @classmethod
    def _strip(cls, v):
        return (str(v).strip() or None) if v is not None else None

    @field_validator("account_number")
    @classmethod
    def _account(cls, v):
        if v and not re.fullmatch(r"\d{6,20}", v):
            raise ValueError("The account number is 6 to 20 digits.")
        return v

    @field_validator("ifsc")
    @classmethod
    def _ifsc(cls, v):
        if v and not re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", v.upper()):
            raise ValueError("An IFSC looks like ABCD0123456.")
        return v.upper() if v else None

    @field_validator("upi_id")
    @classmethod
    def _upi(cls, v):
        if v and not re.fullmatch(r"[\w.-]{2,}@[A-Za-z][\w.-]+", v):
            raise ValueError("A UPI ID looks like name@bank.")
        return v


class InvoiceLabels(BaseModel):
    """The business's own words for the headings; empty = HAIP's. The title is not here: GST law names it."""
    billed_to: Optional[str] = Field(None, max_length=40)
    item: Optional[str] = Field(None, max_length=40)
    amount: Optional[str] = Field(None, max_length=40)
    balance_due: Optional[str] = Field(None, max_length=40)
    terms: Optional[str] = Field(None, max_length=40)


class InvoiceDesign(BaseModel):
    """How invoices and receipts look. An issued document keeps the design it was issued with."""
    style: Literal["classic", "band", "minimal"] = "classic"
    color: str = "#1E7A5A"
    show_phone: bool = True
    show_email: bool = True
    show_booking_ref: bool = True
    show_received: bool = True
    show_upi_qr: bool = False
    labels: InvoiceLabels = Field(default_factory=InvoiceLabels)
    terms: Optional[str] = Field(None, max_length=1500)
    bank: BankDetails = Field(default_factory=BankDetails)
    signatory: Optional[str] = Field(None, max_length=100)
    signature_key: Optional[str] = Field(None, max_length=300)   # uploaded via POST /settings/invoice-profile/signature

    @field_validator("color")
    @classmethod
    def _color(cls, v):
        if not re.fullmatch(r"#[0-9A-Fa-f]{6}", v or ""):
            raise ValueError("Pick a colour.")
        return v.upper()


class InvoiceProfile(BaseModel):
    """What the business prints on its invoices. Everything is optional so a half-filled profile can be saved;
    ``missing_for_invoice()`` says what an invoice still needs."""
    legal_name: Optional[str] = Field(None, max_length=200)
    gstin: Optional[str] = Field(None, max_length=15)
    address: Optional[str] = Field(None, max_length=500)
    state_code: Optional[str] = Field(None, max_length=2)       # seller state = default place of supply
    sac_code: Optional[str] = Field(None, max_length=8)
    gst_rate: float = Field(12.0, ge=0, le=28)                  # percent; booking amounts include it
    invoice_prefix: str = Field("INV", max_length=10)
    receipt_prefix: str = Field("RCPT", max_length=10)
    logo_key: Optional[str] = Field(None, max_length=300)       # uploaded via POST /settings/invoice-profile/logo
    use_branding_logo: bool = True                              # fall back to Branding's logo when no logo_key
    # The business's own line at the foot of every invoice and quote (e.g. what is billed separately). Workspace data, never a
    # code default: one client's terms must not print on another's invoices.
    invoice_note: Optional[str] = Field(None, max_length=500)
    design: InvoiceDesign = Field(default_factory=InvoiceDesign)

    @field_validator("legal_name", "address", "gstin", "sac_code", "state_code", "invoice_note", mode="before")
    @classmethod
    def _strip(cls, v):
        if v is None:
            return None
        v = str(v).strip()
        return v or None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, v):
        if v is None:
            return None
        v = v.upper()
        problem = gstin_problem(v)
        if problem:
            raise ValueError(problem)
        return v

    @field_validator("state_code")
    @classmethod
    def _state(cls, v):
        if v is None:
            return None
        v = v.zfill(2)
        if v not in GST_STATES:
            raise ValueError("Pick a state from the list.")
        return v

    @field_validator("sac_code")
    @classmethod
    def _sac(cls, v):
        if v is not None and not _SAC_RE.match(v):
            raise ValueError("A SAC code is 4 to 8 digits, e.g. 9964.")
        return v

    @field_validator("invoice_prefix", "receipt_prefix")
    @classmethod
    def _prefix(cls, v):
        v = (v or "").strip().upper()
        if not _PREFIX_RE.match(v):
            raise ValueError("Use 1 to 10 letters, digits or dashes, e.g. INV or STAY-INV.")
        return v

    @model_validator(mode="after")
    def _gstin_matches_state(self):
        if self.gstin and self.state_code and self.gstin[:2] != self.state_code:
            raise ValueError(f"This GSTIN is registered in {GST_STATES.get(self.gstin[:2], self.gstin[:2])}, "
                             f"but the state chosen is {GST_STATES[self.state_code]}.")
        if self.gstin and not self.state_code:
            self.state_code = self.gstin[:2]
        if self.invoice_prefix == self.receipt_prefix:
            raise ValueError("Invoices and receipts need different prefixes so their numbers never clash.")
        return self

    def missing_for_invoice(self) -> list[str]:
        out = []
        if not self.legal_name:
            out.append("legal name")
        if not self.address:
            out.append("address")
        if not self.state_code:
            out.append("state")
        return out


class PaymentAutomation(BaseModel):
    """``brand_config["payments"]``: switches for what HAIP does around booking payments."""
    # daily: balance due in 3 days -> link + ratha_balance_due_v1, once per instalment. None = the owner never chose:
    # ON while Razorpay is connected AND the template is approved (balance_reminder_service.switched_on). False always wins.
    auto_balance_reminder: Optional[bool] = None
    # How long a new booking with nothing paid keeps its dates before it is cancelled (booking_hold_service). None = no limit.
    hold_hours: Optional[int] = Field(None, ge=1, le=720)


class InvoiceSettingsIn(BaseModel):
    profile: InvoiceProfile
    payments: Optional[PaymentAutomation] = None


class BillTo(BaseModel):
    """A company the booking's invoices are billed to instead of the guest. Nothing filled in = the guest again."""
    company: Optional[str] = Field(None, max_length=200)
    address: Optional[str] = Field(None, max_length=500)
    gstin: Optional[str] = Field(None, max_length=15)

    @field_validator("*", mode="before")
    @classmethod
    def _strip(cls, v):
        return (str(v).strip() or None) if v is not None else None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, v):
        if v and (problem := gstin_problem(v)):
            raise ValueError(problem)
        return v.upper() if v else None

    @model_validator(mode="after")
    def _named(self):
        if not self.company and (self.address or self.gstin):
            raise ValueError("Add the company name.")
        return self


class ReissueRequest(BaseModel):
    """Issue a fresh invoice for the booking as it stands now; the current one (if any) becomes superseded."""
    place_of_supply: Optional[str] = Field(None, max_length=2)     # GST state code of the guest; default: seller state
    buyer_gstin: Optional[str] = Field(None, max_length=15)
    reason: Optional[str] = Field(None, max_length=300)

    @field_validator("place_of_supply")
    @classmethod
    def _pos(cls, v):
        if not v:
            return None
        v = v.strip().zfill(2)
        if v not in GST_STATES:
            raise ValueError("Pick a state from the list.")
        return v

    @field_validator("buyer_gstin")
    @classmethod
    def _buyer(cls, v):
        if not v or not v.strip():
            return None
        v = v.strip().upper()
        problem = gstin_problem(v)
        if problem:
            raise ValueError(problem)
        return v
