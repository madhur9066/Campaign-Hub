# File: emailer/app/middleware/rate_limit.py
"""
Sliding-window rate limiter backed by Redis.
Falls back to passthrough if Redis is unavailable or rate limiting is disabled.

Auth endpoints (/login, /register) are keyed on IP alone (not IP+path) and
capped at a much lower limit to prevent credential-stuffing and enumeration
attacks. All other endpoints use the standard IP+path key and the configured
global limit.
"""
import time
import logging
from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from app.config import settings

logger = logging.getLogger(__name__)

# Paths that bypass rate limiting entirely (high-volume, unauthenticated)
EXEMPT_PATHS = {"/api/health", "/api/v1/track/open", "/api/v1/track/click"}

# Paths that get a tight per-IP limit regardless of the global RATE_LIMIT_REQUESTS.
# These are keyed on IP only (not IP+path) so rotating paths doesn't help attackers.
_AUTH_PATHS = {
    "/api/v1/auth/login",
    "/api/v1/auth/register",
    "/api/v1/auth/refresh",
}
# Max requests per RATE_LIMIT_WINDOW seconds for auth endpoints
_AUTH_RATE_LIMIT = 10


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        if not settings.RATE_LIMIT_ENABLED:
            return await call_next(request)

        path = request.url.path

        if any(path.startswith(p) for p in EXEMPT_PATHS):
            return await call_next(request)

        client_ip = request.client.host if request.client else "unknown"

        # Decide limit and Redis key based on whether this is a sensitive auth path
        if path in _AUTH_PATHS:
            # Key on IP only — path rotation cannot reset the counter
            key = f"rl_auth:{client_ip}"
            limit = _AUTH_RATE_LIMIT
        else:
            key = f"rl:{client_ip}:{path}"
            limit = settings.RATE_LIMIT_REQUESTS

        try:
            from app.queues.redis_conn import get_redis_connection
            redis = get_redis_connection()
            now = int(time.time())
            window_start = now - settings.RATE_LIMIT_WINDOW

            pipe = redis.pipeline()
            pipe.zremrangebyscore(key, 0, window_start)
            pipe.zadd(key, {str(now): now})
            pipe.zcard(key)
            pipe.expire(key, settings.RATE_LIMIT_WINDOW * 2)
            results = pipe.execute()
            request_count = results[2]

            remaining = max(0, limit - request_count)

            if request_count > limit:
                logger.warning(
                    "Rate limit exceeded for %s on %s (count=%d, limit=%d)",
                    client_ip, path, request_count, limit,
                )
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Too many requests. Please slow down."},
                    headers={
                        "Retry-After": str(settings.RATE_LIMIT_WINDOW),
                        "X-RateLimit-Limit": str(limit),
                        "X-RateLimit-Remaining": "0",
                        "X-RateLimit-Reset": str(now + settings.RATE_LIMIT_WINDOW),
                    },
                )

        except Exception as e:
            logger.debug("Rate limiter skipped (Redis unavailable): %s", e)
            return await call_next(request)

        response = await call_next(request)

        # Attach rate-limit headers to successful responses so clients can self-throttle
        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        response.headers["X-RateLimit-Reset"] = str(now + settings.RATE_LIMIT_WINDOW)

        return response