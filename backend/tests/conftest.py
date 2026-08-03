import pytest
from fastapi.testclient import TestClient

from app.database import get_db
from app.main import app
from app.models.user import User
from app.services.auth_service import hash_password


class FakeRow(dict):
    @property
    def _mapping(self):
        return self

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as exc:
            raise AttributeError(name) from exc


class FakeResult:
    def __init__(self, value=None, rows=None):
        self.value = value
        self.rows = rows or []
        self.rowcount = 1

    def scalar_one_or_none(self):
        return self.value

    def scalar_one(self):
        return self.value

    def all(self):
        return self.rows

    def first(self):
        return self.rows[0] if self.rows else None


class FakeSession:
    def __init__(self, results):
        self.results = list(results)

    async def execute(self, *_args, **_kwargs):
        if not self.results:
            raise AssertionError("Unexpected database query in test")
        return self.results.pop(0)

    async def commit(self):
        return None

    async def rollback(self):
        return None


def make_user(*, user_id=1, role="buyer", email="buyer@example.com"):
    return User(
        id=user_id,
        business_name="Test Business",
        contact_name="Test Buyer",
        email=email,
        password_hash=hash_password("correct-password"),
        role=role,
        status="active",
    )


@pytest.fixture
def client():
    sessions = []

    async def override_get_db():
        session = sessions.pop(0)
        yield session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        test_client.sessions = sessions
        yield test_client
    app.dependency_overrides.clear()


def queue_session(client, *results):
    client.sessions.append(FakeSession(results))
