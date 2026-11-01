"""Internal-task delegation routes with capability-classified access."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.tasks.schemas import (
    TaskAssigneePage,
    TaskCommentCreate,
    TaskCommentOut,
    TaskCommentPage,
    TaskContextPut,
    TaskContextUpdated,
    TaskCreate,
    TaskCreated,
    TaskHistoryPage,
    TaskOut,
    TaskPage,
    TaskPatch,
    TaskPriority,
    TaskStatus,
    TaskTransition,
    TaskTransitioned,
    TaskUpdated,
    _identifier,
)
from app.modules.tasks.service import (
    create_task,
    create_task_comment,
    list_eligible_assignees,
    list_task_comments,
    list_task_history,
    list_tasks,
    patch_task,
    put_task_context,
    read_task,
    transition_task,
)
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db, get_db


class TaskRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def sanitized(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from exc

        return sanitized


router = APIRouter(prefix="/api/v1/admin/tasks", tags=["internal-tasks"], route_class=TaskRoute)


def parse_task_id(value: str) -> int:
    try:
        return int(_identifier(value))
    except ValueError as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from exc


@router.get("", response_model=TaskPage)
async def get_tasks(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    status: TaskStatus | None = None,
    assignee_id: str | None = None,
    priority: TaskPriority | None = None,
    overdue: bool = False,
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> TaskPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_tasks(
        db,
        actor,
        status=status,
        assignee_id=parse_task_id(assignee_id) if assignee_id is not None else None,
        priority=priority,
        overdue=overdue,
        page=page,
        limit=limit,
    )


@router.post("", response_model=TaskCreated)
async def post_task(
    body: TaskCreate,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> TaskCreated:
    response.headers["Cache-Control"] = "private, no-store"
    return await create_task(db, actor, body, request_id=request.headers.get("x-request-id"))


@router.get("/assignees", response_model=TaskAssigneePage)
async def get_assignees(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> TaskAssigneePage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_eligible_assignees(db, actor, page=page, limit=limit)


@router.get("/{task_id}", response_model=TaskOut)
async def get_task(
    task_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TaskOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_task(db, actor, parse_task_id(task_id))


@router.get("/{task_id}/history", response_model=TaskHistoryPage)
async def get_task_history(
    task_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> TaskHistoryPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_task_history(db, actor, parse_task_id(task_id), page=page, limit=limit)


@router.get("/{task_id}/comments", response_model=TaskCommentPage)
async def get_task_comments(
    task_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> TaskCommentPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_task_comments(db, actor, parse_task_id(task_id), page=page, limit=limit)


@router.post("/{task_id}/comments", response_model=TaskCommentOut)
async def post_task_comment(
    task_id: str,
    body: TaskCommentCreate,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> TaskCommentOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await create_task_comment(
        db,
        actor,
        parse_task_id(task_id),
        body,
        request_id=request.headers.get("x-request-id"),
    )


@router.patch("/{task_id}", response_model=TaskUpdated)
async def update_task(
    task_id: str,
    body: TaskPatch,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> TaskUpdated:
    response.headers["Cache-Control"] = "private, no-store"
    return await patch_task(
        db, actor, parse_task_id(task_id), body, request_id=request.headers.get("x-request-id")
    )


@router.post("/{task_id}/transitions", response_model=TaskTransitioned)
async def post_transition(
    task_id: str,
    body: TaskTransition,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> TaskTransitioned:
    response.headers["Cache-Control"] = "private, no-store"
    return await transition_task(
        db, actor, parse_task_id(task_id), body, request_id=request.headers.get("x-request-id")
    )


@router.put("/{task_id}/context", response_model=TaskContextUpdated)
async def update_task_context(
    task_id: str,
    body: TaskContextPut,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> TaskContextUpdated:
    response.headers["Cache-Control"] = "private, no-store"
    return await put_task_context(
        db, actor, parse_task_id(task_id), body, request_id=request.headers.get("x-request-id")
    )
