"""Disposable browser application with an in-process fake Meta transport.

This module is copied only into the backend test image. The normal webhook,
authorization and database code runs unchanged.
"""

import json
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from app.main import app
from app.modules.administration.promotion_service import approved_promotion_revision
from app.modules.whatsapp import campaigns, dispatch, qualification, templates, worker
from app.modules.whatsapp.provider import WhatsAppProviderClient
from app.platform.settings.config import settings
from fastapi import FastAPI, HTTPException

database = urlsplit(settings.database_url)
if (
    settings.environment.lower() != "test"
    or database.hostname != "test-db"
    or database.path != "/alphatrade_test"
):
    raise RuntimeError("Browser WhatsApp fixture requires the disposable Compose database")

fixture_app = FastAPI()
PHONE = "94770000001"


campaigns.register_campaign_promotion_reader(approved_promotion_revision)


async def fake_metadata(request: httpx.Request) -> httpx.Response:
    if request.url.host != "graph.facebook.com" or request.method != "GET":
        raise AssertionError("Unexpected fixture metadata request")
    if request.url.path.endswith("/902/phone_numbers"):
        return httpx.Response(200, json={"data": [{"id": "901", "display_phone_number": PHONE}]})
    if request.url.path.endswith("/902/message_templates"):
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "name": f"fixture_offer_{locale}",
                        "language": locale,
                        "category": "MARKETING",
                        "status": "APPROVED",
                        "parameter_format": "POSITIONAL",
                        "components": [{"type": "BODY", "text": "{{1}} — {{2}}"}],
                    }
                    for locale in ("en", "ta", "si")
                ]
                + [
                    {
                        "name": f"fixture_approved_{locale}",
                        "language": locale,
                        "category": "UTILITY",
                        "status": "APPROVED",
                        "parameter_format": "POSITIONAL",
                        "components": [{"type": "BODY", "text": "Order {{1}} approved"}],
                    }
                    for locale in ("en", "ta", "si")
                ]
                + [
                    {
                        "name": f"fixture_pilot_{locale}",
                        "language": locale,
                        "category": "UTILITY",
                        "status": "APPROVED",
                        "parameter_format": "POSITIONAL",
                        "components": [{"type": "BODY", "text": f"Fixture pilot {locale}"}],
                    }
                    for locale in ("en", "ta", "si")
                ]
            },
        )
    raise AssertionError("Unexpected fixture metadata path")


class FakeMetadataProvider(WhatsAppProviderClient):
    async def account_metadata(self, collection):
        async with httpx.AsyncClient(transport=httpx.MockTransport(fake_metadata)) as client:
            return await WhatsAppProviderClient(self.settings, test_client=client).account_metadata(
                collection
            )


# The production metadata cache is exercised with a fixture-only provider.
templates.WhatsAppProviderClient = FakeMetadataProvider
qualification.WhatsAppProviderClient = FakeMetadataProvider


@fixture_app.post("/__fixture/whatsapp/drain")
async def drain():
    # Worker calls use MockTransport and cannot reach the provider network.
    if settings.whatsapp_configuration_issue:
        raise HTTPException(503)
    payloads: list[dict] = []

    async def fake_meta(request: httpx.Request) -> httpx.Response:
        if request.url.host != "graph.facebook.com":
            raise AssertionError("Unexpected fixture provider host")
        if request.method == "POST" and request.url.path.endswith("/901/messages"):
            payload = json.loads(request.content)
            if payload["to"] != PHONE:
                raise AssertionError("Unexpected fixture recipient")
            payloads.append(payload)
            return httpx.Response(200, json={"messages": [{"id": f"wamid.{uuid4().hex}"}]})
        return await fake_metadata(request)

    processed = await worker.process_whatsapp_batch()
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake_meta)) as http:
        provider = WhatsAppProviderClient(settings, test_client=http)
        # Start the next browser interaction with a full evidence window.
        # Cached evidence from an earlier locale can expire mid-confirmation.
        await qualification.refresh_evidence(settings, test_provider=provider, fresh=True)
        # Explicit test_provider results intentionally bypass the shared cache.
        # Use the fixture's FakeMetadataProvider so the campaign route sees it.
        inventory = await templates.template_inventory(settings, fresh=True)
        if templates.current_inventory(settings) is not inventory:
            raise AssertionError("Campaign template inventory was not refreshed")
        await campaigns.fanout_campaign_batch()
        await dispatch.dispatch_service_replies(test_provider=provider)
    return {"processed": processed, "messages": payloads}


# Preserve the real application's lifespan and register the test-only control
# before mounting it. The control is reached only through the test service.
app.mount("/", fixture_app)
