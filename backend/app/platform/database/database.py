import time
import re

from sqlalchemy import MetaData, event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.platform.settings.config import settings
from app.platform.observability.observability import log_event


def _query_operation(statement: str) -> str:
    tokens = statement.strip().split(maxsplit=1)
    return tokens[0].lower() if tokens else "unknown"


def _query_table(statement: str) -> str:
    match = re.search(r"\b(?:from|into|update|table)\s+([a-zA-Z_][a-zA-Z0-9_]*)", statement, re.IGNORECASE)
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


engine = create_async_engine(
    settings.database_url,
    pool_size=settings.database_pool_size,
    max_overflow=settings.database_max_overflow,
    pool_timeout=settings.database_pool_timeout_seconds,
    pool_pre_ping=True,
    connect_args={
        "timeout": settings.database_connect_timeout_seconds,
        "command_timeout": settings.database_command_timeout_seconds,
    },
    echo=False,
)
async_session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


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
        operation=_query_operation(context.statement) if hasattr(context, "statement") else "unknown",
        duration_ms=duration_ms,
        table=_query_table(context.statement) if hasattr(context, "statement") else None,
        error=str(getattr(context, "original_exception", "error")),
    )


async def get_db() -> AsyncSession:  # type: ignore[misc]
    async with async_session() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
