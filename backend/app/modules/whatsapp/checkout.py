"""Immutable checkout review and durable canonical order receipt."""

from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import read_draft_cart
from app.modules.catalog.public import PriceQuoteIn, PriceQuoteOut, quote_buyer_commerce
from app.modules.orders.public import Order, OrderCreate, submit_channel_order
from app.platform.auth.policy import policy_lock
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .authority import linked_buyer_authority
from .checkout_details import CheckoutDetails, _Address
from .models import (
    WhatsAppBuyerLink,
    WhatsAppCheckoutIntent,
    WhatsAppConversation,
    WhatsAppOrderAttribution,
)
from .schemas import Payload


class _ReviewedCheckout(Payload):
    version: Literal[2]
    intent_id: UUID
    conversation_id: UUID
    buyer_id: int
    link_id: UUID
    link_version: int
    cart_version: int
    pricing_revision: int
    offer_boundary: datetime | None
    expires_at: datetime
    delivery_default: bool
    billing_default: bool
    profile_address: _Address | None
    order: OrderCreate


def _snapshot(intent: WhatsAppCheckoutIntent) -> _ReviewedCheckout:
    try:
        review = _ReviewedCheckout.model_validate_json(
            decrypt_secret(intent.snapshot_ciphertext) or ""
        )
    except (ValidationError, ValueError):
        raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE") from None
    if (
        (
            review.intent_id,
            review.conversation_id,
            review.link_id,
            review.buyer_id,
            review.cart_version,
            str(review.pricing_revision),
            review.offer_boundary,
            review.expires_at,
        )
        != (
            intent.id,
            intent.conversation_id,
            intent.link_id,
            intent.buyer_id,
            intent.cart_version,
            intent.quote_revision,
            intent.offer_boundary,
            intent.expires_at,
        )
        or not review.order.delivery_address
        or not review.order.billing_address
        or (review.delivery_default and review.profile_address != review.order.delivery_address)
        or (review.billing_default and review.profile_address != review.order.billing_address)
        or (review.profile_address is not None)
        != (review.delivery_default or review.billing_default)
    ):
        raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
    return review


def reviewed_order(intent: WhatsAppCheckoutIntent) -> OrderCreate:
    """For private review rendering only; never copy addresses to display history."""
    return _snapshot(intent).order


def reviewed_details(intent: WhatsAppCheckoutIntent) -> CheckoutDetails:
    """Recover exact default selections when a reviewed Flow hands back to chat."""
    review = _snapshot(intent)
    fields = review.order.model_dump(include=set(CheckoutDetails.model_fields))
    if review.delivery_default:
        fields["delivery_address"] = None
    if review.billing_default:
        fields["billing_address"] = None
    return CheckoutDetails.model_validate(fields)


