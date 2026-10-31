"""Bounded private order activity with captured versus current identity provenance."""

import hashlib
import json
from typing import Any

from fastapi import HTTPException
from sqlalchemy import String, func, literal, select, text, union_all
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, load_only

from app.modules.buyers.public import User, authorize_sales_write
from app.modules.orders.activity_models import OrderOperationalNote
from app.modules.orders.activity_schemas import (
    ActivityPage,
    ActivityPerson,
    ActivityRow,
    NoteCreate,
    NoteOut,
)
from app.modules.orders.models import Order, OrderStatusHistory
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import require_permissions
from app.platform.observability.audit import record_event


async def append_order_note(
    db: AsyncSession,
    order_id: int,
    actor: AuthenticatedUser,
    body: NoteCreate,
    *,
    request_id: str | None = None,
) -> NoteOut:
    # Reuse the existing fresh policy/session fence used by reporting commands.
    # It accepts a finite capability and rejects support before accessing rows.
    await authorize_sales_write(db, actor, "orders.manage")
    operation_key = int.from_bytes(
        hashlib.sha256(f"order-note:{body.operation_id}".encode()).digest()[:8],
        "big",
        signed=True,
    )
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": operation_key})
    order = await db.scalar(select(Order.id).where(Order.id == order_id).with_for_update())
    if order is None:
        raise HTTPException(404, detail={"code": "RESOURCE_NOT_FOUND"})
    request_hash = hashlib.sha256(
        json.dumps(
            {"action": "append_order_note", "order_id": str(order_id), "body": body.body},
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    note = await db.scalar(
        select(OrderOperationalNote).where(OrderOperationalNote.operation_id == body.operation_id)
    )
    replayed = note is not None
    if note is not None:
        if note.actor_id != actor.id or note.request_hash != request_hash:
            raise HTTPException(409, detail={"code": "OPERATION_CONFLICT"})
    else:
        note = OrderOperationalNote(
            order_id=order_id,
            body=body.body,
            actor_id=actor.id,
            operation_id=body.operation_id,
            request_hash=request_hash,
            request_id=request_id[:64] if request_id else None,
            **(await history_actor_snapshot(db, actor.id)),
        )
        db.add(note)
        await db.flush()
        await record_event(
            db,
            event_type="order_operational_note_added",
            actor_id=actor.id,
            target_type="order",
            target_id=order_id,
            new={"note_id": note.id, "order_id": order_id, "body_length": len(body.body)},
            request_id=request_id[:64] if request_id else None,
        )
        await db.flush()
    return NoteOut(
        id=str(note.id),
        order_id=str(note.order_id),
        operation_id=note.operation_id,
        created_at=note.created_at,
        replayed=replayed,
    )


async def history_actor_snapshot(db: AsyncSession, actor_id: int | None) -> dict[str, Any]:
    """Capture only names; support grants/session tokens never enter history."""
    actor = (
        await db.get(
            User, actor_id, options=(load_only(User.contact_name),), populate_existing=True
        )
        if actor_id is not None
        else None
    )
    support = db.info.get("support_identity")
    operator_id = (
        support.get("actor_id")
        if isinstance(support, dict) and support.get("target_id") == actor_id
        else None
    )
    operator = (
        await db.get(
            User, operator_id, options=(load_only(User.contact_name),), populate_existing=True
        )
        if operator_id is not None
        else None
    )
    return {
        "actor_name_snapshot": actor.contact_name[:120] if actor and actor.contact_name else None,
        "operator_id": operator_id,
        "operator_name_snapshot": operator.contact_name[:120]
        if operator and operator.contact_name
        else None,
    }


def _person(identity, captured, current_name, status) -> ActivityPerson | None:
    if identity is None:
        return None
    name = captured if captured is not None else current_name
    return ActivityPerson(
        id=str(identity),
        display_name=name,
        status=status,
        name_provenance="captured"
        if captured is not None
        else "current_profile"
        if current_name is not None
        else "unknown",
    )


async def read_order_activity(
    db: AsyncSession, order_id: int, actor: AuthenticatedUser, *, page: int = 1, limit: int = 25
) -> ActivityPage:
    if actor.role not in {"admin", "super_admin"}:
        raise HTTPException(403, detail={"code": "INSUFFICIENT_PERMISSION"})
    if actor.role == "admin":
        await require_permissions(actor, db, "orders.read")
    if page < 1 or limit < 1 or limit > 100:
        raise HTTPException(422, detail={"code": "INPUT_INVALID"})
    if await db.scalar(select(Order.id).where(Order.id == order_id)) is None:
        raise HTTPException(404, detail={"code": "RESOURCE_NOT_FOUND"})
    history = OrderStatusHistory
    notes = OrderOperationalNote
    timeline = union_all(
        select(
            literal("history").label("source_kind"),
            history.id.label("source_id"),
            history.created_at,
            literal("status_changed").label("action"),
            history.actor_id,
            history.actor_name_snapshot,
            history.operator_id,
            history.operator_name_snapshot,
            history.reason,
            literal(None, String).label("note"),
            history.from_status,
            history.to_status,
        ).where(history.order_id == order_id),
        select(
            literal("note"),
            notes.id,
            notes.created_at,
            literal("note_added"),
            notes.actor_id,
            notes.actor_name_snapshot,
            notes.operator_id,
            notes.operator_name_snapshot,
            literal(None, String),
            notes.body,
            literal(None, String),
            literal(None, String),
        ).where(notes.order_id == order_id),
    ).subquery()
    total = await db.scalar(select(func.count()).select_from(timeline))
    person = aliased(User)
    operator = aliased(User)
    query = (
        select(
            timeline,
            person.contact_name.label("actor_current_name"),
            person.status.label("actor_status"),
            operator.contact_name.label("operator_current_name"),
            operator.status.label("operator_status"),
        )
        .outerjoin(person, person.id == timeline.c.actor_id)
        .outerjoin(operator, operator.id == timeline.c.operator_id)
        .order_by(
            timeline.c.created_at.desc(), timeline.c.source_kind.asc(), timeline.c.source_id.desc()
        )
        .offset((page - 1) * limit)
        .limit(limit)
    )
    rows = (await db.execute(query)).mappings().all()
    return ActivityPage(
        rows=[
            ActivityRow(
                source_kind=row["source_kind"],
                source_id=str(row["source_id"]),
                created_at=row["created_at"],
                action=row["action"],
                reason=row["reason"],
                note=row["note"],
                from_status=row["from_status"],
                to_status=row["to_status"],
                actor=_person(
                    row["actor_id"],
                    row["actor_name_snapshot"],
                    row["actor_current_name"],
                    row["actor_status"],
                ),
                operator=_person(
                    row["operator_id"],
                    row["operator_name_snapshot"],
                    row["operator_current_name"],
                    row["operator_status"],
                ),
            )
            for row in rows
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )
