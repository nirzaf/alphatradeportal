"""Server-side onboarding validation rules (P1).

Onboarding is the first server-side gate on buyer profile data: location
fields are mandatory and must match the official Sri Lankan reference dataset
(the same dataset the buyer frontend selects from).
"""

import pytest
from app.modules.notifications.models import Notification

from .conftest import FakeResult, FakeSession, make_user


@pytest.fixture
def valid_identity(monkeypatch):
    async def fake_verify(_token):
        return {
            "sub": "auth-1",
            "email": "buyer@example.com",
            "contact_email": "buyer@example.com",
            "phone_number": "+94771234567",
            "phone_number_verified": True,
            "mfa": True,
        }

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)


AUTH = {"Authorization": "Bearer valid-token"}


def valid_body():
    return {
        "business_name": "Fazrin Traders",
        "contact_name": "M. F. Fazrin",
        "district": "Colombo",
        "city": "Pettah",
        "street_address": "123 Main Street",
        "business_type": "retail",
        "language_preference": "en",
    }


def post_profile(client, body):
    if not client.sessions:
        client.sessions.append(FakeSession([]))
    return client.post("/api/onboarding/profile", headers=AUTH, json=body)


def test_onboarding_requires_district(client, valid_identity):
    body = valid_body()
    del body["district"]
    response = post_profile(client, body)
    assert response.status_code == 422


def test_onboarding_requires_city(client, valid_identity):
    body = valid_body()
    del body["city"]
    response = post_profile(client, body)
    assert response.status_code == 422


def test_onboarding_rejects_whitespace_district_and_city(client, valid_identity):
    body = valid_body()
    body["district"] = "   "
    assert post_profile(client, body).status_code == 422
    body = valid_body()
    body["city"] = "   "
    assert post_profile(client, body).status_code == 422


def test_onboarding_rejects_fabricated_district(client, valid_identity):
    session = FakeSession([])
    client.sessions.append(session)
    body = valid_body()
    body["district"] = "Atlantis"
    response = post_profile(client, body)
    assert response.status_code == 422
    assert "Unknown district" in response.json()["detail"]
    assert not any(isinstance(row, Notification) for row in session.added)


def test_onboarding_rejects_fabricated_province(client, valid_identity):
    body = valid_body()
    body["province"] = "FakeProvince"
    response = post_profile(client, body)
    assert response.status_code == 422
    assert "Unknown province" in response.json()["detail"]


def test_onboarding_rejects_mismatched_hierarchy(client, valid_identity):
    body = valid_body()
    body["province"] = "Central"
    response = post_profile(client, body)
    assert response.status_code == 422
    assert "belongs to 'Western' province" in response.json()["detail"]


def test_onboarding_rejects_city_from_another_district(client, valid_identity):
    body = valid_body()
    body["district"] = "Kandy"
    body["city"] = "Pettah"
    response = post_profile(client, body)
    assert response.status_code == 422
    assert "not a recognised city in district 'Kandy'" in response.json()["detail"]


def test_onboarding_accepts_valid_location_and_canonicalizes(client, valid_identity):
    # The auth subject lookup and verified-email legacy-profile lookup both miss.
    admin = make_user(user_id=2, role="admin", status="active")
    session = FakeSession(
        [FakeResult(value=None), FakeResult(value=None), FakeResult(rows=[admin])]
    )
    client.sessions.append(session)
    body = valid_body()
    body["province"] = "western"
    body["district"] = " colombo "
    body["city"] = " pettah "
    response = post_profile(client, body)
    assert response.status_code == 201
    user = session.added[0]
    assert user.province == "Western"
    assert user.district == "Colombo"
    assert user.city == "Pettah"
    assert session.statements[-1].compile().params == {
        "role_1": "admin",
        "status_1": "active",
    }
    notifications = [row for row in session.added if isinstance(row, Notification)]
    assert [(row.user_id, row.type) for row in notifications] == [(admin.id, "buyer_application")]


def test_existing_profile_does_not_publish_another_buyer_application(client, valid_identity):
    session = FakeSession([FakeResult(make_user(status="pending_approval"))])
    client.sessions.append(session)

    response = post_profile(client, valid_body())

    assert response.status_code == 201
    assert response.json()["status"] == "pending_approval"
    assert session.added == []
    assert len(session.statements) == 1


def test_verified_minimal_profile_has_no_invented_identity_or_address(client, valid_identity):
    session = FakeSession([FakeResult(value=None), FakeResult(value=None), FakeResult(rows=[])])
    client.sessions.append(session)
    response = post_profile(client, {"language_preference": "ta"})
    assert response.status_code == 201
    assert response.json()["status"] == "pending_approval"
    user = session.added[0]
    assert user.business_name is None and user.contact_name is None
    assert user.city is user.province is user.street_address is user.district is None
    assert user.language_preference == "ta"
    replay = FakeSession([FakeResult(user)])
    client.sessions.append(replay)
    assert post_profile(client, {}).status_code == 201
    assert replay.added == []
