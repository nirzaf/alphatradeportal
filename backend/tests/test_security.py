import base64
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock

import jwt
import pytest
from app.platform.auth.jwks_cache import JwksCache
from app.platform.auth.jwt_verifier import verify_access_token
from app.platform.settings.config import settings
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def jwk_for(public_key: Ed25519PrivateKey, kid: str) -> dict[str, str]:
    raw = public_key.public_key().public_bytes_raw()
    return {
        "kid": kid,
        "kty": "OKP",
        "crv": "Ed25519",
        "alg": "EdDSA",
        "use": "sig",
        "x": base64.urlsafe_b64encode(raw).rstrip(b"=").decode(),
    }


@pytest.mark.asyncio
async def test_verify_access_token_validates_ed25519_claims(monkeypatch):
    private_key = Ed25519PrivateKey.generate()
    kid = "test-key"
    monkeypatch.setattr(
        "app.platform.auth.jwt_verifier.jwks_cache.get",
        lambda _kid: _get_jwk(jwk_for(private_key, kid), _kid),
    )
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {
            "sub": "auth-user-1",
            "email": "buyer@example.com",
            "mfa": False,
            "iat": now,
            "exp": now + timedelta(minutes=5),
            "iss": settings.auth_jwt_issuer,
            "aud": settings.auth_jwt_audience,
        },
        private_key,
        algorithm="EdDSA",
        headers={"kid": kid},
    )

    payload = await verify_access_token(token)

    assert payload["sub"] == "auth-user-1"
    assert payload["aud"] == settings.auth_jwt_audience


@pytest.mark.asyncio
async def test_verify_access_token_checks_live_support_grants(monkeypatch):
    private_key = Ed25519PrivateKey.generate()
    kid = "support-key"
    monkeypatch.setattr(
        "app.platform.auth.jwt_verifier.jwks_cache.get",
        lambda _kid: _get_jwk(jwk_for(private_key, kid), _kid),
    )
    validate = AsyncMock()

    class SessionContext:
        async def __aenter__(self):
            return object()

        async def __aexit__(self, *_args):
            return None

    monkeypatch.setattr("app.platform.auth.jwt_verifier.validate_support_grant", validate)
    monkeypatch.setattr("app.platform.auth.jwt_verifier.async_session", lambda: SessionContext())
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {
            "sub": "target-user",
            "support_session_id": "support-session",
            "iat": now,
            "exp": now + timedelta(minutes=5),
            "iss": settings.auth_jwt_issuer,
            "aud": settings.auth_jwt_audience,
        },
        private_key,
        algorithm="EdDSA",
        headers={"kid": kid},
    )

    await verify_access_token(token)
    validate.assert_awaited_once()


@pytest.mark.asyncio
async def test_verify_access_token_rejects_wrong_issuer(monkeypatch):
    private_key = Ed25519PrivateKey.generate()
    kid = "test-key"
    monkeypatch.setattr(
        "app.platform.auth.jwt_verifier.jwks_cache.get",
        lambda _kid: _get_jwk(jwk_for(private_key, kid), _kid),
    )
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {
            "sub": "auth-user-1",
            "iat": now,
            "exp": now + timedelta(minutes=5),
            "iss": "https://wrong.example",
            "aud": settings.auth_jwt_audience,
        },
        private_key,
        algorithm="EdDSA",
        headers={"kid": kid},
    )

    with pytest.raises(Exception) as error:
        await verify_access_token(token)
    assert getattr(error.value, "status_code", None) == 401


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("claim_overrides", "description"),
    [
        ({"exp": datetime.now(timezone.utc) - timedelta(minutes=1)}, "expired"),
        ({"aud": "wrong-audience"}, "wrong audience"),
    ],
)
async def test_verify_access_token_rejects_invalid_time_or_audience(
    monkeypatch, claim_overrides, description
):
    private_key = Ed25519PrivateKey.generate()
    kid = f"test-{description}"
    monkeypatch.setattr(
        "app.platform.auth.jwt_verifier.jwks_cache.get",
        lambda _kid: _get_jwk(jwk_for(private_key, kid), _kid),
    )
    now = datetime.now(timezone.utc)
    claims = {
        "sub": "auth-user-1",
        "iat": now,
        "exp": now + timedelta(minutes=5),
        "iss": settings.auth_jwt_issuer,
        "aud": settings.auth_jwt_audience,
        **claim_overrides,
    }
    token = jwt.encode(claims, private_key, algorithm="EdDSA", headers={"kid": kid})

    with pytest.raises(Exception) as error:
        await verify_access_token(token)
    assert getattr(error.value, "status_code", None) == 401


