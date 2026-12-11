"""Outbox is authoritative; display and campaign rows are projections, never send triggers."""

from uuid import uuid4

from sqlalchemy import update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from .models import WhatsAppCampaignRecipient, WhatsAppMessage, WhatsAppOutbox


async def enqueue_with_history(db: AsyncSession, **fields) -> None:
    """Create the stable job and its single non-sensitive history row atomically."""
    row = await db.scalar(
        insert(WhatsAppOutbox)
        .values(**fields)
        .on_conflict_do_nothing(index_elements=[WhatsAppOutbox.delivery_key])
        .returning(WhatsAppOutbox)
    )
    if row is not None:
        await project_receipt(db, row)


async def project_receipt(db: AsyncSession, row: WhatsAppOutbox) -> None:
    # Don't copy the transport payload: even a text-only message can contain a
    # link challenge, checkout address or other private capability. Staff reply
    # display text, if retained, is written only by its reviewed enqueue path.
    fields = {
        "status": row.status,
        "provider_message_id": row.provider_message_id,
        "error_code": row.error_code,
    }
    await db.execute(
        insert(WhatsAppMessage)
        .values(
            id=uuid4(),
            conversation_id=row.conversation_id,
            phone_number_id=row.phone_number_id,
            direction="outbound",
            outbox_id=row.id,
            message_type=row.payload_kind,
            **fields,
        )
        .on_conflict_do_update(index_elements=[WhatsAppMessage.outbox_id], set_=fields)
    )
    if row.status not in {"queued", "claimed", "sending"}:
        await db.execute(
            update(WhatsAppCampaignRecipient)
            .where(WhatsAppCampaignRecipient.outbox_id == row.id)
            .values(status=row.status)
        )


async def finish_outbox(db: AsyncSession, row: WhatsAppOutbox, status: str, error: str | None):
    row.status = status
    row.error_code = error
    row.payload_ciphertext = None
    row.lease_token = None
    row.lease_expires_at = None
    await project_receipt(db, row)
