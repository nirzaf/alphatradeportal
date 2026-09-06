import pytest
from app.modules.notifications.stock_alerts_router import _valid_destination


@pytest.mark.parametrize(
    "channel,user,valid",
    [
        ("in_app", {}, True),
        ("email", {"email": "buyer@example.com"}, True),
        ("email", {"email": "phone-user@phone.invalid"}, False),
        ("email", {"email": "invalid"}, False),
        ("email", {}, False),
        ("sms", {"phone": "+94771234567"}, True),
        ("sms", {"phone": "0771234567"}, True),
        ("sms", {"phone": "abc"}, False),
        ("sms", {}, False),
    ],
)
def test_stock_alert_destination(channel, user, valid):
    assert _valid_destination(channel, user) is valid
