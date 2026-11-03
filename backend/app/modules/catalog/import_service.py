"""Read-only import projection and actor-owned change-plan retrieval."""

import hashlib
import json
from collections import Counter
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal, cast

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.modules.catalog.access import authorize_product_changes
from app.modules.catalog.customer_pricing_models import CustomerPriceRule
from app.modules.catalog.import_models import CatalogChangePlan
from app.modules.catalog.import_parser import parse_catalog_file_async
from app.modules.catalog.import_plan_store import store_change_plan
from app.modules.catalog.import_projection import map_import_row
from app.modules.catalog.import_schemas import ImportPreviewOptions
from app.modules.catalog.models import Product, ProductCategory
from app.modules.catalog.products_router import ProductCreate, ProductPatch
from app.modules.catalog.service import category_for_write, validate_additional_categories
from app.modules.catalog.sku import SKU_GENERATION_ATTEMPTS, build_sku_candidate
from app.modules.catalog.validation import (
    PG_INTEGER_MAX,
    selling_unit_changed,
    validate_new_selling_unit,
    validate_projected_product,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import require_permissions
from app.platform.inventory_hooks import inventory_unit_changes_blocked


def _safe_errors(error: ValidationError) -> list[dict[str, str]]:
    return [
        {"field": str(e["loc"][0]) if e["loc"] else "row", "code": "FIELD_INVALID"}
        for e in error.errors()
    ]


def _json_value(value: Any) -> Any:
    def convert(item):
        if isinstance(item, (Decimal, datetime)):
            return str(item) if isinstance(item, Decimal) else item.isoformat()
        raise TypeError("Unsupported import value")

    return json.loads(json.dumps(value, default=convert))


def _previous_value(product: Product, field: str) -> Any:
    if field == "additional_category_ids":
        return [link.category_id for link in product.additional_category_links]
    return getattr(product, field, None)


def _field_changed(product: Product, field: str, value: Any) -> bool:
    previous = _previous_value(product, field)
    if field == "additional_category_ids":
        return set(previous or []) != set(value or [])
    return previous != value


async def preview_import(
    db: AsyncSession,
    actor: AuthenticatedUser,
    data: bytes,
    *,
    filename: str,
    options: ImportPreviewOptions,
) -> CatalogChangePlan:
    """Persist a review plan without changing products, stock or mutation audit."""
    if actor.role != "super_admin":
        await require_permissions(actor, db, "catalog.read")
    sheet = await parse_catalog_file_async(
        data, filename=filename, sheet_name=options.sheet, delimiter=options.delimiter
    )
    if not sheet.rows or set(options.mapping.root) - set(sheet.headers):
        raise HTTPException(422, detail={"code": "IMPORT_MAPPING_INVALID"})
    mapped = [map_import_row(sheet, row, options) for row in sheet.rows]
    explicit = [values["sku"] for values, _ in mapped if values.get("sku")]
    counts = Counter(explicit)
    products = (
        (
            await db.execute(
                select(Product)
                .options(
                    selectinload(Product.additional_category_links), selectinload(Product.images)
                )
                .where(Product.sku.in_(explicit))
            )
        )
        .scalars()
        .all()
    )
    categories = (await db.execute(select(ProductCategory))).scalars().all()
    by_category = {category.name.lower(): category for category in categories}
    by_sku = {product.sku: product for product in products}
    reserved = set(explicit)
    output: list[dict[str, Any]] = []
    pending_skus: list[tuple[int, str]] = []
    unit_changes: dict[int, tuple[int, Product]] = {}
    for ordinal, (source, (values, errors)) in enumerate(
        zip(sheet.rows, mapped, strict=True), start=1
    ):
        sku = values.get("sku")
        product = by_sku.get(sku) if isinstance(sku, str) else None
        if sku and counts[sku] > 1:
            errors.append({"field": "sku", "code": "DUPLICATE_SKU_IN_BATCH"})
        if (options.mode == "create_only" and product is not None) or (
            options.mode == "update_only" and product is None
        ):
            errors.append({"field": "sku", "code": "IMPORT_MODE_MISMATCH"})
        body = {key: value for key, value in values.items() if key not in {"sku", "active"}}
        resolved_category = ""
        projection: dict[str, Any] = {}
        intended: dict[str, Any] = {}
        try:
            if product is None:
                model = ProductCreate.model_validate(
                    {
                        **body,
                        **({"sku": sku} if sku else {}),
                        **({"active": values["active"]} if "active" in values else {}),
                    }
                )
                validate_new_selling_unit(model, require_count=True, validate=True)
                projection = model.model_dump(
                    mode="python", exclude={"sku", "image_url", "image_urls", "staged_upload_ids"}
                )
                intended = model.model_dump(
                    mode="json", exclude={"sku", "image_url", "image_urls", "staged_upload_ids"}
                )
            else:
                model = ProductPatch.model_validate(body)
                projection = model.model_dump(mode="python", exclude_unset=True)
                intended = model.model_dump(mode="json", exclude_unset=True)
                if "active" in values:
                    projection["active"] = intended["active"] = values["active"]
            validate_projected_product(projection, previous=product)
            restoring = bool(product and not product.active and projection.get("active") is True)
            effective_active = projection.get("active", product.active if product else True)
            category = category_for_write(
                by_category,
                projection.get("category", product.category if product else ""),
                allow_inactive=bool(
                    product
                    and not effective_active
                    and projection.get("category", product.category) == product.category
                ),
            )
            resolved_category = category.name
            if (
                product is not None
                and "category" in projection
                and "additional_category_ids" not in projection
            ):
                existing_ids = {link.category_id for link in product.additional_category_links}
                if category.id in existing_ids:
                    projection["additional_category_ids"] = sorted(existing_ids - {category.id})
                    intended["additional_category_ids"] = projection["additional_category_ids"]
            await authorize_product_changes(db, actor, projection, product)
            if "additional_category_ids" in projection:
                validate_additional_categories(
                    by_category,
                    projection["additional_category_ids"],
                    category.name,
                    existing_ids={link.category_id for link in product.additional_category_links}
                    if product
                    else set(),
                    allow_existing_inactive=bool(product and not effective_active),
                )
            elif restoring and product is not None:
                validate_additional_categories(
                    by_category,
                    [link.category_id for link in product.additional_category_links],
                    category.name,
                )
            if restoring and product is not None:
                validate_projected_product(
                    {
                        **projection,
                        "minimum_order": projection.get("minimum_order", product.minimum_order),
                        "max_quantity": projection.get("max_quantity", product.max_quantity),
                    },
                    previous=product,
                )
                if (
                    not product.sku.strip()
                    or not str(projection.get("name", product.name)).strip()
                    or projection.get("price", product.price) <= 0
                ):
                    raise HTTPException(422, detail={"code": "PRODUCT_NOT_READY_FOR_RESTORE"})
        except ValidationError as exc:
            errors.extend(_safe_errors(exc))
        except HTTPException as exc:
            if exc.status_code in {401, 403, 503}:
                raise
            detail = exc.detail if isinstance(exc.detail, dict) else {}
            errors.append({"field": "row", "code": str(detail.get("code", "FIELD_INVALID"))})
        if product is not None and not errors and selling_unit_changed(product, projection):
            unit_changes[product.id] = (len(output), product)
        if not sku and product is None and not errors:
            pending_skus.append((len(output), resolved_category))
        if errors:
            diff = {}
        elif product is None:
            diff = {key: {"before": None, "after": value} for key, value in intended.items()}
        else:
            diff = {
                key: {"before": _json_value(_previous_value(product, key)), "after": intended[key]}
                for key in intended
                if key != "expected_updated_at" and _field_changed(product, key, projection[key])
            }
        action = (
            "invalid"
            if errors
            else "create"
            if product is None
            else "update"
            if diff
            else "unchanged"
        )
        output.append(
            {
                "row_number": ordinal,
                "source_row_number": source.number,
                "action": action,
                "product_id": product.id if product else None,
                "resolved_sku": sku,
                "expected_updated_at": product.updated_at if product else None,
                "expected_inventory_unit_version": product.inventory_unit_version
                if product
                else None,
                "intended_json": intended if intended else values,
                "diff_json": diff,
                "errors_json": errors,
            }
        )
    if unit_changes:
        ids = sorted(unit_changes)
        occupied = await inventory_unit_changes_blocked(db, ids)
        priced = set(
            (
                await db.scalars(
                    select(CustomerPriceRule.product_id)
                    .where(
                        CustomerPriceRule.product_id.in_(ids), CustomerPriceRule.active.is_(True)
                    )
                    .distinct()
                )
            ).all()
        )
        for identity, (index, product) in unit_changes.items():
            code = None
            if identity in occupied or any(
                (getattr(product, field, 0) or 0) != 0
                for field in ("stock", "reserved_stock", "non_sellable_stock")
            ):
                code = "INVENTORY_UNIT_CHANGE_NOT_EMPTY"
            elif (product.inventory_unit_version or 1) >= PG_INTEGER_MAX:
                code = "INVENTORY_TOTAL_RANGE"
            elif identity in priced:
                code = "INVENTORY_UNIT_ACTIVE_PRICE_RULE"
            if code:
                output[index]["action"] = "invalid"
                output[index]["diff_json"] = {}
                output[index]["errors_json"].append({"field": "price_unit", "code": code})
    # Allocate candidates in bounded batches: no query per imported product.
    for _ in range(SKU_GENERATION_ATTEMPTS):
        if not pending_skus:
            break
        candidates: dict[str, tuple[int, str]] = {}
        for index, category in pending_skus:
            candidate = build_sku_candidate(category)
            if candidate not in reserved and candidate not in candidates:
                candidates[candidate] = (index, category)
        occupied = set(
            (await db.scalars(select(Product.sku).where(Product.sku.in_(list(candidates))))).all()
        )
        accepted = {
            candidate: target
            for candidate, target in candidates.items()
            if candidate not in occupied
        }
        completed = set()
        for candidate, (index, _category) in accepted.items():
            output[index]["resolved_sku"] = candidate
            reserved.add(candidate)
            completed.add(index)
        pending_skus = [
            (index, category) for index, category in pending_skus if index not in completed
        ]
    for index, _category in pending_skus:
        output[index]["action"] = "invalid"
        output[index]["diff_json"] = {}
        output[index]["errors_json"].append({"field": "sku", "code": "SKU_ALREADY_EXISTS"})
    return await store_change_plan(
        db,
        actor_id=actor.id,
        kind="import",
        source_hash=hashlib.sha256(data).hexdigest(),
        options=options.model_dump(mode="json"),
        rows=output,
    )


async def preview_bulk_edit(db: AsyncSession, actor: AuthenticatedUser, body) -> CatalogChangePlan:
    """Review an explicit selection; never mutate products or inventory in this path."""
    from app.platform.inventory_hooks import preview_inventory_adjustment_plan

    if actor.role != "super_admin":
        await require_permissions(actor, db, "catalog.read")
    normalized = body.model_dump(mode="json")
    source_hash = hashlib.sha256(
        json.dumps(normalized, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()
    if body.mode == "inventory_proposals":
        intent = {key: normalized[key] for key in ("reason", "reason_code", "lines")}
        rows = await preview_inventory_adjustment_plan(db, actor.id, intent)
        return await store_change_plan(
            db,
            actor_id=actor.id,
            kind="inventory_proposals",
            source_hash=source_hash,
            options={
                **{key: normalized[key] for key in ("mode", "reason", "reason_code")},
                "outcome": "pending_approval",
                "selected_product_count": len({line.product_id for line in body.lines}),
            },
            rows=rows,
        )

    changes = body.changes.model_dump(mode="python", exclude_unset=True)
    if "additional_category_ids" in changes:
        changes["additional_category_ids"] = [
            int(value) for value in changes["additional_category_ids"]
        ]
    product_ids = [int(item.product_id) for item in body.products]
    products = (
        (
            await db.execute(
                select(Product)
                .options(
                    selectinload(Product.additional_category_links), selectinload(Product.images)
                )
                .where(Product.id.in_(product_ids))
            )
        )
        .scalars()
        .all()
    )
    by_id = {product.id: product for product in products}
    categories = (await db.execute(select(ProductCategory))).scalars().all()
    by_category = {category.name.lower(): category for category in categories}
    output = []
    for index, selected in enumerate(body.products, 1):
        product = by_id.get(int(selected.product_id))
        errors: list[dict[str, str]] = []
        projection: dict[str, Any] = {}
        diff: dict[str, Any] = {}
        if product is None:
            errors.append({"field": "product_id", "code": "RESOURCE_NOT_FOUND"})
        else:
            try:
                patch = ProductPatch.model_validate(
                    {key: value for key, value in changes.items() if key != "active"}
                )
                projection = patch.model_dump(mode="python", exclude_unset=True)
                if "active" in changes:
                    projection["active"] = changes["active"]
                await authorize_product_changes(db, actor, projection, product)
                if selected.expected_updated_at != product.updated_at:
                    raise HTTPException(409, detail={"code": "VERSION_CONFLICT"})
                validate_projected_product(projection, previous=product)
                effective_active = projection.get("active", product.active)
                restoring = not product.active and effective_active is True
                category = category_for_write(
                    by_category,
                    projection.get("category", product.category),
                    allow_inactive=bool(
                        not effective_active
                        and projection.get("category", product.category) == product.category
                    ),
                )
                if "category" in projection:
                    projection["category"] = category.name
                if "category" in projection and "additional_category_ids" not in projection:
                    existing_ids = {link.category_id for link in product.additional_category_links}
                    if category.id in existing_ids:
                        projection["additional_category_ids"] = sorted(existing_ids - {category.id})
                if "additional_category_ids" in projection:
                    validate_additional_categories(
                        by_category,
                        projection["additional_category_ids"],
                        category.name,
                        existing_ids={
                            link.category_id for link in product.additional_category_links
                        },
                        allow_existing_inactive=not effective_active,
                    )
                elif restoring:
                    validate_additional_categories(
                        by_category,
                        [link.category_id for link in product.additional_category_links],
                        category.name,
                    )
                if restoring and (
                    not product.sku.strip()
                    or not str(projection.get("name", product.name)).strip()
                    or projection.get("price", product.price) <= 0
                ):
                    raise HTTPException(422, detail={"code": "PRODUCT_NOT_READY_FOR_RESTORE"})
                for field, value in projection.items():
                    if _field_changed(product, field, value):
                        before = _previous_value(product, field)
                        if field == "additional_category_ids":
                            before = [str(item) for item in before]
                            value = [str(item) for item in value]
                        diff[field] = {"before": _json_value(before), "after": _json_value(value)}
            except ValidationError as exc:
                errors.extend(_safe_errors(exc))
            except HTTPException as exc:
                if exc.status_code in {401, 403, 503}:
                    raise
                detail = exc.detail if isinstance(exc.detail, dict) else {}
                errors.append({"field": "row", "code": str(detail.get("code", "FIELD_INVALID"))})
                diff = {}
        output.append(
            {
                "row_number": index,
                "source_row_number": index,
                "action": "invalid" if errors else "update" if diff else "unchanged",
                "product_id": product.id if product else None,
                "resolved_sku": product.sku if product else None,
                "expected_updated_at": selected.expected_updated_at,
                "expected_inventory_unit_version": product.inventory_unit_version
                if product
                else None,
                "intended_json": {field: value["after"] for field, value in diff.items()},
                "diff_json": diff,
                "errors_json": errors,
            }
        )
    if all(row["action"] == "unchanged" for row in output):
        raise HTTPException(422, detail={"code": "EMPTY_BULK_EDIT"})
    return await store_change_plan(
        db,
        actor_id=actor.id,
        kind="bulk_edit",
        source_hash=source_hash,
        options={"mode": body.mode, "reason": body.reason},
        rows=output,
    )


async def read_change_plan(
    db: AsyncSession, actor: AuthenticatedUser, plan_id: int, *, page: int, limit: int
):
    """Recheck the caller's permissions before returning any retained row values."""
    from app.modules.catalog.access import LOW_STOCK_ALERT_FIELDS, PRICE_FIELDS, STOCK_FIELDS
    from app.modules.catalog.import_models import CatalogChangePlanRow
    from app.modules.catalog.import_plan_store import read_actor_plan
    from app.modules.catalog.import_schemas import (
        ChangePlanOut,
        ChangePlanRowOut,
        PlanActionCounts,
        PlanCommitPage,
    )

    if actor.role != "super_admin":
        await require_permissions(actor, db, "catalog.read")
    plan = await read_actor_plan(db, actor_id=actor.id, plan_id=plan_id)
    if plan is None:
        raise HTTPException(404, detail={"code": "PLAN_NOT_FOUND"})
    rows = (
        (
            await db.execute(
                select(CatalogChangePlanRow)
                .where(CatalogChangePlanRow.plan_id == plan_id)
                .order_by(CatalogChangePlanRow.row_number)
            )
        )
        .scalars()
        .all()
    )
    if actor.role != "super_admin":
        required = set()
        for row in rows:
            if plan.kind == "inventory_proposals":
                required.add("inventory.adjust")
                continue
            fields = set(row.diff_json)
            if row.action == "create":
                required.update({"catalog.write", "catalog.prices.write", "inventory.adjust"})
            else:
                if fields & PRICE_FIELDS:
                    required.add("catalog.prices.write")
                if fields & STOCK_FIELDS:
                    required.add("inventory.adjust")
                if fields & LOW_STOCK_ALERT_FIELDS:
                    required.add("inventory.alerts.manage")
                if (
                    fields
                    - PRICE_FIELDS
                    - STOCK_FIELDS
                    - LOW_STOCK_ALERT_FIELDS
                    - {"sku", "expected_updated_at"}
                ):
                    required.add("catalog.write")
        await require_permissions(actor, db, *sorted(required))
    selected = rows[(page - 1) * limit : page * limit]
    commit_result: PlanCommitPage | None = None
    if plan.status == "committed" and plan.result_json is not None:
        commit_result = PlanCommitPage.model_validate(
            {
                **plan.result_json,
                "page": page,
                "limit": limit,
                "items": plan.result_json["items"][(page - 1) * limit : page * limit],
            }
        )
    return ChangePlanOut(
        id=str(plan.id),
        kind=cast(Literal["import", "bulk_edit", "inventory_proposals"], plan.kind),
        plan_hash=plan.plan_hash,
        source_hash=plan.source_hash,
        schema_version=plan.schema_version,
        options=plan.options_json,
        row_count=plan.row_count,
        error_count=plan.error_count,
        action_counts=PlanActionCounts(
            **{
                name: sum(row.action == name for row in rows)
                for name in ("create", "update", "unchanged", "invalid", "inventory_proposal")
            }
        ),
        status=cast(Literal["previewed", "committed"], plan.status),
        created_at=plan.created_at,
        expires_at=plan.expires_at,
        page=page,
        limit=limit,
        commit_result=commit_result,
        rows=[
            ChangePlanRowOut(
                row_number=row.source_row_number,
                action=cast(
                    Literal["create", "update", "unchanged", "inventory_proposal", "invalid"],
                    row.action,
                ),
                product_id=str(row.product_id) if row.product_id is not None else None,
                resolved_sku=row.resolved_sku,
                expected_updated_at=row.expected_updated_at,
                expected_inventory_unit_version=row.expected_inventory_unit_version,
                intended_json=row.intended_json,
                diff_json=row.diff_json,
                errors_json=row.errors_json,
            )
            for row in selected
        ],
    )


def _plan_facts(rows):
    return [
        {
            "row_number": row.row_number,
            "source_row_number": row.source_row_number,
            "action": row.action,
            "product_id": row.product_id,
            "resolved_sku": row.resolved_sku,
            "expected_updated_at": row.expected_updated_at,
            "expected_inventory_unit_version": row.expected_inventory_unit_version,
            "intended_json": row.intended_json,
            "diff_json": row.diff_json,
            "errors_json": row.errors_json,
        }
        for row in rows
    ]


async def commit_change_plan(
    db: AsyncSession, actor: AuthenticatedUser, plan_id: int, body, request
):
    """Commit exactly one immutable reviewed plan or replay its retained receipt."""
    from datetime import datetime, timezone

    from sqlalchemy import text

    from app.modules.catalog.access import refresh_product_writer
    from app.modules.catalog.bulk_edit_schemas import (
        BulkCatalogChanges,
        BulkInventoryProposalPreview,
    )
    from app.modules.catalog.customer_pricing import lock_pricing_context
    from app.modules.catalog.customer_pricing_schemas import pricing_id
    from app.modules.catalog.import_models import CatalogChangePlanRow
    from app.modules.catalog.import_plan_store import canonical_plan_hash, read_actor_plan
    from app.modules.catalog.import_schemas import PlanCommitOut
    from app.modules.catalog.products_router import (
        ReviewedBulkProductsRequest,
        execute_bulk_upsert,
        validate_locked_reviewed_rows,
    )
    from app.modules.catalog.service import lock_product_categories
    from app.platform.auth.policy import policy_lock
    from app.platform.inventory_hooks import (
        ReviewedAdjustment,
        ReviewedAdjustmentLine,
        lock_reviewed_opening_location,
        prepare_reviewed_inventory_products,
        submit_inventory_adjustment_plan,
    )
    from app.platform.observability.audit import record_event

    if db.info.get("request_identity", {}).get("support_session_id") or db.info.get(
        "support_identity"
    ):
        raise HTTPException(403, detail={"code": "SUPPORT_REPORTING_ACTION_FORBIDDEN"})
    await policy_lock(db)
    await refresh_product_writer(db, actor)
    operation_key = int.from_bytes(
        hashlib.sha256(f"catalog-plan:{body.operation_id}".encode()).digest()[:8],
        "big",
        signed=True,
    )
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": operation_key})
    await refresh_product_writer(db, actor)
    # Authorize all affected fields before either replaying or reading plan values.
    await read_change_plan(db, actor, plan_id, page=1, limit=1)
    plan = await read_actor_plan(db, actor_id=actor.id, plan_id=plan_id)
    if plan is None:
        raise HTTPException(404, detail={"code": "PLAN_NOT_FOUND"})
    request_hash = hashlib.sha256(
        json.dumps(
            {"plan_id": str(plan_id), "plan_hash": body.plan_hash},
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.scalar(
        select(CatalogChangePlan).where(CatalogChangePlan.commit_operation_id == body.operation_id)
    )
    if prior is not None and (
        prior.id != plan_id
        or prior.actor_id != actor.id
        or prior.commit_request_hash != request_hash
    ):
        raise HTTPException(409, detail={"code": "OPERATION_CONFLICT"})

    def replay(current):
        if current.status != "committed":
            return None
        if current.commit_operation_id != body.operation_id:
            raise HTTPException(409, detail={"code": "PLAN_ALREADY_COMMITTED"})
        if current.commit_request_hash != request_hash or current.result_json is None:
            raise HTTPException(409, detail={"code": "OPERATION_CONFLICT"})
        return PlanCommitOut(
            **{**current.result_json, "items": current.result_json["items"][:25]}, replayed=True
        )

    previous = replay(plan)
    if previous is not None:
        return previous
    rows = (
        (
            await db.execute(
                select(CatalogChangePlanRow)
                .where(CatalogChangePlanRow.plan_id == plan_id)
                .order_by(CatalogChangePlanRow.row_number)
            )
        )
        .scalars()
        .all()
    )
    if (
        plan.plan_hash != body.plan_hash
        or canonical_plan_hash(actor.id, plan.kind, plan.options_json, _plan_facts(rows))
        != plan.plan_hash
    ):
        raise HTTPException(409, detail={"code": "PLAN_STALE"})
    if plan.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(410, detail={"code": "PLAN_EXPIRED"})
    allowed_actions = {
        "import": {"create", "update", "unchanged"},
        "bulk_edit": {"update", "unchanged"},
        "inventory_proposals": {"inventory_proposal"},
    }
    if (
        plan.error_count
        or plan.kind not in allowed_actions
        or any(row.action not in allowed_actions[plan.kind] or row.errors_json for row in rows)
    ):
        raise HTTPException(409, detail={"code": "PLAN_INVALID"})
    request_id = request.headers.get("x-request-id")
    if plan.kind == "inventory_proposals":
        try:
            proposal = BulkInventoryProposalPreview.model_validate(
                {
                    "mode": "inventory_proposals",
                    "reason": plan.options_json["reason"],
                    "reason_code": plan.options_json["reason_code"],
                    "lines": [row.intended_json for row in rows],
                }
            )
            if any(
                row.product_id != int(line.product_id)
                or row.expected_inventory_unit_version is None
                or row.expected_inventory_unit_version <= 0
                or not row.resolved_sku
                for row, line in zip(rows, proposal.lines, strict=True)
            ):
                raise ValueError("PLAN_INVALID")
        except (ValidationError, ValueError, KeyError) as exc:
            raise HTTPException(409, detail={"code": "PLAN_INVALID"}) from exc
        plan = await db.scalar(
            select(CatalogChangePlan)
            .where(CatalogChangePlan.id == plan_id, CatalogChangePlan.actor_id == actor.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if plan is None:
            raise HTTPException(404, detail={"code": "PLAN_NOT_FOUND"})
        previous = replay(plan)
        if previous is not None:
            return previous
        if plan.expires_at <= datetime.now(timezone.utc):
            raise HTTPException(410, detail={"code": "PLAN_EXPIRED"})
        await refresh_product_writer(db, actor)
        intent = ReviewedAdjustment(
            operation_id=body.operation_id,
            reason=proposal.reason,
            reason_code=proposal.reason_code,
            lines=tuple(
                ReviewedAdjustmentLine(
                    product_id=line.product_id,
                    expected_sku=cast(str, row.resolved_sku),
                    location_id=line.location_id,
                    expected_balance_version=line.expected_balance_version,
                    expected_unit_version=cast(int, row.expected_inventory_unit_version),
                    delta_on_hand=line.delta_on_hand,
                    delta_non_sellable=line.delta_non_sellable,
                )
                for row, line in zip(rows, proposal.lines, strict=True)
            ),
        )
        receipt = await submit_inventory_adjustment_plan(
            db, actor, intent, source_plan_id=plan.id, request_id=request_id
        )
        try:
            pricing_id(receipt.proposal_id)
        except ValueError as exc:
            raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"}) from exc
        if receipt.status != "submitted":
            raise HTTPException(503, detail={"code": "INVENTORY_WRITER_UNAVAILABLE"})
        items = [
            {
                "row_number": row.source_row_number,
                "product_id": str(row.product_id),
                "sku": row.resolved_sku,
                "action": row.action,
            }
            for row in rows
        ]
        result = {
            "plan_id": str(plan.id),
            "operation_id": str(body.operation_id),
            "created": 0,
            "updated": 0,
            "unchanged": 0,
            "page": 1,
            "limit": 25,
            "total": len(items),
            "items": items,
            "outcome": "pending_approval",
            "proposal_id": receipt.proposal_id,
        }
        plan.status = "committed"
        plan.commit_operation_id = body.operation_id
        plan.commit_request_hash = request_hash
        plan.committed_at = datetime.now(timezone.utc)
        plan.result_json = result
        await db.flush()
        return PlanCommitOut(**{**result, "items": items[:25]}, replayed=False)
    create_count = sum(row.action == "create" for row in rows)
    prepared = await prepare_reviewed_inventory_products(
        db, create_count, actor_id=actor.id, request_id=request_id
    )
    if not create_count:
        await lock_pricing_context(db)
    await refresh_product_writer(db, actor)
    plan = await db.scalar(
        select(CatalogChangePlan)
        .where(CatalogChangePlan.id == plan_id, CatalogChangePlan.actor_id == actor.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if plan is None:
        raise HTTPException(404, detail={"code": "PLAN_NOT_FOUND"})
    previous = replay(plan)
    if previous is not None:
        return previous
    if plan.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(410, detail={"code": "PLAN_EXPIRED"})
    if create_count:
        await lock_reviewed_opening_location(db)
    relevant_skus = [row.resolved_sku for row in rows if row.resolved_sku]
    products = (
        (
            await db.execute(
                select(Product)
                .options(
                    selectinload(Product.additional_category_links), selectinload(Product.images)
                )
                .where(Product.sku.in_(relevant_skus))
            )
        )
        .scalars()
        .all()
    )
    by_sku = {product.sku: product for product in products}
    inputs = []
    selected_fields = []
    reviewed_snapshots = [
        {
            "action": row.action,
            "sku": row.resolved_sku,
            "product_id": row.product_id,
            "updated_at": row.expected_updated_at,
            "unit_version": row.expected_inventory_unit_version,
        }
        for row in rows
    ]
    for row in rows:
        product = by_sku.get(row.resolved_sku) if row.resolved_sku is not None else None
        if row.action == "create":
            if product is not None or not row.resolved_sku:
                raise HTTPException(409, detail={"code": "PLAN_STALE"})
            create_values = {**row.intended_json, "sku": row.resolved_sku}
            if create_values.get("custom_unit_label") is None:
                create_values.pop("custom_unit_label", None)
            inputs.append(create_values)
            selected_fields.append(set(row.intended_json))
        else:
            if (
                product is None
                or product.id != row.product_id
                or product.updated_at != row.expected_updated_at
                or product.inventory_unit_version != row.expected_inventory_unit_version
            ):
                raise HTTPException(409, detail={"code": "PLAN_STALE"})
            if row.action == "update":
                intended = dict(row.intended_json)
                if plan.kind == "bulk_edit":
                    try:
                        BulkCatalogChanges.model_validate(intended)
                    except ValidationError as exc:
                        raise HTTPException(409, detail={"code": "PLAN_INVALID"}) from exc
                    if "additional_category_ids" in intended:
                        intended["additional_category_ids"] = [
                            int(value) for value in intended["additional_category_ids"]
                        ]
                    # Offer changes must pass the existing all-three-fields policy.
                    # Unchanged members come from the version-checked product;
                    # the retained diff and audit still show only actual changes.
                    offer_fields = {"offer_price", "offer_starts_at", "offer_ends_at"}
                    if offer_fields.intersection(intended):
                        for field in offer_fields - intended.keys():
                            intended[field] = getattr(product, field)
                update_values = {
                    "sku": product.sku,
                    "name": product.name,
                    "category": product.category,
                    "price": str(product.price),
                    "expected_updated_at": product.updated_at.isoformat(),
                    **intended,
                }
                if update_values.get("custom_unit_label") is None:
                    update_values.pop("custom_unit_label", None)
                inputs.append(update_values)
                selected_fields.append(set(intended))
    if inputs:
        try:
            bulk = ReviewedBulkProductsRequest.model_validate({"products": inputs})
            await execute_bulk_upsert(
                bulk,
                request,
                db,
                actor,
                reviewed_fields=selected_fields,
                prepared_ids=prepared,
                reviewed_snapshots=reviewed_snapshots,
            )
        except ValidationError as exc:
            raise HTTPException(409, detail={"code": "PLAN_STALE"}) from exc
        except HTTPException as exc:
            detail = exc.detail if isinstance(exc.detail, dict) else {}
            if exc.status_code in {409, 422, 428} or detail.get("code") in {
                "CATEGORY_NOT_FOUND",
                "CATEGORY_INACTIVE",
            }:
                raise HTTPException(409, detail={"code": "PLAN_STALE"}) from exc
            raise
    else:
        await lock_product_categories(db, [product.category for product in products])
        locked = (
            await db.scalars(
                select(Product)
                .where(Product.sku.in_(relevant_skus))
                .order_by(Product.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
        await refresh_product_writer(db, actor)
        validate_locked_reviewed_rows(reviewed_snapshots, list(locked))
    products = (
        (await db.execute(select(Product).where(Product.sku.in_(relevant_skus)))).scalars().all()
    )
    by_sku = {product.sku: product for product in products}
    items = []
    for row in rows:
        product = by_sku.get(row.resolved_sku) if row.resolved_sku is not None else None
        if product is None:
            raise HTTPException(409, detail={"code": "PLAN_STALE"})
        items.append(
            {
                "row_number": row.source_row_number,
                "product_id": str(product.id),
                "sku": product.sku,
                "action": row.action,
            }
        )
        if row.action != "unchanged":
            await record_event(
                db,
                event_type="catalog_reviewed_plan_applied",
                actor_id=actor.id,
                target_type="product",
                target_id=product.id,
                previous={key: value["before"] for key, value in row.diff_json.items()},
                new={
                    "plan_id": str(plan.id),
                    "source_row": row.source_row_number,
                    "changes": {key: value["after"] for key, value in row.diff_json.items()},
                    **({"reason": plan.options_json["reason"]} if plan.kind == "bulk_edit" else {}),
                },
                request_id=request_id,
            )
    result = {
        "plan_id": str(plan.id),
        "operation_id": str(body.operation_id),
        "created": sum(row.action == "create" for row in rows),
        "updated": sum(row.action == "update" for row in rows),
        "unchanged": sum(row.action == "unchanged" for row in rows),
        "page": 1,
        "limit": 25,
        "total": len(items),
        "items": items,
        "outcome": "catalog_applied" if plan.kind == "bulk_edit" else None,
    }
    plan.status = "committed"
    plan.commit_operation_id = body.operation_id
    plan.commit_request_hash = request_hash
    plan.committed_at = datetime.now(timezone.utc)
    plan.result_json = result
    await db.flush()
    return PlanCommitOut(**{**result, "items": items[:25]}, replayed=False)
