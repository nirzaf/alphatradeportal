"""Authenticated, read-only catalog import previews."""

import re
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.access import refresh_product_writer
from app.modules.catalog.bulk_edit_schemas import BulkEditPreview, BulkInventoryProposalPreview
from app.modules.catalog.import_parser import MAX_UPLOAD
from app.modules.catalog.import_schemas import (
    ChangePlanOut,
    ImportPreviewOptions,
    PlanCommit,
    PlanCommitOut,
)
from app.modules.catalog.import_service import (
    commit_change_plan,
    preview_bulk_edit,
    preview_import,
    read_change_plan,
)
from app.platform.auth.access import CatalogManager
from app.platform.auth.policy import policy_lock
from app.platform.database.database import get_commit_before_response_db, get_db


class ImportRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def safe(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from exc

        return safe


router = APIRouter(prefix="/api/v1/admin", tags=["catalog-imports"], route_class=ImportRoute)
BulkPreview = Annotated[BulkEditPreview | BulkInventoryProposalPreview, Field(discriminator="mode")]


@router.post("/catalog-imports/preview", response_model=ChangePlanOut)
async def preview_catalog_import(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    upload: Annotated[UploadFile, File(alias="file")],
    options: Annotated[str, Form(max_length=100_000)],
):
    response.headers["Cache-Control"] = "private, no-store"
    try:
        settings = ImportPreviewOptions.model_validate_json(options)
    except ValidationError as exc:
        raise HTTPException(422, detail={"code": "IMPORT_MAPPING_INVALID"}) from exc
    try:
        data = await upload.read(MAX_UPLOAD + 1)
    finally:
        await upload.close()
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, detail={"code": "IMPORT_LIMIT_EXCEEDED"})
    if db.info.get("request_identity", {}).get("support_session_id") or db.info.get(
        "support_identity"
    ):
        raise HTTPException(403, detail={"code": "SUPPORT_REPORTING_ACTION_FORBIDDEN"})
    await policy_lock(db)
    await refresh_product_writer(db, actor)
    plan = await preview_import(db, actor, data, filename=upload.filename or "", options=settings)
    return await read_change_plan(db, actor, plan.id, page=1, limit=25)


@router.post("/catalog-bulk-edits/preview", response_model=ChangePlanOut)
async def preview_catalog_bulk_edit(
    body: BulkPreview,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
):
    response.headers["Cache-Control"] = "private, no-store"
    if db.info.get("request_identity", {}).get("support_session_id") or db.info.get(
        "support_identity"
    ):
        raise HTTPException(403, detail={"code": "SUPPORT_REPORTING_ACTION_FORBIDDEN"})
    await policy_lock(db)
    await refresh_product_writer(db, actor)
    plan = await preview_bulk_edit(db, actor, body)
    return await read_change_plan(db, actor, plan.id, page=1, limit=25)


@router.get("/catalog-change-plans/{plan_id}", response_model=ChangePlanOut)
async def get_catalog_change_plan(
    plan_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    page: Annotated[int, Query(ge=1, le=5000)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    response.headers["Cache-Control"] = "private, no-store"
    if not re.fullmatch(r"[1-9][0-9]{0,18}", plan_id) or int(plan_id) > 9223372036854775807:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "plan_id"})
    await policy_lock(db)
    await refresh_product_writer(db, actor)
    return await read_change_plan(db, actor, int(plan_id), page=page, limit=limit)


@router.post("/catalog-change-plans/{plan_id}/commit", response_model=PlanCommitOut)
async def post_catalog_change_plan_commit(
    plan_id: str,
    body: PlanCommit,
    request: Request,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
):
    response.headers["Cache-Control"] = "private, no-store"
    if not re.fullmatch(r"[1-9][0-9]{0,18}", plan_id) or int(plan_id) > 9223372036854775807:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "plan_id"})
    return await commit_change_plan(db, actor, int(plan_id), body, request)
