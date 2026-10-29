"""Business-owned access policy. Authentication sessions remain auth-owned."""

from datetime import datetime
from typing import Literal

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class AccessRole(Base):
    __tablename__ = "access_roles"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str | None] = mapped_column(String(300))
    base_role: Mapped[Literal["admin", "catalog_staff"]] = mapped_column(String(20), nullable=False)
    is_system: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("portal_users.id"))
    updated_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("portal_users.id"))
    __table_args__ = (
        UniqueConstraint("base_role", "normalized_name", name="uq_access_roles_base_name"),
        CheckConstraint("base_role IN ('admin','catalog_staff')", name="access_role_persona"),
        CheckConstraint("version > 0", name="access_role_version"),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 80", name="access_role_name"),
    )


class AccessRolePermission(Base):
    __tablename__ = "access_role_permissions"
    access_role_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("access_roles.id"), primary_key=True
    )
    permission_code: Mapped[str] = mapped_column(String(80), primary_key=True)


class UserPermissionOverride(Base):
    __tablename__ = "user_permission_overrides"
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id"), primary_key=True
    )
    permission_code: Mapped[str] = mapped_column(String(80), primary_key=True)
    effect: Mapped[Literal["allow", "deny"]] = mapped_column(String(5), nullable=False)
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    changed_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id"), nullable=False
    )
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (
        CheckConstraint("effect IN ('allow','deny')", name="permission_override_effect"),
        CheckConstraint(
            "length(trim(reason)) BETWEEN 10 AND 500", name="permission_override_reason"
        ),
    )
