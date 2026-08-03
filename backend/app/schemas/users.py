from pydantic import BaseModel, EmailStr


class UserOut(BaseModel):
    id: int
    email: EmailStr
    name: str
    role: str
    status: str


class OnboardingProfile(BaseModel):
    business_name: str
    contact_name: str
    phone: str | None = None
    district: str | None = None
    business_type: str | None = None


class OnboardingStatus(BaseModel):
    status: str
    profile_required: bool