async def prepare_checkout(
    db: AsyncSession,
    conversation: WhatsAppConversation,
    verified_sender: str,
    *,
    details: CheckoutDetails | None = None,
) -> tuple[WhatsAppCheckoutIntent, PriceQuoteOut]:
    authority = await linked_buyer_authority(db, conversation, verified_sender, lock=True)
    buyer = authority.buyer
    if not (buyer.contact_name or "").strip():
        raise HTTPException(409, detail="WHATSAPP_RECIPIENT_REQUIRED")
    cart = await read_draft_cart(db, buyer.id)
    if not cart.items or cart.notices:
        raise HTTPException(409, detail="WHATSAPP_CART_REVIEW_REQUIRED")
    quote = await quote_buyer_commerce(
        db,
        authority,
        PriceQuoteIn.model_validate(
            {
                "items": [
                    {"product_id": str(item.product_id), "quantity": item.quantity}
                    for item in cart.items
                ]
            }
        ),
    )
    link = await db.scalar(
        select(WhatsAppBuyerLink).where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.buyer_id == buyer.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
    )
    if link is None:
        raise HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")
    details = details or CheckoutDetails()
    if (
        details.requested_delivery_date is not None
        and details.requested_delivery_date < datetime.now(ZoneInfo("Asia/Colombo")).date()
    ):
        raise HTTPException(422, detail="REQUESTED_DELIVERY_DATE_IN_PAST")
    default = (
        _address(buyer)
        if details.delivery_address is None or details.billing_address is None
        else None
    )
    body = OrderCreate.model_validate(
        {
            "items": [
                {
                    "product_id": int(line.product_id),
                    "quantity": line.quantity,
                    "expected_unit_price": line.effective_price,
                    "expected_price_source": line.price_source,
                    "expected_price_rule_id": line.price_rule_id,
                    "expected_price_rule_version": line.price_rule_version,
                    "expected_price_unit": line.price_unit,
                    "expected_pieces_per_unit": line.pieces_per_unit,
                    "expected_custom_unit_label": line.custom_unit_label,
                    "expected_pricing_revision": quote.pricing_revision,
                    "expected_inventory_unit_version": line.inventory_unit_version,
                }
                for line in quote.items
            ],
            **details.model_dump(),
            "delivery_address": details.delivery_address or default,
            "billing_address": details.billing_address or default,
        }
    )
    expires_at = min(
        datetime.now(UTC) + timedelta(minutes=5),
        link.expires_at,
        quote.next_offer_boundary_at or link.expires_at,
    )
    await authority.require_current(db)
    if expires_at <= datetime.now(UTC):
        raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
    intent_id = uuid4()
    review = _ReviewedCheckout(
        version=2,
        intent_id=intent_id,
        conversation_id=conversation.id,
        buyer_id=buyer.id,
        link_id=link.id,
        link_version=link.version,
        cart_version=cart.version,
        pricing_revision=quote.pricing_revision,
        offer_boundary=quote.next_offer_boundary_at,
        expires_at=expires_at,
        delivery_default=details.delivery_address is None,
        billing_default=details.billing_address is None,
        profile_address=default,
        order=body,
    )
    intent = WhatsAppCheckoutIntent(
        id=intent_id,
        link_id=link.id,
        buyer_id=buyer.id,
        conversation_id=conversation.id,
        cart_version=cart.version,
        snapshot_ciphertext=encrypt_secret(review.model_dump_json()),
        quote_revision=str(quote.pricing_revision),
        offer_boundary=quote.next_offer_boundary_at,
        expires_at=expires_at,
        idempotency_key=uuid4(),
    )
    db.add(intent)
    return intent, quote


def _address(buyer):
    parts = [buyer.street_address, buyer.city, buyer.district, buyer.province]
    address = ", ".join(part.strip() for part in parts if part and part.strip())
    if not address or len(address) > 500:
        raise HTTPException(409, detail="WHATSAPP_DELIVERY_ADDRESS_REQUIRED")
    return address


async def confirm_checkout(
    db: AsyncSession,
    conversation: WhatsAppConversation,
    verified_sender: str,
    intent_id: UUID,
) -> Order:
    await policy_lock(db)
    authority = await linked_buyer_authority(db, conversation, verified_sender, lock=True)
    buyer = authority.buyer
    intent = await db.scalar(
        select(WhatsAppCheckoutIntent)
        .where(
            WhatsAppCheckoutIntent.id == intent_id,
            WhatsAppCheckoutIntent.conversation_id == conversation.id,
            WhatsAppCheckoutIntent.buyer_id == buyer.id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    unavailable = HTTPException(404, detail="WHATSAPP_CHECKOUT_UNAVAILABLE")
    if intent is None:
        raise unavailable
    link = await db.get(WhatsAppBuyerLink, intent.link_id, populate_existing=True)
    if link is None or link.revoked_at is not None:
        raise unavailable
    await authority.require_current(db)
    if intent.order_id is not None:
        existing = await db.get(Order, intent.order_id)
        if existing is None or existing.buyer_id != buyer.id:
            raise unavailable
        return existing
    if intent.expires_at <= datetime.now(UTC) or not intent.snapshot_ciphertext:
        raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
    review = _snapshot(intent)
    if review.link_version != link.version:
        raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
    receipt = await submit_channel_order(
        db,
        authority,
        review.order,
        idempotency_key=str(intent.idempotency_key),
        reviewed_cart_version=intent.cart_version,
        reviewed_until=intent.expires_at,
        reviewed_profile_address=review.profile_address,
    )
    order = await db.scalar(
        select(Order).where(Order.order_number == receipt.order_number, Order.buyer_id == buyer.id)
    )
    if order is None:
        raise RuntimeError("Canonical order receipt unavailable")
    intent.order_id = order.id
    intent.snapshot_ciphertext = None
    db.add(WhatsAppOrderAttribution(order_id=order.id, checkout_intent_id=intent.id))
    await db.flush()
    await authority.require_current(db)
    if intent.expires_at <= datetime.now(UTC):
        raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
    return order
