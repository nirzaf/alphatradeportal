from typing import Literal

from pydantic import BaseModel, EmailStr


class UserOut(BaseModel):
    id: int
    email: EmailStr | None = None
    name: str
    business_name: str
    contact_name: str
    phone: str | None = None
    phone_verified: bool = False
    email_verified: bool = False
    province: str | None = None
    district: str | None = None
    city: str | None = None
    street_address: str | None = None
    business_type: str | None = None
    role: str
    status: str
    language_preference: Literal["en", "ta", "si"] = "en"


class OnboardingProfile(BaseModel):
    business_name: str
    contact_name: str
    province: str | None = None
    district: str | None = None
    city: str | None = None
    street_address: str | None = None
    business_type: str | None = None
    language_preference: Literal["en", "ta", "si"] = "en"


class OnboardingStatus(BaseModel):
    status: str
    profile_required: bool
