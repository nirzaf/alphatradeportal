"""Self-scoped release update intent and public deployment identity."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.app_updates.models import AppUpdateRequest
from app.modules.notifications.public import publish_app_update_requested
from app.platform.auth.access import ActiveUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/app-updates", tags=["application updates"])
PortalName = Literal["buyer", "admin", "super_admin"]


class UpdateRequestBody(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    expected_deployment_generation: str = Field(
        alias="expectedDeploymentGeneration", min_length=1, max_length=96
    )


class ReleaseTarget(BaseModel):
    portal: PortalName
    build_id: str = Field(alias="buildId")
    release_sha: str = Field(alias="releaseSha")
    deployment_generation: str = Field(alias="deploymentGeneration")
    protocol_version: int = Field(default=1, alias="protocolVersion")

    model_config = ConfigDict(populate_by_name=True)


class UpdateIntent(BaseModel):
    deployment_generation: str = Field(alias="deploymentGeneration")
    requested_at: datetime = Field(alias="requestedAt")

    model_config = ConfigDict(populate_by_name=True)


class UpdateState(BaseModel):
    target: ReleaseTarget
    request: UpdateIntent | None


class UpdateRequestAccepted(BaseModel):
    request_recorded: bool = Field(alias="requestRecorded")
    target: ReleaseTarget


def portal_for_role(role: str) -> PortalName:
    if role == "buyer":
        return "buyer"
    if role in {"admin", "catalog_staff"}:
        return "admin"
    if role == "super_admin":
        return "super_admin"
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION")


def release_target(portal: PortalName) -> ReleaseTarget:
    return ReleaseTarget(
        portal=portal,
        buildId=":".join((portal, settings.release_sha, settings.deployment_generation)),
        releaseSha=settings.release_sha,
        deploymentGeneration=settings.deployment_generation,
    )


def _state(record: AppUpdateRequest | None, target: ReleaseTarget) -> UpdateState:
    intent = None
    if record and record.deployment_generation == target.deployment_generation:
        intent = UpdateIntent(
            deploymentGeneration=record.deployment_generation,
            requestedAt=record.requested_at,
        )
    return UpdateState(target=target, request=intent)


@router.get("/state", response_model=UpdateState)
async def get_update_state(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: ActiveUser,
    identity: CurrentIdentity,
) -> UpdateState:
    response.headers["Cache-Control"] = "no-store"
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_REPORTING_ACTION_FORBIDDEN")
    portal = portal_for_role(user.role)
    target = release_target(portal)
    record = await db.get(AppUpdateRequest, (user.id, portal))
    return _state(record, target)


@router.post(
    "/request",
    response_model=UpdateRequestAccepted,
)
async def request_update(
    body: UpdateRequestBody,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    user: ActiveUser,
    identity: CurrentIdentity,
) -> UpdateRequestAccepted:
    response.headers["Cache-Control"] = "no-store"
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_REPORTING_ACTION_FORBIDDEN")
    portal = portal_for_role(user.role)
    target = release_target(portal)
    if body.expected_deployment_generation != target.deployment_generation:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="UPDATE_TARGET_CHANGED",
            headers={"Cache-Control": "no-store"},
        )

    statement = (
        insert(AppUpdateRequest)
        .values(
            user_id=user.id,
            portal=portal,
            deployment_generation=target.deployment_generation,
        )
        .on_conflict_do_update(
            index_elements=[AppUpdateRequest.user_id, AppUpdateRequest.portal],
            set_={
                "deployment_generation": target.deployment_generation,
                "requested_at": func.now(),
            },
            where=AppUpdateRequest.deployment_generation != target.deployment_generation,
        )
        .returning(AppUpdateRequest.user_id)
    )
    changed = (await db.execute(statement)).scalar_one_or_none() is not None
    if changed:
        await publish_app_update_requested(db, user.id)
    return UpdateRequestAccepted(requestRecorded=True, target=target)
