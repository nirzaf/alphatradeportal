"""Bounded private details accepted by both chat and Flow; never profile writes."""

from datetime import date
from typing import Annotated

from pydantic import StringConstraints, field_validator

from .schemas import Payload

_Address = Annotated[str, StringConstraints(min_length=1, max_length=500, strip_whitespace=True)]
_ShortText = Annotated[str, StringConstraints(min_length=1, max_length=80, strip_whitespace=True)]


class CheckoutDetails(Payload):
    delivery_address: _Address | None = None
    billing_address: _Address | None = None
    po_reference: _ShortText | None = None
    payment_terms: _ShortText | None = None
    requested_delivery_date: date | None = None
    notes: (
        Annotated[str, StringConstraints(min_length=1, max_length=1000, strip_whitespace=True)]
        | None
    ) = None

    @field_validator(
        "delivery_address", "billing_address", "po_reference", "payment_terms", "notes"
    )
    @classmethod
    def printable_text(cls, value: str | None) -> str | None:
        if value is not None and any(ord(ch) < 32 and ch != "\n" for ch in value):
            raise ValueError("Invalid order details")
        return value
