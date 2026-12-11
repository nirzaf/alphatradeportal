"""Meta Flow encrypted envelope and v4 recipient proof, separate from Buyer authority."""

import base64
import hmac
import json
import os
import stat
from dataclasses import dataclass
from typing import Annotated, Literal

import jwt
from cryptography.exceptions import InvalidTag, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pydantic import Field, StringConstraints, ValidationError

from .schemas import Payload

MAX_FLOW_BYTES = 64 * 1024


class FlowExchange(Payload):
    version: Literal["3.0", "4.0"]
    action: Literal["ping", "INIT", "BACK", "data_exchange"]
    screen: Annotated[str, StringConstraints(pattern=r"^[A-Z_]{1,40}$")] | None = None
    flow_token: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")] | None = Field(
        default=None, repr=False
    )
    data: Annotated[dict, Field(max_length=32, repr=False)] = Field(default_factory=dict)
    flow_token_signature: str | None = Field(default=None, max_length=2048, repr=False)


def has_recipient_proof(exchange: FlowExchange, app_secret: str) -> bool:
    # Since Data API 4.0 Meta verifies the Flow initiator against the intended
    # recipient. Require the exact signed token in addition to the outer HMAC.
    # This is a provider proof, not a portal login or an authorization to order.
    if (
        exchange.version != "4.0"
        or not exchange.flow_token
        or not exchange.flow_token_signature
        or not app_secret
    ):
        return False
    try:
        claims = jwt.decode(
            exchange.flow_token_signature,
            app_secret,
            algorithms=["HS256"],
            options={"require": ["flow_token"]},
        )
        signed_token = claims["flow_token"]
        return isinstance(signed_token, str) and hmac.compare_digest(
            signed_token.encode(), exchange.flow_token.encode()
        )
    except (ValueError, jwt.PyJWTError):
        return False


class EncryptedEnvelope(Payload):
    encrypted_flow_data: str = Field(repr=False)
    encrypted_aes_key: str = Field(repr=False)
    initial_vector: str = Field(repr=False)


class FlowCipherError(ValueError):
    """Safe to report the status alone. Never attach the original input/exception."""


class FlowKeyUnavailable(ValueError):
    pass


def _load_key(path: str) -> rsa.RSAPrivateKey:
    try:
        if not os.path.isabs(path):
            raise ValueError
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        with os.fdopen(fd, "rb") as keyfile:
            info = os.fstat(fd)
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_mode & 0o077
                or info.st_uid not in (0, os.geteuid())
                or not 1 <= info.st_size <= 16384
            ):
                raise ValueError
            data = keyfile.read(16385)
            if len(data) != info.st_size:
                raise ValueError
        key = serialization.load_pem_private_key(data, password=None)
        if not isinstance(key, rsa.RSAPrivateKey) or key.key_size != 2048:
            raise ValueError
        return key
    except (ValueError, TypeError, OSError, UnsupportedAlgorithm):
        raise FlowKeyUnavailable() from None


@dataclass(frozen=True, slots=True, repr=False)
class FlowCipher:
    key: bytes
    iv: bytes

    def seal(self, payload: dict) -> str:
        body = json.dumps(
            payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode()
        if len(body) > MAX_FLOW_BYTES:
            raise ValueError("Flow response exceeds limit")
        inverse = bytes(octet ^ 255 for octet in self.iv)
        return base64.b64encode(AESGCM(self.key).encrypt(inverse, body, None)).decode("ascii")


def open_exchange(raw: bytes, key_path: str) -> tuple[FlowExchange, FlowCipher]:
    if len(raw) > MAX_FLOW_BYTES:
        raise FlowCipherError()
    try:
        envelope = EncryptedEnvelope.model_validate_json(raw)
        encrypted_key, iv, data = (
            base64.b64decode(field, validate=True)
            for field in (
                envelope.encrypted_aes_key,
                envelope.initial_vector,
                envelope.encrypted_flow_data,
            )
        )
        if len(iv) != 16 or len(encrypted_key) != 256 or len(data) < 17:
            raise ValueError
    except ValueError:
        raise FlowCipherError() from None
    private_key = _load_key(key_path)
    try:
        key = private_key.decrypt(
            encrypted_key,
            padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None),
        )
        if len(key) != 16:
            raise ValueError
        plain = AESGCM(key).decrypt(iv, data, None)
    except (ValueError, InvalidTag):
        raise FlowCipherError() from None
    try:
        return FlowExchange.model_validate_json(plain), FlowCipher(key, iv)
    except ValidationError:
        raise ValueError("Invalid Flow exchange") from None
