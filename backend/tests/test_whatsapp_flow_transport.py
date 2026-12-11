"""Provider-free interoperable Flow envelopes; synthetic key exists only in tmp_path."""

import base64
import hashlib
import hmac
import json
import os

import jwt
import pytest
from app.modules.whatsapp import flow_router
from app.modules.whatsapp.flow_crypto import MAX_FLOW_BYTES, FlowExchange, has_recipient_proof
from app.platform.settings.config import Settings
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr


@pytest.fixture
def flow(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-flow-key"
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    path.chmod(0o600)
    config = Settings(
        _env_file=None,
        environment="test",
        whatsapp_enabled=True,
        whatsapp_flows_enabled=True,
        whatsapp_waba_id="902",
        whatsapp_phone_number_id="901",
        whatsapp_flow_id="903",
        whatsapp_flow_private_key_file=str(path),
        whatsapp_app_secret=SecretStr("fixture"),
        whatsapp_access_token=SecretStr("fixture"),
        whatsapp_webhook_verify_token=SecretStr("fixture"),
        runtime_settings_encryption_key="fixture",
    )
    monkeypatch.setattr(flow_router, "settings", config)
    app = FastAPI()
    app.include_router(flow_router.router)

    def post(raw, *, signed=True):
        headers = (
            {"x-hub-signature-256": "sha256=" + hmac.digest(b"fixture", raw, hashlib.sha256).hex()}
            if signed
            else {}
        )
        return TestClient(app).post("/api/v1/webhooks/whatsapp/flows", content=raw, headers=headers)

    return path, key.public_key(), post


def test_private_flow_requires_exact_recipient_proof_not_just_a_signed_envelope():
    secret = "synthetic-only-provider-hmac-key-with-32-bytes"
    flow_token = "t" * 43

    def checked(claims, *, key=secret, version="4.0", algorithm="HS256"):
        exchange = FlowExchange(
            version=version,
            action="INIT",
            flow_token=flow_token,
            flow_token_signature=jwt.encode(claims, key, algorithm=algorithm),
        )
        return has_recipient_proof(exchange, secret)

    assert checked({"flow_token": flow_token})
    assert not checked({"flow_token": "s" * 43})
    assert not checked({"sub": flow_token})
    assert not checked({"flow_token": flow_token}, key="different-test-only-secret-with-32-bytes")
    assert not checked({"flow_token": flow_token}, version="3.0")
    assert not checked(
        {"flow_token": flow_token},
        algorithm="HS384",
        key="long-key-for-synthetic-hmac-protocol-test-only-0123456789",
    )


def envelope(public_key, plaintext):
    key, iv = os.urandom(16), os.urandom(16)
    aes = Cipher(algorithms.AES(key), modes.GCM(iv)).encryptor()
    encrypted = aes.update(json.dumps(plaintext).encode()) + aes.finalize() + aes.tag
    wrapped = public_key.encrypt(
        key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)
    )
    fields = {
        k: base64.b64encode(v).decode()
        for k, v in {
            "encrypted_flow_data": encrypted,
            "encrypted_aes_key": wrapped,
            "initial_vector": iv,
        }.items()
    }
    return json.dumps(fields).encode(), key, iv


@pytest.mark.parametrize(
    ("action", "data", "expected"),
    [
        ("ping", {}, {"status": "active"}),
        (
            "data_exchange",
            {"error": "client_error", "error_message": "sensitive fixture"},
            {"acknowledged": True},
        ),
    ],
)
def test_exchange_responds_only_with_base64_ciphertext_and_inverted_iv(
    flow, action, data, expected
):
    _, public, post = flow
    raw, key, iv = envelope(
        public, {"version": "3.0", "action": action, "flow_token": "a" * 43, "data": data}
    )
    response = post(raw)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    packed = base64.b64decode(response.content, validate=True)
    decrypt = Cipher(
        algorithms.AES(key), modes.GCM(bytes(255 - x for x in iv), packed[-16:])
    ).decryptor()
    assert json.loads(decrypt.update(packed[:-16]) + decrypt.finalize()) == {"data": expected}


def test_flow_signature_and_body_limits_precede_key_io_and_decryption(flow, monkeypatch):
    _, _, post = flow

    def forbidden(*_):
        pytest.fail("read key or decrypted an unauthenticated request")

    monkeypatch.setattr(flow_router, "open_exchange", forbidden)
    assert post(b"malformed", signed=False).status_code == 432
    assert post(b"x" * (MAX_FLOW_BYTES + 1)).status_code == 413
    monkeypatch.setattr(flow_router.settings, "whatsapp_flows_enabled", False)
    assert post(b"irrelevant").status_code == 404


def test_invalid_envelope_tag_protocol_and_key_fail_closed(flow, monkeypatch, tmp_path):
    path, public, post = flow
    raw, _, _ = envelope(public, {"action": "ping", "version": "3.0"})
    assert post(b"{}").status_code == 421
    data = json.loads(raw)
    packed = bytearray(base64.b64decode(data["encrypted_flow_data"]))
    packed[-1] ^= 1
    data["encrypted_flow_data"] = base64.b64encode(packed).decode()
    assert post(json.dumps(data).encode()).status_code == 421
    assert post(envelope(public, {"version": "9.0", "action": "ping"})[0]).status_code == 400
    assert post(envelope(public, {"version": "3.0", "action": "INIT"})[0]).status_code == 427
    symlink = tmp_path / "link"
    symlink.symlink_to(path)
    monkeypatch.setattr(flow_router.settings, "whatsapp_flow_private_key_file", str(symlink))
    assert post(raw).status_code == 503
    monkeypatch.setattr(flow_router.settings, "whatsapp_flow_private_key_file", str(path))
    path.chmod(0o644)
    assert post(raw).status_code == 503
    path.chmod(0o600)
    path.write_bytes(b"invalid")
    assert post(raw).status_code == 503
