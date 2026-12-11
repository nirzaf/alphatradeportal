"""Bind reviewed staff replies to the author, assignment and verified session at enqueue."""

from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.platform.auth.access import require_role
from app.platform.auth.normal_session import lock_normal_session, recheck_normal_session
from app.platform.auth.policy import require_permissions
from app.platform.settings.secrets import encrypt_secret

from .models import WhatsAppConversation
from .schemas import TextMessage


class ReviewedActor(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    actor: int
    role: Literal["admin", "super_admin"]
    sub: str = Field(min_length=1, max_length=128)
    session_id: str = Field(min_length=1, max_length=256)
    exp: int
    mfa: bool
    super_admin_elevated: bool
    super_admin_elevated_at: int | None
    super_admin_elevated_until: int | None

    @classmethod
    def capture(cls, admin, identity):
        return cls(
            actor=admin.id,
            role=admin.role,
            sub=identity["sub"],
            session_id=identity["session_id"],
            exp=identity["exp"],
            mfa=identity.get("mfa") is True,
            super_admin_elevated=identity.get("super_admin_elevated") is True,
            super_admin_elevated_at=identity.get("super_admin_elevated_at"),
            super_admin_elevated_until=identity.get("super_admin_elevated_until"),
        )

    async def require_current(self, db, *permissions):
        identity = self.model_dump(include=set(ReviewedActor.model_fields) - {"actor"})
        await lock_normal_session(identity, db)
        actor = await db.get(
            User, self.actor, with_for_update={"read": True}, populate_existing=True
        )
        if (
            actor is None
            or (actor.role, actor.auth_user_id, actor.status) != (self.role, self.sub, "active")
            or actor.password_change_required
        ):
            raise HTTPException(403)
        await require_role("admin")(actor, identity, db)
        await require_permissions(actor, db, *permissions)
        await recheck_normal_session(identity, db)


class _StaffReply(ReviewedActor):
    conversation: UUID
    version: int
    message: TextMessage


def seal_staff_reply(conversation, admin, identity, message: TextMessage) -> str:
    # Only previously verified authority facts. Never retain the JWT, a session
    # bearer token, support impersonation or arbitrary request fields.
    bound = _StaffReply(
        conversation=conversation.id,
        version=conversation.version,
        actor=admin.id,
        role=admin.role,
        sub=identity["sub"],
        session_id=identity["session_id"],
        exp=identity["exp"],
        mfa=identity.get("mfa") is True,
        super_admin_elevated=identity.get("super_admin_elevated") is True,
        super_admin_elevated_at=identity.get("super_admin_elevated_at"),
        super_admin_elevated_until=identity.get("super_admin_elevated_until"),
        message=message,
    )
    return encrypt_secret(bound.model_dump_json())


async def read_staff_reply(
    db: AsyncSession, conversation: WhatsAppConversation, raw: str
) -> TextMessage:
    bound = _StaffReply.model_validate_json(raw)
    if (conversation.id, conversation.version, conversation.assignee_id) != (
        bound.conversation,
        bound.version,
        bound.actor,
    ):
        raise HTTPException(403)
    await bound.require_current(db, "business.settings.manage", "buyers.read", "orders.manage")
    return bound.message
