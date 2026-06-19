# File: emailer/app/config.py
from pydantic_settings import BaseSettings
from typing import List, Optional
import secrets


class Settings(BaseSettings):
    # App
    APP_NAME: str = "Emailer"
    APP_SECRET_KEY: str = "change-me-in-dotenv-32chars-minimum!!"
    DEBUG: bool = False
    ALLOWED_ORIGINS: List[str] = ["http://localhost", "http://127.0.0.1", "http://localhost:8000"]

    # JWT
    JWT_SECRET_KEY: str = "change-me-in-dotenv-32chars-minimum!!"
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    JWT_REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # Database
    DB_HOST: str = "127.0.0.1"
    DB_PORT: int = 3306
    DB_USER: str = "mailer"
    DB_PASSWORD: str = "mailer"  # Must be set via environment variable or .env file
    DB_NAME: str = "emailer_db"
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20

    @property
    def DATABASE_URL(self) -> str:
        return f"mysql+aiomysql://{self.DB_USER}:{self.DB_PASSWORD}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}?charset=utf8mb4"

    @property
    def SYNC_DATABASE_URL(self) -> str:
        return f"mysql+pymysql://{self.DB_USER}:{self.DB_PASSWORD}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}?charset=utf8mb4"

    # Redis
    REDIS_HOST: str = "127.0.0.1"
    REDIS_PORT: int = 6379
    REDIS_PASSWORD: Optional[str] = None
    REDIS_DB: int = 0

    @property
    def REDIS_URL(self) -> str:
        if self.REDIS_PASSWORD:
            return f"redis://:{self.REDIS_PASSWORD}@{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"
        return f"redis://{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"

    # SMTP
    SMTP_ENCRYPTION_KEY: str = ""

    # Tracking
    # CRITICAL: Set this to your public server URL (e.g. https://mail.yourdomain.com)
    # "localhost" will NOT work — Gmail/Outlook cannot call back to your local machine.
    # For local testing use ngrok: ngrok http 8000  → use the https://xxxx.ngrok.io URL
    TRACKING_BASE_URL: str = "http://localhost:8000"
    PIXEL_TRACKING_ENABLED: bool = True
    CLICK_TRACKING_ENABLED: bool = True

    # Rate Limiting
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_REQUESTS: int = 100
    RATE_LIMIT_WINDOW: int = 60

    # Worker
    RQ_WORKER_QUEUES: str = "high,default,low"
    RQ_JOB_TIMEOUT: int = 3600
    RQ_RESULT_TTL: int = 86400
    RQ_FAILURE_TTL: int = 604800

    # Logging
    LOG_LEVEL: str = "INFO"
    LOG_FILE: str = "logs/emailer.log"

    class Config:
        env_file = ".env"
        case_sensitive = True


settings = Settings()

# ── Startup security warnings ─────────────────────────────────────────────────
import warnings as _warnings

_INSECURE_DEFAULTS = {
    "JWT_SECRET_KEY": "change-me-in-dotenv-32chars-minimum!!",
    "APP_SECRET_KEY": "change-me-in-dotenv-32chars-minimum!!",
}
for _key, _bad in _INSECURE_DEFAULTS.items():
    if getattr(settings, _key, None) == _bad:
        _warnings.warn(
            f"[emailer] SECURITY: {_key} is still set to the insecure default value. "
            "Set it in your .env file before deploying.",
            stacklevel=2,
        )

if not settings.DB_PASSWORD:
    _warnings.warn(
        "[emailer] DB_PASSWORD is empty. Set DB_PASSWORD in your .env file.",
        stacklevel=2,
    )