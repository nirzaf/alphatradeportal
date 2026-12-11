"""Explicit current authority for internal Buyer commerce services."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.identity import AuthenticatedUser


@dataclass(frozen=True, slots=True)
class BuyerCommerceAuthority:
    """An internal capability issued by an authenticated channel boundary."""

    buyer: AuthenticatedUser
    recheck: Callable[[AsyncSession], Awaitable[None]]

    async def require_current(self, db: AsyncSession) -> AuthenticatedUser:
        await self.recheck(db)
        return self.buyer
