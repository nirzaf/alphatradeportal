import enum
from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class UserRole(str, enum.Enum):
    buyer = "buyer"
    admin = "admin"
    catalog_staff = "catalog_staff"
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
    business_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    contact_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    email: Mapped[str | None] = mapped_column(String(190), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    auth_user_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, unique=True, index=True
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="buyer")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    password_change_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    access_role_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("access_roles.id"), nullable=True, index=True
    )
    access_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    sessions_valid_after: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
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
    sales_owner_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=True
    )
    sales_assignment_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    business_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_active_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint(
            "role = 'buyer' OR (business_name IS NOT NULL AND contact_name IS NOT NULL)",
            name="staff_names_required",
        ),
        CheckConstraint("sales_assignment_version > 0", name="buyer_sales_assignment_version"),
        CheckConstraint("access_version > 0", name="user_access_version"),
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


class SavedProduct(Base):
    """A Buyer-owned saved catalog product."""

    __tablename__ = "buyer_saved_products"
    __table_args__ = (
        UniqueConstraint("buyer_id", "product_id", name="uq_buyer_saved_products_owner_product"),
        Index("ix_buyer_saved_products_buyer_created", "buyer_id", "created_at"),
    )

    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), primary_key=True
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DraftCart(Base):
    """The latest Buyer cart snapshot; it never reserves inventory."""

    __tablename__ = "buyer_draft_carts"

    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), primary_key=True
    )
    items_json: Mapped[list[dict[str, int]]] = mapped_column(JSON, nullable=False, default=list)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class BuyerNotificationPreference(Base):
    """Buyer choices applied when promotional and stock-alert messages are queued."""

    __tablename__ = "buyer_notification_preferences"

    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), primary_key=True
    )
    promotional_in_app: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    promotional_email: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    promotional_sms: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    stock_alert_in_app: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    stock_alert_email: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    stock_alert_sms: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    order_update_in_app: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    order_update_email: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    order_update_sms: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


__all__ = [
    "BuyerNotificationPreference",
    "DraftCart",
    "SavedProduct",
    "User",
    "UserRole",
    "UserStatus",
]
