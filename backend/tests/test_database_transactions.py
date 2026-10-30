from collections.abc import AsyncIterator, Iterator
from typing import Annotated

import pytest
from app.main import app
from app.modules.catalog.transactions import get_catalog_db
from app.platform.database import database as database_module
from app.platform.database.database import get_commit_before_response_db, get_db
from fastapi import Depends, FastAPI
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient


class RecordingSession:
    def __init__(self, events: list[str], *, fail_commit: bool = False) -> None:
        self.info: dict[str, object] = {}
        self.events = events
        self.fail_commit = fail_commit

    async def commit(self) -> None:
        self.events.append("commit")
        if self.fail_commit:
            raise RuntimeError("commit failed")

    async def rollback(self) -> None:
        self.events.append("rollback")


class SessionContext:
    def __init__(self, session: RecordingSession) -> None:
        self.session = session

    async def __aenter__(self) -> RecordingSession:
        return self.session

    async def __aexit__(self, *_args: object) -> None:
        return None


@pytest.mark.asyncio
async def test_function_scoped_commit_skips_the_later_request_finalizer(monkeypatch):
    events: list[str] = []
    session = RecordingSession(events)
    monkeypatch.setattr(database_module, "async_session", lambda: SessionContext(session))

    request_db = get_db()
    shared_session = await anext(request_db)
    function_db = get_commit_before_response_db(shared_session)
    assert await anext(function_db) is session

    with pytest.raises(StopAsyncIteration):
        await anext(function_db)
    with pytest.raises(StopAsyncIteration):
        await anext(request_db)

    assert events == ["commit"]


@pytest.mark.parametrize("fail_commit", [False, True])
def test_mutation_response_starts_only_after_commit_or_rollback(fail_commit: bool):
    events: list[str] = []
    session = RecordingSession(events, fail_commit=fail_commit)
    app = FastAPI()

    async def override_db() -> AsyncIterator[RecordingSession]:
        yield session

    app.dependency_overrides[get_db] = override_db

    @app.post("/mutate")
    async def mutate(
        _db: Annotated[
            RecordingSession,
            Depends(get_commit_before_response_db, scope="function"),
        ],
    ):
        events.append("handler")
        return {"ok": True}

    class ResponseObserver:
        def __init__(self, inner_app) -> None:
            self.inner_app = inner_app

        async def __call__(self, scope, receive, send) -> None:
            async def record_send(message) -> None:
                if message["type"] == "http.response.start":
                    events.append("response-start")
                await send(message)

            await self.inner_app(scope, receive, record_send)

    with TestClient(ResponseObserver(app), raise_server_exceptions=False) as client:
        response = client.post("/mutate")

    if fail_commit:
        assert response.status_code == 500
        assert events == ["handler", "commit", "rollback", "response-start"]
    else:
        assert response.status_code == 200
        assert events == ["handler", "commit", "response-start"]


def _dependency_tree(dependant: Dependant) -> Iterator[Dependant]:
    yield dependant
    for dependency in dependant.dependencies:
        yield from _dependency_tree(dependency)


def test_every_write_route_commits_before_its_response():
    # An explicit in-handler commit is not enough: anything written after it
    # (such as an audit row) would otherwise reach the late request finalizer.
    early_commit_dependencies = {get_commit_before_response_db, get_catalog_db}
    write_methods = {"POST", "PUT", "PATCH", "DELETE"}
    violations = []

    for route in app.routes:
        if not isinstance(route, APIRoute) or not route.methods.intersection(write_methods):
            continue
        dependencies = list(_dependency_tree(route.dependant))
        if not any(dependency.call is get_db for dependency in dependencies):
            continue
        commits_before_response = any(
            dependency.call in early_commit_dependencies and dependency.scope == "function"
            for dependency in dependencies
        )
        if not commits_before_response:
            violations.append(f"{','.join(sorted(route.methods))} {route.path}")

    assert not violations, (
        "Write routes must use a function-scoped commit-before-response session:\n"
        + "\n".join(sorted(violations))
    )


@pytest.mark.parametrize("fail_final_commit", [False, True])
def test_writes_after_an_explicit_commit_are_committed_before_the_response(
    fail_final_commit: bool,
):
    events: list[str] = []

    class ExplicitCommitSession(RecordingSession):
        async def commit(self) -> None:
            self.events.append("commit")
            final_commit = self.events.count("commit") == 2
            if final_commit and fail_final_commit:
                raise RuntimeError("commit failed")

    session = ExplicitCommitSession(events)
    test_app = FastAPI()

    async def override_db() -> AsyncIterator[RecordingSession]:
        yield session

    test_app.dependency_overrides[get_db] = override_db

    @test_app.post("/mutate")
    async def mutate(
        db: Annotated[
            RecordingSession,
            Depends(get_commit_before_response_db, scope="function"),
        ],
    ):
        await db.commit()  # e.g. durable state before an auth-service call
        events.append("post-commit audit write")
        return {"ok": True}

    class ResponseObserver:
        def __init__(self, inner_app) -> None:
            self.inner_app = inner_app

        async def __call__(self, scope, receive, send) -> None:
            async def record_send(message) -> None:
                if message["type"] == "http.response.start":
                    events.append("response-start")
                await send(message)

            await self.inner_app(scope, receive, record_send)

    with TestClient(ResponseObserver(test_app), raise_server_exceptions=False) as client:
        response = client.post("/mutate")

    if fail_final_commit:
        assert response.status_code == 500
        assert events == [
            "commit",
            "post-commit audit write",
            "commit",
            "rollback",
            "response-start",
        ]
    else:
        assert response.status_code == 200
        assert events == ["commit", "post-commit audit write", "commit", "response-start"]


def test_commit_error_without_sql_statement_preserves_diagnostics(monkeypatch):
    from types import SimpleNamespace

    from app.platform.database import database

    logged = []
    monkeypatch.setattr(database, "log_event", lambda **values: logged.append(values))
    original = RuntimeError("Synthetic deferred constraint violation")
    database._on_db_error(SimpleNamespace(statement=None, original_exception=original))
    assert len(logged) == 1
    assert logged[0]["action"] == "database.query.failed"
    assert logged[0]["operation"] == "unknown"
    assert logged[0]["table"] == "unknown"
    assert logged[0]["error_type"] == "RuntimeError"
    assert "Synthetic deferred constraint violation" not in str(logged)
