import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.database import SessionLocal, ensure_schema_migrations
from app.routers import (
    analytics,
    auth,
    doctors,
    documents,
    patients,
    questionnaire,
    queue,
    summaries,
    triage,
)
from app.utils.config import get_settings
from app.utils.seed import seed_demo_data

settings = get_settings()
logger = logging.getLogger("carebridge")


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_schema_migrations()
    db = SessionLocal()
    try:
        seed_demo_data(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="CareBridge API",
    description=(
        "CareBridge: AI-Assisted Pre-Consultation Patient History Digitization and Management System. "
        "Assistive pre-consultation tool only; does not independently diagnose or prescribe."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

class JsonExceptionMiddleware:
    """Convert unhandled exceptions to JSON inside CORSMiddleware so CORS headers are preserved."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        response_started = False

        async def send_wrapper(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            if response_started:
                raise
            logger.exception(
                "Unhandled error during %s %s",
                scope.get("method", ""),
                scope.get("path", ""),
            )
            resp = JSONResponse(
                status_code=500,
                content={"detail": "Internal server error. Please retry in a moment."},
            )
            await resp(scope, receive, send)


# Add JsonExceptionMiddleware before CORSMiddleware so CORSMiddleware wraps it as outer layer.
app.add_middleware(JsonExceptionMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_origin_regex=r"^https://minor-project(-[a-zA-Z0-9-]+)?\.vercel\.app$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(patients.router)
app.include_router(questionnaire.router)
app.include_router(documents.router)
app.include_router(triage.router)
app.include_router(summaries.router)
app.include_router(queue.router)
app.include_router(doctors.router)
app.include_router(analytics.router)


@app.get("/", tags=["System"])
def root_status():
    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "health": "/api/health",
        "docs": "/docs",
    }


@app.get("/api/health", tags=["System"])
def health_check():
    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "safety_notice": "Assistive pre-consultation system; requires clinician verification.",
    }