@pytest.mark.asyncio
async def test_unfamiliar_signing_key_forces_jwks_refresh(monkeypatch):
    cache = JwksCache("https://auth.test/api/auth/jwks", ttl_seconds=900)
    old_key = {"kid": "old-key"}
    rotated_key = {"kid": "rotated-key"}
    fetches = 0

    async def fetch_keys():
        nonlocal fetches
        fetches += 1
        return (
            {"old-key": old_key}
            if fetches == 1
            else {"old-key": old_key, "rotated-key": rotated_key}
        )

    monkeypatch.setattr(cache, "_fetch", fetch_keys)

    assert await cache.get("old-key") == old_key
    assert await cache.get("rotated-key") == rotated_key
    assert fetches == 2


@pytest.mark.asyncio
async def test_random_unknown_kids_cannot_force_a_jwks_fetch_per_request(monkeypatch):
    cache = JwksCache("https://auth.test/api/auth/jwks", ttl_seconds=900)
    current_key = {"kid": "current-key"}
    fetches = 0

    async def fetch_keys():
        nonlocal fetches
        fetches += 1
        return {"current-key": current_key}

    monkeypatch.setattr(cache, "_fetch", fetch_keys)

    assert await cache.get("current-key") == current_key
    for attempt in range(20):
        assert await cache.get(f"forged-{attempt}") is None
    # Only the first unfamiliar kid may look for a rotated key in this window.
    assert fetches == 2
    assert await cache.get("current-key") == current_key

    cache._unknown_kid_refreshed_at -= cache.min_unknown_kid_refresh_seconds
    assert await cache.get("forged-after-window") is None
    assert fetches == 3
    # Earlier misses stay negatively cached across that refresh.
    assert await cache.get("forged-0") is None
    assert fetches == 3


@pytest.mark.asyncio
async def test_rotated_unknown_kid_refreshes_jwks_and_then_verifies(monkeypatch):
    old_private_key = Ed25519PrivateKey.generate()
    rotated_private_key = Ed25519PrivateKey.generate()
    old_jwk = jwk_for(old_private_key, "old-key")
    rotated_jwk = jwk_for(rotated_private_key, "rotated-key")
    cache = JwksCache("https://auth.test/api/auth/jwks", ttl_seconds=900)
    fetches = 0

    async def fetch_keys():
        nonlocal fetches
        fetches += 1
        return (
            {"old-key": old_jwk}
            if fetches == 1
            else {
                "old-key": old_jwk,
                "rotated-key": rotated_jwk,
            }
        )

    monkeypatch.setattr(cache, "_fetch", fetch_keys)
    monkeypatch.setattr("app.platform.auth.jwt_verifier.jwks_cache", cache)
    assert await cache.get("old-key") == old_jwk

    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {
            "sub": "rotated-user",
            "iat": now,
            "exp": now + timedelta(minutes=5),
            "iss": settings.auth_jwt_issuer,
            "aud": settings.auth_jwt_audience,
        },
        rotated_private_key,
        algorithm="EdDSA",
        headers={"kid": "rotated-key"},
    )

    payload = await verify_access_token(token)
    assert payload["sub"] == "rotated-user"
    assert fetches == 2


async def _get_jwk(jwk: dict[str, str], kid: str) -> dict[str, str] | None:
    return jwk if kid == jwk["kid"] else None
