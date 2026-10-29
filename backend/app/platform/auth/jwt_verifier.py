from typing import Annotated, Any

import httpx
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.exc import SQLAlchemyError

from app.platform.auth.jwks_cache import JwksCache, JwksUnavailable
from app.platform.auth.normal_session import validate_normal_session
from app.platform.auth.support import validate_support_grant
from app.platform.database.database import async_session
from app.platform.settings.config import settings

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/sign-in/email", auto_error=False)
jwks_cache = JwksCache(settings.auth_jwks_url)


async def verify_access_token(token: str) -> dict[str, Any]:
    try:
        header = jwt.get_unverified_header(token)
        if header.get("alg") != "EdDSA" or not header.get("kid"):
            raise ValueError("Unsupported token algorithm or key")
        jwk = await jwks_cache.get(str(header["kid"]))
        if jwk is None:
            raise ValueError("Unknown signing key")
        payload = jwt.decode(
            token,
            jwt.PyJWK.from_dict(jwk).key,
            algorithms=["EdDSA"],
            issuer=settings.auth_jwt_issuer,
            audience=settings.auth_jwt_audience,
            options={"require": ["sub", "exp", "iat", "iss", "aud"]},
        )
        subject = payload.get("sub")
        if not isinstance(subject, str) or not subject:
            raise ValueError("Missing subject")
        async with async_session() as db:
            if "support_session_id" in payload:
                await validate_support_grant(payload, db)
            else:
                await validate_normal_session(payload, db)
        return payload
    except SQLAlchemyError as exc:
        raise HTTPException(status_code=503, detail="AUTH_SESSION_UNAVAILABLE") from exc
    except (
        jwt.PyJWTError,
        KeyError,
        TypeError,
        ValueError,
        JwksUnavailable,
        httpx.HTTPError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token"
        ) from exc


async def get_current_identity(
    token: Annotated[str | None, Depends(oauth2_scheme)],
) -> dict[str, Any]:
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required"
        )
    return await verify_access_token(token)


CurrentIdentity = Annotated[dict[str, Any], Depends(get_current_identity)]
