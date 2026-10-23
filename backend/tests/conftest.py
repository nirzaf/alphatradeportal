import os

import pytest

if os.environ.get("TEST_DATABASE_URL"):
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
    os.environ.setdefault("ENABLE_INVENTORY", "true")
os.environ.setdefault("ENVIRONMENT", "test")
# Explicit invoice signing secret for tests: invoice tokens fail closed without one
os.environ.setdefault("INVOICE_SIGNING_SECRET", "test-invoice-signing-secret-2f8c1a9d")
os.environ.setdefault("USESEND_WEBHOOK_SECRET", "test-usesend-webhook-secret-32-bytes")
from app.main import app
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.buyers.models import User
from app.platform.database.database import get_db
from fastapi.testclient import TestClient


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

    def scalar(self):
        return self.value

    def one(self):
        if self.rows:
            return self.rows[0]
        return self.value

    def one_or_none(self):
        if self.rows:
            return self.rows[0]
        return self.value

    def scalars(self):
        return self

    def all(self):
        return self.rows

    def first(self):
        return self.rows[0] if self.rows else None

    def __iter__(self):
        return iter(self.rows)


class FakeSession:
    def __init__(self, results):
        self.results = list(results)
        self.added = []
        self.deleted = []
        self.statements = []
        self.info = {}

    async def get(self, model, identity, **_kwargs):
        return next(
            (
                item
                for item in self.added
                if isinstance(item, model) and getattr(item, "buyer_id", None) == identity
            ),
            None,
        )

    async def execute(self, *_args, **_kwargs):
        statement = _args[0] if _args else None
        self.statements.append(statement)
        column_descriptions = getattr(statement, "column_descriptions", ())
        is_runtime_settings_query = any(
            description.get("entity") is SystemSetting for description in column_descriptions
        )
        if is_runtime_settings_query:
            return FakeResult(rows=[])
        statement_str = str(statement) if statement is not None else ""
        if (
            statement_str.startswith("SELECT portal_users.id \nFROM portal_users")
            and getattr(statement, "_for_update_arg", None) is not None
        ):
            return FakeResult(value=1)
        if "FROM system_settings" in statement_str:
            return FakeResult(value=None)
        if "SELECT media_assets.object_key, media_assets.mime_type" in statement_str:
            return FakeResult(rows=[])
        is_active_admin_selection = (
            "portal_users.role = :role_1" in statement_str
            and statement.compile().params == {"role_1": "admin", "status_1": "active"}
        )
        if ("role IN" in statement_str or is_active_admin_selection) and not self.results:
            return FakeResult(rows=[])
        if not self.results:
            raise AssertionError("Unexpected database query in test")
        return self.results.pop(0)

    def add(self, instance):
        self.added.append(instance)

    def add_all(self, instances):
        self.added.extend(instances)

    async def delete(self, instance):
        self.deleted.append(instance)

    async def flush(self):
        return None

    async def refresh(self, _instance, attribute_names=None):
        return None

    async def commit(self):
        return None

    async def rollback(self):
        return None


def make_user(*, user_id=1, role="buyer", email="buyer@example.com", status="active"):
    return User(
        id=user_id,
        business_name="Test Business",
        contact_name="Test Buyer",
        email=email,
        auth_user_id=f"auth-{user_id}",
        role=role,
        status=status,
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
