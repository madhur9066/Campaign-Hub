# File: emailer/app/main.py
import asyncio
import logging
import os
import uuid
from contextvars import ContextVar
from contextlib import asynccontextmanager
from datetime import datetime

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database import check_db_connection
from app.middleware.rate_limit import RateLimitMiddleware
from app.queues.redis_conn import check_redis_connection
from app.routers import auth, smtp, recipients, campaigns, analytics, tracking, templates

# ─── Request ID ───────────────────────────────────────────────────────────────
# Set per-request in the middleware below; readable anywhere via request_id_var.get()
request_id_var: ContextVar[str] = ContextVar("request_id", default="-")


class _RequestIdFilter(logging.Filter):
    """Inject the current request ID into every log record."""
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get("-")
        return True


# ─── Logging ──────────────────────────────────────────────────────────────────
os.makedirs("logs", exist_ok=True)
import sys as _sys
_console_handler = logging.StreamHandler()
if hasattr(_console_handler.stream, 'reconfigure'):
    try:
        _console_handler.stream.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
_LOG_FORMAT = "%(asctime)s [%(levelname)s] %(name)s [%(request_id)s]: %(message)s"
_console_handler.setFormatter(logging.Formatter(_LOG_FORMAT))
_console_handler.addFilter(_RequestIdFilter())
_file_handler = logging.FileHandler(settings.LOG_FILE, encoding='utf-8')
_file_handler.setFormatter(logging.Formatter(_LOG_FORMAT))
_file_handler.addFilter(_RequestIdFilter())
logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL, logging.INFO),
    format=_LOG_FORMAT,
    handlers=[_console_handler, _file_handler],
)
logger = logging.getLogger(__name__)

_scheduler_task = None


# ─── Lifespan ─────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    global _scheduler_task
    logger.info("Starting Emailer API...")

    db_ok = await check_db_connection()
    redis_ok = check_redis_connection()
    logger.info(f"Database: {'\u2713' if db_ok else '\u2717'}")
    logger.info(f"Redis:    {'\u2713' if redis_ok else '\u2717'}")

    if not db_ok:
        logger.critical(
            "Cannot connect to the database. "
            "Ensure MySQL is running and DATABASE_URL is correct in your .env file. "
            "Aborting startup."
        )
        raise RuntimeError(
            "Database unavailable \u2014 cannot start. "
            "Check that MySQL is running and DATABASE_URL is set correctly."
        )

    if not redis_ok:
        logger.critical(
            "Cannot connect to Redis. "
            "Ensure Redis is running and REDIS_HOST/REDIS_PORT are correct in your .env file. "
            "Aborting startup."
        )
        raise RuntimeError(
            "Redis unavailable \u2014 cannot start. "
            "Check that Redis is running and REDIS_HOST/REDIS_PORT are set correctly."
        )

    # Start background scheduler (DB and Redis confirmed healthy above)
    from app.services.scheduler import scheduler_loop
    _scheduler_task = asyncio.create_task(scheduler_loop())
    logger.info("Background scheduler started")

    yield

    # Graceful shutdown
    if _scheduler_task and not _scheduler_task.done():
        _scheduler_task.cancel()
        try:
            await _scheduler_task
        except asyncio.CancelledError:
            pass
    logger.info("Emailer API shut down cleanly")


# ─── App ──────────────────────────────────────────────────────────────────────
app = FastAPI(
    title="Emailer API",
    description="Bulk Email Marketing Platform",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    logger.error(f"422 Validation error on {request.method} {request.url.path}: {errors}")
    # Return a human-readable detail string instead of the raw Pydantic list
    messages = "; ".join(
        f"{' -> '.join(str(l) for l in e['loc'])}: {e['msg']}"
        for e in errors
    )
    return JSONResponse(status_code=422, content={"detail": messages})

# ─── Middleware ───────────────────────────────────────────────────────────────
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RateLimitMiddleware)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    """
    Fix 4.2: Generate a unique X-Request-ID for every request, set it in a
    ContextVar so all logger calls within the request automatically include it,
    and echo it back in the response header for client-side correlation.
    """
    req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    token = request_id_var.set(req_id)
    try:
        response = await call_next(request)
    finally:
        request_id_var.reset(token)
    response.headers["X-Request-ID"] = req_id
    return response


# ─── Routers ──────────────────────────────────────────────────────────────────
app.include_router(auth.router)
app.include_router(smtp.router)
app.include_router(recipients.router)
app.include_router(campaigns.router)
app.include_router(analytics.router)
app.include_router(tracking.router)
app.include_router(templates.router)


# ─── Health ───────────────────────────────────────────────────────────────────
@app.get("/api/health", tags=["meta"])
async def health():
    db_ok = await check_db_connection()
    redis_ok = check_redis_connection()
    return {
        "status": "ok" if (db_ok and redis_ok) else "degraded",
        "database": "connected" if db_ok else "disconnected",
        "redis": "connected" if redis_ok else "disconnected",
        "version": "1.0.0",
    }


@app.get("/api/health/scheduler", tags=["meta"])
async def health_scheduler():
    """
    Fix 4.1: Reports the last time the scheduler completed a tick successfully,
    the last error seen, and how many consecutive failures have occurred.
    Monitoring should alert if last_success_at is older than ~5 minutes.
    """
    from app.services.scheduler import scheduler_health
    state = scheduler_health

    last_success = state["last_success_at"]
    stale = False
    if last_success is None:
        stale = True
    else:
        stale = (datetime.utcnow() - last_success).total_seconds() > 300  # 5 min

    return {
        "status": "stale" if stale else "ok",
        "last_success_at": last_success,
        "last_error_at": state["last_error_at"],
        "last_error_msg": state["last_error_msg"],
        "consecutive_failures": state["consecutive_failures"],
    }


# ─── Static / SPA ─────────────────────────────────────────────────────────────
frontend_path = os.path.join(os.path.dirname(__file__), "..", "frontend")
if os.path.exists(frontend_path):
    static_path = os.path.join(frontend_path, "static")
    if os.path.exists(static_path):
        app.mount("/static", StaticFiles(directory=static_path), name="static")

    @app.get("/", include_in_schema=False)
    @app.get("/{path:path}", include_in_schema=False)
    async def serve_frontend(path: str = ""):
        if path.startswith("api/"):
            raise HTTPException(status_code=404)
        index_file = os.path.join(frontend_path, "templates", "index.html")
        if os.path.exists(index_file):
            return FileResponse(index_file)
        return JSONResponse({"message": "Emailer API is running. Frontend not found."})


if __name__ == "__main__":
    import uvicorn
    import platform

    is_windows = platform.system().lower() == "windows"

    # After — Windows-safe
    if settings.DEBUG or is_windows:
        uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=settings.DEBUG)
    else:
        uvicorn.run("app.main:app", host="0.0.0.0", port=8000, workers=4)