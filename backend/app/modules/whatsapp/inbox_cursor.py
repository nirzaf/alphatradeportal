"""Short-lived keyset cursor. Neither principal nor filter criteria travel in cleartext."""

import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException

from app.platform.settings.config import Settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .schemas import Payload


class _Anchor(Payload):
    scope: str
    at: datetime
    id: UUID
    expires_at: datetime


def inbox_scope(config: Settings, actor: int, session: str, *criteria: object) -> str:
    data = json.dumps(
        [actor, session, config.whatsapp_phone_number_id, *criteria], separators=(",", ":")
    )
    return hmac.digest(
        config.runtime_settings_encryption_key.encode(),
        b"whatsapp-inbox-cursor/v1\0" + data.encode(),
        hashlib.sha256,
    ).hex()


def page_token(scope: str, at: datetime, row_id: UUID) -> str:
    return encrypt_secret(
        _Anchor(
            scope=scope, at=at, id=row_id, expires_at=datetime.now(UTC) + timedelta(minutes=10)
        ).model_dump_json()
    )


def read_anchor(cursor: str, scope: str) -> tuple[datetime, UUID]:
    try:
        value = _Anchor.model_validate_json(decrypt_secret(cursor) or "")
        if (
            value.expires_at.tzinfo is None
            or value.at.tzinfo is None
            or value.expires_at <= datetime.now(UTC)
            or not hmac.compare_digest(value.scope, scope)
        ):
            raise ValueError
        return value.at, value.id
    except (TypeError, ValueError):
        raise HTTPException(422, detail="WA_INBOX_CURSOR_INVALID") from None
