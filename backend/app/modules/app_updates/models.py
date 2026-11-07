from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class AppUpdateRequest(Base):
    __tablename__ = "app_update_requests"
    __table_args__ = (
        CheckConstraint("portal IN ('buyer','admin','super_admin')", name="valid_portal"),
        CheckConstraint(
            "deployment_generation <> '' AND length(deployment_generation) <= 96",
            name="valid_generation",
        ),
    )

    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), primary_key=True
    )
    portal: Mapped[str] = mapped_column(String(20), primary_key=True)
    deployment_generation: Mapped[str] = mapped_column(String(96), nullable=False)
    requested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
