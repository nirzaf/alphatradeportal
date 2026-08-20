import pytest

from .conftest import FakeSession, queue_session


PROTECTED_ROLE_ROUTES = [
    ("buyer", "/api/v1/orders"),
    ("admin", "/api/v1/admin/buyers"),
    ("admin", "/api/v1/admin/products"),
    ("super-admin", "/api/v1/super-admin/settings"),
]


@pytest.mark.parametrize(("role", "path"), PROTECTED_ROLE_ROUTES)
def test_protected_route_matrix_requires_authenticated_identity(client, role, path):
    queue_session(client, FakeSession([]))
    response = client.get(path)

    assert response.status_code == 401, f"{role} route {path} accepted an anonymous request"


@pytest.mark.parametrize("authorization", ["Bearer", "Bearer not-a-jwt", "Basic not-a-bearer"])
def test_protected_route_matrix_rejects_malformed_authorization(client, authorization):
    queue_session(client, FakeSession([]))
    response = client.get("/api/v1/orders", headers={"Authorization": authorization})

    assert response.status_code == 401
