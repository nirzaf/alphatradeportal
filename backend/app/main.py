from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import auth, buyers, catalog, orders, portal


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
    allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(portal.router)
app.include_router(buyers.router)
app.include_router(catalog.router)
app.include_router(orders.router)


@app.get("/api/health")
async def health():
    return {"status": "ok"}
