import os
from datetime import datetime, timezone

import pytest

if os.environ.get("TEST_DATABASE_URL"):
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
    os.environ.setdefault("ENABLE_INVENTORY", "true")
os.environ.setdefault("ENVIRONMENT", "test")
# Explicit invoice signing secret for tests: invoice tokens fail closed without one
os.environ.setdefault("INVOICE_SIGNING_SECRET", "test-invoice-signing-secret-2f8c1a9d")
os.environ.setdefault("USESEND_WEBHOOK_SECRET", "test-usesend-webhook-secret-32-bytes")
from app.main import app
from app.modules.administration.access_models import (
    AccessRole,
    AccessRolePermission,
    UserPermissionOverride,
)
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.buyers.models import User
from app.platform.auth.permissions import DEFAULT_PERMISSIONS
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
    def __init__(self, results, *, users=()):
        self.results = list(results)
        self.added = []
        self.deleted = []
        self.statements = []
        self.parameters = []
        self.info = {}
        self.users = {user.id: user for user in users}
        self.access_roles = {
            index: AccessRole(
                id=index,
                key=f"system_{persona}",
                name=f"Default {persona}",
                normalized_name=f"default {persona}",
                base_role=persona,
                is_system=True,
                version=1,
            )
            for index, persona in ((1, "admin"), (2, "catalog_staff"))
        }
        self.role_grants = {
            role.id: sorted(DEFAULT_PERMISSIONS[role.base_role])
            for role in self.access_roles.values()
        }
        self.permission_overrides = {}
        self.clock_timestamp = datetime(2026, 10, 29, 12, tzinfo=timezone.utc)
        self.staff_session_results = {}
        self.pricing_revision = 1

    async def get(self, model, identity, **_kwargs):
        if model is AccessRole:
            return self.access_roles.get(identity)
        if model is User:
            return self.users.get(identity)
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
        self.parameters.append(_args[1] if len(_args) > 1 else _kwargs.get("params"))
        column_descriptions = getattr(statement, "column_descriptions", ())
        is_runtime_settings_query = any(
            description.get("entity") is SystemSetting for description in column_descriptions
        )
        if is_runtime_settings_query:
            return FakeResult(rows=[])
        statement_str = str(statement) if statement is not None else ""
        if statement_str in {
            "SELECT pg_advisory_xact_lock(:key)",
            "SELECT pg_advisory_xact_lock_shared(:key)",
        }:
            return FakeResult()
        if getattr(statement, "is_update", False) and statement.table.name == "pricing_revision":
            self.pricing_revision += 1
            return FakeResult(value=self.pricing_revision)
        if statement_str == "SELECT clock_timestamp() AS clock_timestamp_1":
            return FakeResult(self.clock_timestamp)
        entities = [description.get("entity") for description in column_descriptions]
        params = statement.compile().params if statement is not None else {}
        staff_session_key = None
        if statement_str.startswith("SELECT auth_sessions.id \nFROM auth_sessions \nWHERE "):
            staff_session_key = (statement_str, tuple(sorted(params.items())))
            if staff_session_key in self.staff_session_results:
                return self.staff_session_results[staff_session_key]
        if (
            entities == [User]
            and len(statement._where_criteria) == 1
            and statement.get_execution_options().get("populate_existing")
            and "portal_users.id = :id_1" in statement_str
        ):
            return FakeResult(self.users.get(params["id_1"]))
        if (
            entities == [User]
            and len(statement._where_criteria) == 1
            and statement.get_execution_options().get("populate_existing")
            and "portal_users.id IN (__[POSTCOMPILE_id_1])" in statement_str
            and getattr(statement, "_for_update_arg", None) is not None
        ):
            return FakeResult(
                rows=[self.users[key] for key in sorted(params["id_1"]) if key in self.users]
            )
        if entities == [AccessRolePermission]:
            if statement_str.startswith("SELECT access_role_permissions.permission_code \n"):
                return FakeResult(rows=self.role_grants.get(params["access_role_id_1"], []))
        if (
            entities == [UserPermissionOverride]
            and "user_permission_overrides.user_id = :user_id_1" in statement_str
        ):
            return FakeResult(rows=self.permission_overrides.get(params["user_id_1"], []))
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
        result = self.results.pop(0)
        if staff_session_key is not None:
            self.staff_session_results[staff_session_key] = result
        for item in [result.value, *result.rows]:
            if isinstance(item, User):
                self.users[item.id] = item
        return result

    async def scalar(self, statement, *args, **kwargs):
        return (await self.execute(statement, *args, **kwargs)).scalar()

    async def scalars(self, statement, *args, **kwargs):
        return (await self.execute(statement, *args, **kwargs)).scalars()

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
        access_role_id={"admin": 1, "catalog_staff": 2}.get(role),
        access_version=1,
        sessions_valid_after=None,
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


@pytest.fixture
def catalog_read_pricing_boundary(monkeypatch):
    """Base/offer adapter double only; signed PG catalog tests exercise real context."""
    from dataclasses import asdict
    from types import SimpleNamespace

    from app.modules.catalog import products_router
    from app.modules.catalog.customer_pricing import PricingContext
    from app.modules.catalog.pricing import resolve_product_price
    from app.modules.reporting import portal_router

    async def context(db, actor):
        return PricingContext(actor.id, None, None, 0, 1)

    async def prices(db, context, records, *, as_of):
        return {
            item.id: (
                SimpleNamespace(
                    **asdict(resolve_product_price(item, as_of)),
                    priced_for_quantity=item.minimum_order or 1,
                ),
                False,
            )
            for item in records
        }

    for owner in (products_router, portal_router):
        monkeypatch.setattr(owner, "load_pricing_context", context)
        monkeypatch.setattr(owner, "load_catalog_prices", prices)


@pytest.fixture
def catalog_inventory_boundary(monkeypatch):
    """Pure catalog tests inspect handoff; migrated PostgreSQL proves the writer."""
    from app.modules.catalog import products_router, router

    next_id = 10000
    calls = []

    async def prepare(db, count, *, actor_id, request_id):
        nonlocal next_id
        identifiers = list(range(next_id, next_id + count))
        next_id += count
        calls.append(("prepare", tuple(identifiers), actor_id))
        return identifiers

    async def initialize(db, product_id, *, actor_id, request_id):
        calls.append(("initialize", product_id, actor_id))

    async def validate_unit_change(db, product_id):
        calls.append(("validate_unit_change", product_id))

    monkeypatch.setattr(
        "app.platform.inventory_hooks.validate_inventory_unit_change", validate_unit_change
    )

    async def refresh_writer(db, actor):
        # Pure catalog tests supply an already-authorized actor directly. Real
        # session/permission checks after pricing waits are exercised over HTTP
        # in the migrated PostgreSQL cohort, not simulated by this handoff double.
        calls.append(("refresh_writer", actor.id))

    monkeypatch.setattr(products_router, "refresh_product_writer", refresh_writer)
    monkeypatch.setattr(products_router, "prepare_inventory_products", prepare)
    monkeypatch.setattr(products_router, "initialize_inventory_product", initialize)
    monkeypatch.setattr(router, "prepare_inventory_products", prepare)
    return calls
