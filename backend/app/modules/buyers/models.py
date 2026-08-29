import enum
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class UserRole(str, enum.Enum):
    buyer = "buyer"
    admin = "admin"
    super_admin = "super_admin"


class UserStatus(str, enum.Enum):
    email_unverified = "email_unverified"
    pending_approval = "pending_approval"
    pending = "pending"
    active = "active"
    rejected = "rejected"
    suspended = "suspended"
    disabled = "disabled"


class User(Base):
    __tablename__ = "portal_users"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    business_name: Mapped[str] = mapped_column(String(160), nullable=False)
    contact_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str | None] = mapped_column(String(190), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    auth_user_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, unique=True, index=True
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="buyer")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    status_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status_changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    language_preference: Mapped[str] = mapped_column(
        String(2), nullable=False, default="en", server_default="en"
    )
    district: Mapped[str | None] = mapped_column(String(80), nullable=True)
    province: Mapped[str | None] = mapped_column(String(80), nullable=True)
    city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    street_address: Mapped[str | None] = mapped_column(String(255), nullable=True)
    business_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_active_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint(
            "status IN ('email_unverified','pending','pending_approval','active','rejected','suspended','disabled')",
            name="valid_status",
        ),
        Index(
            "ix_portal_users_email_lower",
            func.lower(email),
            unique=True,
            postgresql_where=email.is_not(None),
        ),
        Index(
            "ix_portal_users_phone",
            phone,
            unique=True,
            postgresql_where=phone.is_not(None),
        ),
    )


__all__ = ["User", "UserRole", "UserStatus"]
