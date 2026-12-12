import json
from dataclasses import replace

import httpx
import pytest
from app.modules.whatsapp import templates
from app.modules.whatsapp.provider import WhatsAppProviderClient
from app.platform.settings.config import Settings
from pydantic import SecretStr


def mapping(**changes):
    return {
        "name": "fixture_status",
        "language": "en_US",
        "category": "UTILITY",
        "variables": ["order_reference", "portal_link"],
        **changes,
    }


def config(raw=None):
    return Settings(
        _env_file=None,
        environment="test",
        whatsapp_enabled=True,
        whatsapp_waba_id="902",
        whatsapp_phone_number_id="901",
        whatsapp_app_secret=SecretStr("fixture"),
        whatsapp_access_token=SecretStr("fixture"),
        whatsapp_webhook_verify_token=SecretStr("fixture"),
        runtime_settings_encryption_key="fixture",
        whatsapp_template_mappings=SecretStr(
            raw
            if raw is not None
            else json.dumps({"version": 3, "purposes": {"submitted": {"en": mapping()}}})
        ),
    )


def metadata(**changes):
    return {
        "name": "fixture_status",
        "category": "UTILITY",
        "language": "en_US",
        "status": "APPROVED",
        "parameter_format": "POSITIONAL",
        "components": [
            {
                "type": "BODY",
                "text": "Reference {{1}}. See {{2}}",
                "example": {"body_text": [["private-example"]]},
            }
        ],
        **changes,
    }


async def inventory(settings, *pages):
    requests = []

    def request(req):
        assert req.method == "GET" and req.url.host == "graph.facebook.com"
        assert req.url.path == "/v26.0/902/message_templates"
        assert req.url.params["fields"].endswith("parameter_format,components")
        requests.append(req)
        return httpx.Response(200, json=pages[len(requests) - 1])

    async with httpx.AsyncClient(transport=httpx.MockTransport(request)) as http:
        result = await templates.template_inventory(
            settings, test_provider=WhatsAppProviderClient(settings, test_client=http)
        )
    return result, requests


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "not json",
        '{"version":1,"version":2,"purposes":{}}',
        '{"version":true,"purposes":{}}',
        "x" * 16385,
        *[
            json.dumps({"version": 2, "purposes": entries})
            for entries in (
                {"arbitrary": {"en": mapping()}},
                {"submitted": {"de": mapping()}},
                {"submitted": {"ta": mapping()}},
                {"approved": {"en": mapping(body="do not pass through")}},
                {"submitted": {"en": mapping()}, "approved": {"en": mapping()}},
                {"marketing_promotion": {"en": mapping()}},
                {"pilot_test": {"en": mapping()}},
                {"submitted": {"en": mapping(variables=["portal_link", "portal_link"])}},
                {"submitted": {"en": mapping(variables=["private_field"])}},
                {},
            )
        ],
    ],
)
def test_mapping_validation_fails_closed_without_echo(raw):
    with pytest.raises(ValueError, match="^WA_TEMPLATE_UNAVAILABLE$"):
        templates.configured_mappings(config(raw))


@pytest.mark.asyncio
async def test_complete_cursor_reconstruction_and_immutable_selection():
    settings = config()
    result, requests = await inventory(
        settings,
        {
            "data": [],
            "paging": {
                "next": "https://untrusted.invalid/wrong-path",
                "cursors": {"after": "opaque+cursor="},
            },
        },
        {"data": [metadata()]},
    )
    assert len(requests) == 2 and requests[1].url.params["after"] == "opaque+cursor="
    assert "private-example" not in repr(result) and "Reference" not in repr(result)
    selection = templates.select_template(settings, result, purpose="submitted", locale="en")
    assert selection.mapping_version == 3 and selection.language == "en_US"
    message = selection.render({"portal_link": "https://buyer.test", "order_reference": "AT-123"})
    assert message.body_parameters == ("AT-123", "https://buyer.test")
    changed, _ = await inventory(
        settings, {"data": [metadata(components=[{"type": "BODY", "text": "Changed {{1}} {{2}}"}])]}
    )
    assert selection != templates.select_template(
        settings, changed, purpose="submitted", locale="en"
    )
    for scoped, snapshot, locale in (
        (settings, replace(result, expires_at=0), "en"),
        (settings, result, "ta"),
        (settings.model_copy(update={"whatsapp_access_token": SecretStr("rotated")}), result, "en"),
    ):
        with pytest.raises(ValueError, match="^WA_TEMPLATE_UNAVAILABLE$"):
            templates.select_template(scoped, snapshot, purpose="submitted", locale=locale)
    with pytest.raises(ValueError, match="^WA_TEMPLATE_UNAVAILABLE$"):
        selection.render({"portal_link": "missing order reference"})


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "changes",
    [
        {"category": "MARKETING"},
        {"status": "PAUSED"},
        {"status": "REJECTED"},
        {"language": "ta"},
        {"parameter_format": "NAMED"},
        {"components": []},
        {"components": [{"type": "BODY", "text": "Only {{1}}"}]},
        {"components": [{"type": "BODY", "text": "{{2}} {{1}}"}]},
        {"components": [{"type": "BODY", "text": "{{1}} {{2}} {{name}}"}]},
        {"components": [{"type": "HEADER"}, {"type": "BODY", "text": "{{1}} {{2}}"}]},
    ],
)
async def test_template_must_match_current_category_status_locale_and_slots(changes):
    settings = config()
    result, _ = await inventory(settings, {"data": [metadata(**changes)]})
    with pytest.raises(ValueError, match="^WA_TEMPLATE_UNAVAILABLE$"):
        templates.select_template(settings, result, purpose="submitted", locale="en")


@pytest.mark.asyncio
async def test_partial_or_ambiguous_inventory_never_authorizes():
    settings = config()

    def page(cursor):
        return {"data": [metadata()], "paging": {"next": "unused", "cursors": {"after": cursor}}}

    for pages in (
        (page(""),),
        (page("repeat"), page("repeat")),
        tuple(page(str(i)) for i in range(4)),
        ({"data": [metadata(), metadata(status="PAUSED")]},),
    ):
        result, requests = await inventory(settings, *pages)
        assert len(requests) == len(pages) and not result.items
    disabled = settings.model_copy(update={"whatsapp_enabled": False})
    snapshot, requests = await inventory(disabled)
    assert snapshot.status == "not_configured" and not requests


@pytest.mark.asyncio
async def test_template_diagnostics_compare_category_and_slots_without_body():
    settings = config()
    valid, _ = await inventory(settings, {"data": [metadata()]})
    checks = templates.mapping_checks(settings, valid)
    assert checks and [item.model_dump() for item in checks] == [
        {"name": "fixture_status", "language": "en_US", "purpose": "submitted", "status": "matched"}
    ]
    for different, expected in [
        (metadata(category="MARKETING"), "mismatch"),
        (metadata(components=[{"type": "BODY", "text": "Order {{1}}"}]), "mismatch"),
        (metadata(status="PAUSED"), "unavailable"),
    ]:
        snapshot, _ = await inventory(settings, {"data": [different]})
        checks = templates.mapping_checks(settings, snapshot)
        assert checks and checks[0].status == expected
        with pytest.raises(ValueError):
            templates.select_template(settings, snapshot, purpose="submitted", locale="en")
    assert templates.mapping_checks(settings, replace(valid, expires_at=0)) is None
    assert templates.mapping_checks(config("invalid"), valid) is None
    invalid = config("invalid")
    snapshot, _ = await inventory(invalid, {"data": []})
    assert templates.mapping_checks(invalid, snapshot) == []
