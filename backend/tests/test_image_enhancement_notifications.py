import pytest
from app.modules.notifications import image_enhancement_ready


class _Mappings:
    def __init__(self, requester):
        self.requester = requester

    def mappings(self):
        return self

    def one_or_none(self):
        return self.requester


class _Session:
    def __init__(self, requester):
        self.requester = requester

    async def execute(self, _statement):
        return _Mappings(self.requester)


@pytest.mark.asyncio
async def test_completion_fanout_skips_missing_requester(monkeypatch):
    calls = []
    monkeypatch.setattr(
        image_enhancement_ready,
        "create_notification",
        lambda *_args, **_kwargs: calls.append("notification"),
    )

    await image_enhancement_ready.notify_image_enhancement_ready(
        _Session(None),
        requested_by=None,
        entity_type="media_asset",
        entity_id=4,
        original_url="https://cdn.test/original.jpg",
        enhanced_url="https://cdn.test/enhanced.webp",
        label="Asset",
    )
    await image_enhancement_ready.notify_image_enhancement_ready(
        _Session(None),
        requested_by=9,
        entity_type="media_asset",
        entity_id=4,
        original_url="https://cdn.test/original.jpg",
        enhanced_url="https://cdn.test/enhanced.webp",
        label="Asset",
    )
    assert calls == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("entity_type", "entity_id", "product_id", "image_id", "expected_fragment"),
    [
        ("product_image", 8, 12, 8, "section=catalog"),
        ("media_asset", 21, None, None, "section=media"),
    ],
)
async def test_completion_fanout_queues_notification_and_review_email(
    monkeypatch, entity_type, entity_id, product_id, image_id, expected_fragment
):
    notifications = []
    emails = []

    async def record_notification(*_args, **kwargs):
        notifications.append(kwargs)

    async def record_email(*args, **kwargs):
        emails.append((args, kwargs))

    monkeypatch.setattr(image_enhancement_ready, "create_notification", record_notification)
    monkeypatch.setattr(image_enhancement_ready, "queue_email", record_email)
    requester = {
        "id": 9,
        "email": "admin@example.test",
        "contact_name": "Admin",
        "business_name": "Alpha Trade",
        "language_preference": "en",
    }

    await image_enhancement_ready.notify_image_enhancement_ready(
        _Session(requester),
        requested_by=9,
        entity_type=entity_type,
        entity_id=entity_id,
        product_id=product_id,
        image_id=image_id,
        original_url="https://cdn.test/original.jpg",
        enhanced_url="https://cdn.test/enhanced.webp",
        label="Test image",
    )

    assert notifications[0]["user_id"] == 9
    assert notifications[0]["entity_type"] == entity_type
    template_data = emails[0][0][3]
    assert expected_fragment in template_data["url"]
    assert template_data["approveUrl"].endswith("reviewIntent=approve")
    assert template_data["rejectUrl"].endswith("reviewIntent=reject")
    assert template_data["originalImageUrl"].endswith("original.jpg")
    assert template_data["enhancedImageUrl"].endswith("enhanced.webp")
