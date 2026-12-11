"""Composition entry point for transactional WhatsApp order updates."""

from .order_updates import enqueue_order_update

__all__ = ["enqueue_order_update"]
