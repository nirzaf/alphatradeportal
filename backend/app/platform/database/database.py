import re
import time
from collections.abc import AsyncIterator
from contextvars import ContextVar
from typing import Annotated, Any

from fastapi import Depends
from sqlalchemy import MetaData, event
from sqlalchemy.exc import TimeoutError as SqlAlchemyTimeoutError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.platform.observability.observability import log_event
from app.platform.settings.config import settings


def _query_operation(statement: str | None) -> str:
    tokens = (statement or "").strip().split(maxsplit=1)
    return tokens[0].lower() if tokens else "unknown"


def _query_table(statement: str | None) -> str:
    match = re.search(
        r"\b(?:from|into|update|table)\s+([a-zA-Z_][a-zA-Z0-9_]*)", statement or "", re.IGNORECASE
    )
    if match:
        return match.group(1).lower()
    return "unknown"


convention = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=convention)


_ACQUISITION_STARTED_AT: ContextVar[float | None] = ContextVar(
    "alphatrade_database_acquisition_started_at", default=None
)


class InstrumentedAsyncSession(AsyncSession):
    """Measure pool waits without changing query or transaction semantics."""

    async def execute(self, statement: Any, params: Any = None, **kwargs: Any):  # type: ignore[override]
        token = _ACQUISITION_STARTED_AT.set(time.perf_counter())
        try:
            return await super().execute(statement, params=params, **kwargs)
        finally:
            _ACQUISITION_STARTED_AT.reset(token)

    async def commit(self) -> None:
        token = _ACQUISITION_STARTED_AT.set(time.perf_counter())
        try:
            await super().commit()
        finally:
            _ACQUISITION_STARTED_AT.reset(token)


engine = create_async_engine(
    settings.database_url,
    pool_size=settings.database_pool_size,
    max_overflow=settings.database_max_overflow,
    pool_timeout=settings.database_pool_timeout_seconds,
    pool_pre_ping=True,
    pool_use_lifo=True,
    pool_recycle=1800,
    connect_args={
        "timeout": settings.database_connect_timeout_seconds,
        "command_timeout": settings.database_command_timeout_seconds,
        "server_settings": {"application_name": settings.database_application_name},
    },
    echo=False,
)
async_session = async_sessionmaker(engine, class_=InstrumentedAsyncSession, expire_on_commit=False)


def _pool_metric(pool: object, name: str) -> int:
    metric = getattr(pool, name, None)
    if not callable(metric):
        return 0
    value = metric()
    return int(value) if isinstance(value, (int, float)) else 0


def pool_snapshot() -> dict[str, int | str]:
    """Return low-cardinality pool telemetry without database credentials."""
    pool = engine.sync_engine.pool
    return {
        "application_name": settings.database_application_name,
        "size": _pool_metric(pool, "size"),
        "checked_out": _pool_metric(pool, "checkedout"),
        "overflow": _pool_metric(pool, "overflow"),
    }


@event.listens_for(engine.sync_engine, "checkout")
def _on_pool_checkout(_dbapi_connection, _connection_record, _connection_proxy):  # noqa: ARG001
    started_at = _ACQUISITION_STARTED_AT.get()
    acquisition_ms = None if started_at is None else (time.perf_counter() - started_at) * 1000
    snapshot = pool_snapshot()
    log_event(
        action="database.pool.checkout",
        status=200,
        level="DEBUG",
        message="Database connection checked out",
        component="database",
        acquisition_ms=round(acquisition_ms, 2) if acquisition_ms is not None else None,
        application_name=settings.database_application_name,
        pool_size=int(snapshot["size"]),
        pool_checked_out=int(snapshot["checked_out"]),
        pool_overflow=int(snapshot["overflow"]),
    )


@event.listens_for(engine.sync_engine, "before_cursor_execute")
def _on_db_before_execute(_conn, _cursor, statement, _parameters, context, _executemany):  # noqa: ARG001
    context._alphatrade_query_started_at = time.perf_counter()  # type: ignore[attr-defined]


@event.listens_for(engine.sync_engine, "after_cursor_execute")
def _on_db_after_execute(_conn, _cursor, statement, _parameters, context, _executemany):  # noqa: ARG001
    started_at = getattr(context, "_alphatrade_query_started_at", None)
    if started_at is None:
        return
    duration_ms = (time.perf_counter() - started_at) * 1000
    if duration_ms < settings.slow_query_threshold_ms:
        return
    log_event(
        action="database.query.slow",
        status=200,
        level="WARN",
        status_code=200,
        message="Slow database query detected",
        component="database",
        operation=_query_operation(statement),
        duration_ms=round(duration_ms, 2),
        threshold_ms=settings.slow_query_threshold_ms,
        table=_query_table(statement),
    )


@event.listens_for(engine.sync_engine, "handle_error")
def _on_db_error(context):  # noqa: ARG001
    started_at = getattr(context, "_alphatrade_query_started_at", None)
    duration_ms = None
    if started_at is not None:
        duration_ms = round((time.perf_counter() - started_at) * 1000, 2)
    log_event(
        action="database.query.failed",
        status=500,
        level="ERROR",
        status_code=500,
        message="Database query failed",
        component="database",
        operation=_query_operation(context.statement)
        if hasattr(context, "statement")
        else "unknown",
        duration_ms=duration_ms,
        table=_query_table(context.statement) if hasattr(context, "statement") else None,
        error_type=type(getattr(context, "original_exception", None)).__name__,
    )


async def get_db() -> AsyncIterator[AsyncSession]:
    async with async_session() as session:
        try:
            yield session
            if not session.info.pop("commit_before_response", False):
                await session.commit()
        except SqlAlchemyTimeoutError as exc:
            await session.rollback()
            log_event(
                action="database.pool.timeout",
                status=503,
                level="ERROR",
                message="Database pool checkout timed out",
                component="database",
                timeout_seconds=settings.database_pool_timeout_seconds,
                error=exc,
                application_name=settings.database_application_name,
                pool_size=int(pool_snapshot()["size"]),
                pool_checked_out=int(pool_snapshot()["checked_out"]),
                pool_overflow=int(pool_snapshot()["overflow"]),
            )
            raise
        except Exception:
            await session.rollback()
            raise


def mark_commit_before_response(db: AsyncSession) -> None:
    """Let a function-scoped transaction owner skip get_db's later finalizer commit."""
    db.info["commit_before_response"] = True


async def get_commit_before_response_db(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AsyncIterator[AsyncSession]:
    """Commit the shared request session before FastAPI starts the success response."""
    mark_commit_before_response(db)
    try:
        yield db
        await db.commit()
    except Exception:
        await db.rollback()
        raise
