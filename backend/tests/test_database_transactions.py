from collections.abc import AsyncIterator
from typing import Annotated

import pytest
from app.platform.database import database as database_module
from app.platform.database.database import get_commit_before_response_db, get_db
from fastapi import Depends, FastAPI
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
