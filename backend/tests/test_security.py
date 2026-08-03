import base64
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.config import settings
from app.security.jwt_verifier import verify_access_token


def jwk_for(public_key: Ed25519PrivateKey, kid: str) -> dict[str, str]:
    raw = public_key.public_key().public_bytes_raw()
    return {"kid": kid, "kty": "OKP", "crv": "Ed25519", "alg": "EdDSA", "use": "sig", "x": base64.urlsafe_b64encode(raw).rstrip(b"=").decode()}


@pytest.mark.asyncio
async def test_verify_access_token_validates_ed25519_claims(monkeypatch):
    private_key = Ed25519PrivateKey.generate()
    kid = "test-key"
    monkeypatch.setattr("app.security.jwt_verifier.jwks_cache.get", lambda _kid: _get_jwk(jwk_for(private_key, kid), _kid))
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {"sub": "auth-user-1", "email": "buyer@example.com", "mfa": False, "iat": now, "exp": now + timedelta(minutes=5), "iss": settings.auth_jwt_issuer, "aud": settings.auth_jwt_audience},
        private_key,
        algorithm="EdDSA",
        headers={"kid": kid},
    )

    payload = await verify_access_token(token)

    assert payload["sub"] == "auth-user-1"
    assert payload["aud"] == settings.auth_jwt_audience


@pytest.mark.asyncio
async def test_verify_access_token_rejects_wrong_issuer(monkeypatch):
    private_key = Ed25519PrivateKey.generate()
    kid = "test-key"
    monkeypatch.setattr("app.security.jwt_verifier.jwks_cache.get", lambda _kid: _get_jwk(jwk_for(private_key, kid), _kid))
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {"sub": "auth-user-1", "iat": now, "exp": now + timedelta(minutes=5), "iss": "https://wrong.example", "aud": settings.auth_jwt_audience},
        private_key,
        algorithm="EdDSA",
        headers={"kid": kid},
    )

    with pytest.raises(Exception) as error:
        await verify_access_token(token)
    assert getattr(error.value, "status_code", None) == 401


async def _get_jwk(jwk: dict[str, str], kid: str) -> dict[str, str] | None:
    return jwk if kid == jwk["kid"] else None
