# File: emailer/app/utils/auth.py
import time
import secrets
import string
from datetime import datetime, timedelta
from typing import Optional

from jose import JWTError, jwt
from passlib.context import CryptContext
from fastapi import HTTPException, Request, status, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.config import settings
from app.database import get_db
from app.models.models import User, UserRole

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto", bcrypt__rounds=12)
security = HTTPBearer()
security_optional = HTTPBearer(auto_error=False)


# ─── Password helpers ─────────────────────────────────────────────────────────

def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)


def validate_password_strength(password: str) -> str:
    """Raise ValueError if password does not meet strength requirements.
    Returns the password unchanged so it can be used as a Pydantic validator."""
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters")
    return password


# ─── Token helpers ────────────────────────────────────────────────────────────

def _new_jti() -> str:
    """Generate a unique JWT ID."""
    return secrets.token_urlsafe(32)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + (
        expires_delta or timedelta(minutes=settings.JWT_ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "type": "access", "jti": _new_jti()})
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + timedelta(days=settings.JWT_REFRESH_TOKEN_EXPIRE_DAYS)
    to_encode.update({"exp": expire, "type": "refresh", "jti": _new_jti()})
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        payload = jwt.decode(
            token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM]
        )
        return payload
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )


# ─── Token blocklist (Redis) ──────────────────────────────────────────────────

def _blocklist_key(jti: str) -> str:
    return f"token_blocklist:{jti}"


def revoke_token(payload: dict) -> None:
    """Add a token's jti to the Redis blocklist, expiring when the token itself expires."""
    jti = payload.get("jti")
    exp = payload.get("exp")
    if not jti or not exp:
        return
    ttl = int(exp - time.time())
    if ttl <= 0:
        return  # already expired — nothing to block
    try:
        from app.queues.redis_conn import get_redis_connection
        get_redis_connection().setex(_blocklist_key(jti), ttl, "1")
    except Exception:
        # Redis unavailable — log and continue; token will expire naturally
        import logging
        logging.getLogger(__name__).warning(
            "Could not write to token blocklist (Redis unavailable); "
            "token jti=%s will expire at %s", jti, exp
        )


def _is_token_revoked(jti: Optional[str]) -> bool:
    """Return True if the jti is present in the Redis blocklist."""
    if not jti:
        return False
    try:
        from app.queues.redis_conn import get_redis_connection
        return get_redis_connection().exists(_blocklist_key(jti)) == 1
    except Exception:
        # If Redis is down, fail open (don't block all users)
        return False


# ─── API key helper ───────────────────────────────────────────────────────────

def generate_api_key() -> str:
    alphabet = string.ascii_letters + string.digits
    return "EM_" + "".join(secrets.choice(alphabet) for _ in range(40))


async def get_user_by_api_key(api_key: str, db: AsyncSession) -> Optional[User]:
    result = await db.execute(
        select(User).where(User.api_key == api_key, User.is_active == True)
    )
    return result.scalar_one_or_none()


# ─── Auth dependencies ────────────────────────────────────────────────────────

async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Authenticate via Bearer JWT only. Checks the token blocklist."""
    payload = decode_token(credentials.credentials)

    # Blocklist check — reject revoked tokens even if the signature is valid
    if _is_token_revoked(payload.get("jti")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has been revoked",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid token payload")

    result = await db.execute(select(User).where(User.id == int(user_id)))
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is disabled")

    return user


async def get_current_user_flex(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_optional),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Authenticate via Bearer JWT *or* X-API-Key header.

    Priority:
      1. X-API-Key header
      2. Authorization: Bearer <token>

    Use this dependency on routes that external integrations need to access
    with an API key (e.g. programmatic campaign triggers, webhook consumers).
    """
    api_key = request.headers.get("X-API-Key")
    if api_key:
        user = await get_user_by_api_key(api_key, db)
        if not user:
            raise HTTPException(status_code=401, detail="Invalid API key")
        return user

    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Delegate to the standard JWT path (includes blocklist check)
    return await get_current_user(credentials=credentials, db=db)


async def get_current_user_download(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> User:
    """Auth dependency for browser-triggered file downloads.

    Browser <a href> downloads can't set an Authorization header, so this
    dependency also accepts the token via the ``?token=`` query parameter.
    It falls back to the standard Bearer header so the endpoint works from
    API clients too.  Only use this on download/export endpoints.
    """
    token_str = request.query_params.get("token")
    if not token_str:
        # Fall back to Bearer header
        auth = request.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            token_str = auth[7:]
    if not token_str:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )
    from fastapi.security import HTTPAuthorizationCredentials
    fake_creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token_str)
    return await get_current_user(credentials=fake_creds, db=db)


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != UserRole.admin:
        raise HTTPException(status_code=403, detail="Admin access required")
    return current_user