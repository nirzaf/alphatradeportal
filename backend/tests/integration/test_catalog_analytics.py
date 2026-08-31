from uuid import uuid4

import pytest
from app.platform.database.database import async_session
from sqlalchemy import text

from .test_postgres_flows import BUYER_HEADERS, product_id

pytestmark = pytest.mark.integration


async def test_catalog_analytics_ingestion_and_aggregate_views(api_client):
    product = await product_id()
    session_id = str(uuid4())
    events = [
        {
            "eventId": str(uuid4()),
            "sessionId": session_id,
            "eventType": "catalog_view",
            "category": "GENERAL HOUSEHOLDS",
            "deviceClass": "desktop",
        },
        {
            "eventId": str(uuid4()),
            "sessionId": session_id,
            "eventType": "product_view",
            "productId": product,
            "category": "GENERAL HOUSEHOLDS",
            "deviceClass": "desktop",
        },
        {
            "eventId": str(uuid4()),
            "sessionId": session_id,
            "eventType": "add_to_cart",
            "productId": product,
            "category": "GENERAL HOUSEHOLDS",
            "quantity": 2,
            "deviceClass": "desktop",
        },
        {
            "eventId": str(uuid4()),
            "sessionId": session_id,
            "eventType": "checkout_started",
            "deviceClass": "desktop",
        },
        {
            "eventId": str(uuid4()),
            "sessionId": session_id,
            "eventType": "catalog_search",
            "searchTerm": "Tea",
            "resultCount": 1,
            "deviceClass": "desktop",
        },
        {
            "eventId": str(uuid4()),
            "sessionId": session_id,
            "eventType": "promo_impression",
            "deviceClass": "desktop",
            "metadata": {"campaignType": "promotion"},
        },
        {
            "eventId": str(uuid4()),
            "sessionId": session_id,
            "eventType": "promo_clicked",
            "deviceClass": "desktop",
            "metadata": {"campaignType": "promotion"},
        },
    ]

    response = await api_client.post(
        "/api/v1/analytics/events",
        headers=BUYER_HEADERS,
        json={"events": events},
    )
    assert response.status_code == 202
    assert response.json() == {"accepted": len(events), "duplicates": 0}

    replay = await api_client.post(
        "/api/v1/analytics/events",
        headers=BUYER_HEADERS,
        json={"events": events},
    )
    assert replay.status_code == 202
    assert replay.json() == {"accepted": 0, "duplicates": len(events)}

    async with async_session() as session:
        funnel = (
            (
                await session.execute(
                    text(
                        """
                    SELECT catalog_sessions, product_view_sessions,
                           add_to_cart_sessions, checkout_sessions
                    FROM catalog_analytics_daily_funnel
                    WHERE day = CURRENT_DATE
                    """
                    )
                )
            )
            .mappings()
            .one()
        )
        product_performance = (
            (
                await session.execute(
                    text(
                        """
                    SELECT views, unique_view_sessions, add_to_cart_events,
                           add_to_cart_quantity
                    FROM catalog_analytics_product_performance
                    WHERE product_id = :product_id AND day = CURRENT_DATE
                    """
                    ),
                    {"product_id": product},
                )
            )
            .mappings()
            .one()
        )
        search = (
            (
                await session.execute(
                    text(
                        """
                    SELECT search_count, zero_result_count, average_result_count
                    FROM catalog_analytics_search_performance
                    WHERE search_term = 'tea'
                    """
                    )
                )
            )
            .mappings()
            .one()
        )
        promo = (
            (
                await session.execute(
                    text(
                        """
                    SELECT impressions, clicks, click_through_rate
                    FROM catalog_analytics_promo_performance
                    WHERE campaign_type = 'promotion'
                    """
                    )
                )
            )
            .mappings()
            .one()
        )
        buyer_events = await session.scalar(
            text(
                """
                SELECT count(*)
                FROM catalog_analytics_events e
                JOIN portal_users u ON u.id = e.buyer_id
                WHERE u.auth_user_id = 'integration-buyer'
                """
            )
        )

    assert dict(funnel) == {
        "catalog_sessions": 1,
        "product_view_sessions": 1,
        "add_to_cart_sessions": 1,
        "checkout_sessions": 1,
    }
    assert dict(product_performance) == {
        "views": 1,
        "unique_view_sessions": 1,
        "add_to_cart_events": 1,
        "add_to_cart_quantity": 2,
    }
    assert dict(search) == {
        "search_count": 1,
        "zero_result_count": 0,
        "average_result_count": 1,
    }
    assert dict(promo) == {
        "impressions": 1,
        "clicks": 1,
        "click_through_rate": 100.0,
    }
    assert buyer_events == len(events)


async def test_catalog_analytics_rejects_missing_authentication(api_client):
    response = await api_client.post(
        "/api/v1/analytics/events",
        json={
            "events": [
                {"eventId": str(uuid4()), "sessionId": str(uuid4()), "eventType": "catalog_view"}
            ]
        },
    )
    assert response.status_code == 401
