from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, StrictBool


class SavedProductIdsOut(BaseModel):
    product_ids: list[int] = Field(alias="productIds")

    model_config = ConfigDict(populate_by_name=True)


class LegacyFavoritesImportIn(BaseModel):
    product_ids: list[int] = Field(alias="productIds", min_length=1, max_length=500)
    confirmed: bool = False

    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class DraftCartItem(BaseModel):
    product_id: int = Field(alias="productId", gt=0)
    quantity: int = Field(ge=1, le=100000)

    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class DraftCartIn(BaseModel):
    items: list[DraftCartItem] = Field(default_factory=list, max_length=100)

    model_config = ConfigDict(extra="forbid")


class DraftCartMutation(DraftCartIn):
    expected_version: int = Field(alias="expectedVersion", ge=0)


class DraftCartNotice(BaseModel):
    product_id: int = Field(alias="productId")
    requested_quantity: int = Field(alias="requestedQuantity")
    quantity: int | None
    code: str


class DraftCartOut(BaseModel):
    items: list[DraftCartItem]
    version: int
    updated_at: str | None = Field(default=None, alias="updatedAt")
    notices: list[DraftCartNotice] = Field(default_factory=list)

    model_config = ConfigDict(populate_by_name=True)


class BuyerNotificationPreferences(BaseModel):
    promotional_in_app: bool = Field(alias="promotionalInApp")
    promotional_email: bool = Field(alias="promotionalEmail")
    promotional_sms: bool = Field(alias="promotionalSms")
    stock_alert_in_app: bool = Field(alias="stockAlertInApp")
    stock_alert_email: bool = Field(alias="stockAlertEmail")
    stock_alert_sms: bool = Field(alias="stockAlertSms")
    order_update_in_app: bool = Field(alias="orderUpdateInApp")
    order_update_email: bool = Field(alias="orderUpdateEmail")
    order_update_sms: bool = Field(alias="orderUpdateSms")

    model_config = ConfigDict(populate_by_name=True)


class BuyerNotificationPreferencesPatch(BaseModel):
    promotional_in_app: StrictBool | None = Field(default=None, alias="promotionalInApp")
    promotional_email: StrictBool | None = Field(default=None, alias="promotionalEmail")
    promotional_sms: StrictBool | None = Field(default=None, alias="promotionalSms")
    stock_alert_in_app: StrictBool | None = Field(default=None, alias="stockAlertInApp")
    stock_alert_email: StrictBool | None = Field(default=None, alias="stockAlertEmail")
    stock_alert_sms: StrictBool | None = Field(default=None, alias="stockAlertSms")
    order_update_in_app: StrictBool | None = Field(default=None, alias="orderUpdateInApp")
    order_update_email: StrictBool | None = Field(default=None, alias="orderUpdateEmail")
    order_update_sms: StrictBool | None = Field(default=None, alias="orderUpdateSms")

    model_config = ConfigDict(extra="forbid", populate_by_name=True)


__all__ = [
    "BuyerNotificationPreferencesPatch",
    "BuyerNotificationPreferences",
    "DraftCartIn",
    "DraftCartItem",
    "DraftCartOut",
    "LegacyFavoritesImportIn",
    "SavedProductIdsOut",
]
