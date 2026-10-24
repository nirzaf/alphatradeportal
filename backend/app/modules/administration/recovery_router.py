"""Metadata-only Super Admin backup and staged recovery endpoints."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration import recovery
from app.modules.administration.recovery import RecoveryControllerError
from app.modules.administration.schemas import (
    RecoveryJobListOut,
    RecoveryJobOut,
    RecoveryOperationRequest,
    RecoveryPointListOut,
    RecoverySummaryOut,
    StageRestoreRequest,
)
from app.platform.auth.access import RecentSuperAdmin, SuperAdmin
from app.platform.database.database import get_commit_before_response_db
from app.platform.observability import audit as audit_service

router = APIRouter(prefix="/api/v1/super-admin", tags=["super-admin-recovery"])
SAFE_OPERATIONS = {
    "sync_media",
    "reconcile_media",
    "verify_backups",
    "archive_postgres",
    "sync_postgres_warm_copy",
    "restore_drill",
}
OPERATION_CONFIRMATIONS = {
    "sync_media": "RUN SYNC RECENT MEDIA",
    "reconcile_media": "RUN FULL MEDIA RECONCILE",
    "verify_backups": "RUN VERIFY BACKUPS",
    "archive_postgres": "RUN ARCHIVE POSTGRESQL",
    "sync_postgres_warm_copy": "RUN SYNC POSTGRESQL WARM COPY",
    "restore_drill": "RUN RESTORE DRILL",
}


def _map_error(error: RecoveryControllerError) -> HTTPException:
    code = error.code
    known = {
        "RECOVERY_POINT_NOT_FOUND",
        "RECOVERY_POINT_NOT_VERIFIED",
        "STAGE_JOB_NOT_FOUND",
        "STAGE_JOB_NOT_READY",
        "INVALID_RECOVERY_POINT",
        "INVALID_JOB",
        "OPERATION_ALREADY_RUNNING",
    }
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT
        if code in known
        else status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=code,
    )


async def _audit(
    db: AsyncSession,
    *,
    actor_id: int,
    event: str,
    request: Request,
    reason: str | None = None,
    target: str | None = None,
) -> None:
    await audit_service.record_event(
        db,
        event_type=event,
        actor_id=actor_id,
        target_type="recovery" if target else "backup",
        target_id=target,
        reason=reason or "Super Admin recovery control-plane operation",
        request_id=request.headers.get("x-request-id") or request.headers.get("x-correlation-id"),
    )


@router.get("/backups/summary", response_model=RecoverySummaryOut)
async def backup_summary(_super_admin: SuperAdmin) -> dict:
    try:
        return await recovery.summary()
    except RecoveryControllerError as error:
        raise _map_error(error) from error


@router.get("/backups/jobs", response_model=RecoveryJobListOut)
async def backup_jobs(_super_admin: SuperAdmin) -> dict:
    try:
        return await recovery.jobs()
    except RecoveryControllerError as error:
        raise _map_error(error) from error


@router.get("/backups/jobs/{job_id}", response_model=RecoveryJobOut)
async def backup_job(job_id: str, _super_admin: SuperAdmin) -> dict:
    try:
        response = await recovery.job(job_id)
        if response.get("item") is None:
            raise HTTPException(status_code=404, detail="RECOVERY_JOB_NOT_FOUND")
        return response["item"]
    except RecoveryControllerError as error:
        raise _map_error(error) from error


@router.get("/recovery-points", response_model=RecoveryPointListOut)
async def list_recovery_points(_super_admin: SuperAdmin) -> dict:
    try:
        return await recovery.recovery_points()
    except RecoveryControllerError as error:
        raise _map_error(error) from error


@router.post(
    "/backups/operations/{operation}",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=RecoveryJobOut,
)
async def start_backup_operation(
    operation: Literal[
        "sync_media",
        "reconcile_media",
        "verify_backups",
        "archive_postgres",
        "sync_postgres_warm_copy",
        "restore_drill",
    ],
    body: RecoveryOperationRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict:
    if operation not in SAFE_OPERATIONS:
        raise HTTPException(status_code=422, detail="OPERATION_NOT_ALLOWED")
    if body.confirmation.casefold() != OPERATION_CONFIRMATIONS[operation].casefold():
        raise HTTPException(status_code=422, detail="CONFIRMATION_MISMATCH")
    try:
        response = await recovery.start_operation(operation)
    except RecoveryControllerError as error:
        raise _map_error(error) from error
    await _audit(
        db,
        actor_id=super_admin.id,
        event="super_admin_backup_operation_started",
        request=request,
        reason=body.reason,
        target=operation,
    )
    return response


@router.post(
    "/restores/{recovery_point_id}/stage",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=RecoveryJobOut,
)
async def stage_recovery_point(
    recovery_point_id: str,
    body: StageRestoreRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict:
    if body.confirmation.casefold() != f"STAGE RESTORE {recovery_point_id}".casefold():
        raise HTTPException(status_code=422, detail="CONFIRMATION_MISMATCH")
    try:
        response = await recovery.stage_restore(recovery_point_id)
    except RecoveryControllerError as error:
        raise _map_error(error) from error
    await _audit(
        db,
        actor_id=super_admin.id,
        event="super_admin_recovery_stage_requested",
        request=request,
        reason=body.reason,
        target=recovery_point_id,
    )
    return response


@router.post(
    "/restores/{job_id}/validate",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=RecoveryJobOut,
)
async def validate_staged_restore(
    job_id: str,
    body: RecoveryOperationRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict:
    if body.confirmation.casefold() != "VALIDATE RESTORE".casefold():
        raise HTTPException(status_code=422, detail="CONFIRMATION_MISMATCH")
    try:
        response = await recovery.validate_restore(job_id)
    except RecoveryControllerError as error:
        raise _map_error(error) from error
    await _audit(
        db,
        actor_id=super_admin.id,
        event="super_admin_recovery_validation_requested",
        request=request,
        reason=body.reason,
        target=job_id,
    )
    return response
