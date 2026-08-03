from contextlib import asynccontextmanager

from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.routers import buyers, catalog, onboarding, orders, portal, users


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: could run migrations or warm caches here
    yield
    # Shutdown


app = FastAPI(
    title="Alpha Trade Center API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(users.router)
app.include_router(onboarding.router)
app.include_router(portal.router)
app.include_router(buyers.router)
app.include_router(catalog.router)
app.include_router(orders.router)


@app.get("/api/health", tags=["system"])
async def health(db: Annotated[AsyncSession, Depends(get_db)]) -> dict[str, str]:
    try:
        await db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Database unavailable") from exc
    return {"status": "ok"}
