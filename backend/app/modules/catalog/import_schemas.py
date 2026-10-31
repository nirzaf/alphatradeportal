"""Bounded mapping and reviewed-plan response contracts."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, RootModel, field_validator, model_validator

IMPORT_TARGETS = frozenset(
    {
        "sku",
        "name",
        "description",
        "category",
        "pack",
        "price",
        "price_unit",
        "pieces_per_unit",
        "custom_unit_label",
        "old_price",
        "offer_price",
        "offer_starts_at",
        "offer_ends_at",
        "badge",
        "minimum_order",
        "order_increment",
        "max_quantity",
        "featured_rank",
        "show_stock_to_buyers",
        "active",
        "stock",
        "localized",
        "additional_category_ids",
    }
)


class ImportMapping(RootModel[dict[str, str]]):
    @model_validator(mode="after")
    def valid_mapping(self):
        mapping = self.root
        if (
            not mapping
            or len(mapping) > 64
            or any(not name.strip() or len(name) > 10000 for name in mapping)
        ):
            raise ValueError("IMPORT_MAPPING_INVALID")
        if len(set(mapping.values())) != len(mapping) or set(mapping.values()) - IMPORT_TARGETS:
            raise ValueError("IMPORT_MAPPING_INVALID")
        return self


class ImportPreviewOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["create_only", "update_only", "upsert"]
    delimiter: Literal["comma", "tab", "semicolon"] = "comma"
    sheet: str | None = Field(default=None, min_length=1, max_length=100)
    mapping: ImportMapping
    blank_policy: dict[str, Literal["keep", "clear"]] = Field(default_factory=dict)

    @model_validator(mode="after")
    def valid_blank_policy(self):
        if set(self.blank_policy) - set(self.mapping.root.values()):
            raise ValueError("IMPORT_MAPPING_INVALID")
        return self


class ChangePlanRowOut(BaseModel):
    row_number: int
    action: Literal["create", "update", "unchanged", "inventory_proposal", "invalid"]
    product_id: str | None
    resolved_sku: str | None
    expected_updated_at: datetime | None
    expected_inventory_unit_version: int | None
    intended_json: dict[str, Any]
    diff_json: dict[str, Any]
    errors_json: list[Any]


class PlanCommitItem(BaseModel):
    row_number: int
    product_id: str
    sku: str
    action: Literal["create", "update", "unchanged", "inventory_proposal"]


class PlanCommitPage(BaseModel):
    plan_id: str
    operation_id: UUID
    created: int
    updated: int
    unchanged: int
    page: int = 1
    limit: int = 25
    total: int
    items: list[PlanCommitItem]
    outcome: Literal["catalog_applied", "pending_approval"] | None = None
    proposal_id: str | None = None


class PlanCommitOut(PlanCommitPage):
    replayed: bool


class PlanActionCounts(BaseModel):
    create: int
    update: int
    unchanged: int
    invalid: int
    inventory_proposal: int


class ChangePlanOut(BaseModel):
    id: str
    kind: Literal["import", "bulk_edit", "inventory_proposals"]
    plan_hash: str
    source_hash: str
    schema_version: int
    options: dict[str, Any]
    row_count: int
    error_count: int
    action_counts: PlanActionCounts
    status: Literal["previewed", "committed"]
    created_at: datetime
    expires_at: datetime
    page: int
    limit: int
    rows: list[ChangePlanRowOut]
    commit_result: PlanCommitPage | None = None


class PlanCommit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    plan_hash: str = Field(pattern=r"^[0-9a-f]{64}$")

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value):
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        try:
            if value != str(UUID(value)):
                raise ValueError("INPUT_INVALID")
        except (ValueError, AttributeError) as exc:
            raise ValueError("INPUT_INVALID") from exc
        return value
