import hashlib
import hmac

import pytest
from app.modules.whatsapp.persistence import payload_digest
from app.modules.whatsapp.schemas import TextMessage
from app.platform.settings.config import Settings


def test_payload_digest_is_canonical_keyed_and_domain_separated():
    config = Settings(_env_file=None, runtime_settings_encryption_key="wc002-test-key")
    payload = TextMessage(body="தமிழ்")
    canonical = '{"body":"தமிழ்","kind":"text"}'.encode()
    expected = hmac.digest(
        b"wc002-test-key", b"whatsapp-outbox-payload/v1\0" + canonical, "sha256"
    ).hex()
    assert payload_digest(payload, config=config) == expected
    assert payload_digest(TextMessage.model_validate_json(canonical), config=config) == expected
    assert expected != hashlib.sha256(canonical).hexdigest()
    assert payload_digest(TextMessage(body=payload.body + " "), config=config) != expected
    assert (
        payload_digest(
            payload, config=config.model_copy(update={"runtime_settings_encryption_key": "other"})
        )
        != expected
    )


def test_empty_encryption_key_does_not_mint_a_replay_identity():
    config = Settings(
        _env_file=None,
        runtime_settings_encryption_key=" ",
        internal_auth_admin_token="not-a-digest-key",
    )
    with pytest.raises(ValueError, match="stable encryption key"):
        payload_digest(TextMessage(body="synthetic"), config=config)
