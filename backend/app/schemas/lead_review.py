"""Request bodies for the lead page's Type selector and "Valid enquiry?" card (lead_review_service, migration 169)."""
from typing import Literal, Optional

from pydantic import BaseModel, Field

LeadType = Literal["guest", "b2b", "partner", "vendor"]


class LeadTypeIn(BaseModel):
    lead_type: LeadType


ContactType = Literal["guest", "travel_agent", "partner_collab", "vendor", "other"]


class ContactTypeIn(BaseModel):
    """The PERSON's contact type (contact_types, migration 225); the same body dismisses a suggestion."""
    contact_type: ContactType


class ValidationIn(BaseModel):
    """A person's review. ``valid`` None clears the review (the enquiry is "not yet reviewed" again)."""
    valid: Optional[bool] = None
    dates_confirmed: Optional[bool] = None
    budget_fits: Optional[bool] = None
    clear_intent: Optional[bool] = None
    note: Optional[str] = Field(default=None, max_length=300)
