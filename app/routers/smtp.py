# File: emailer/app/routers/smtp.py
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime
import time
from app.database import get_db
from app.models.models import SmtpServer, SmtpHealth, User
from app.utils.auth import get_current_user, require_admin
from app.utils.encryption import encrypt_password, decrypt_password
from app.services.smtp_service import test_smtp_connection

router = APIRouter(prefix="/api/v1/smtp", tags=["smtp"])


# ─── Schemas ──────────────────────────────────────────────────────────────────

class SmtpCreate(BaseModel):
    name: str
    host: str
    port: int = 587
    username: Optional[str] = None
    password: Optional[str] = None
    use_tls: bool = True
    use_ssl: bool = False
    from_email: str
    from_name: Optional[str] = None
    daily_limit: Optional[int] = 10000
    hourly_limit: Optional[int] = 500
    priority: int = 5
    skip_auth: bool = False


class SmtpUpdate(BaseModel):
    name: Optional[str] = None
    host: Optional[str] = None
    port: Optional[int] = None
    username: Optional[str] = None
    password: Optional[str] = None
    use_tls: Optional[bool] = None
    use_ssl: Optional[bool] = None
    from_email: Optional[str] = None
    from_name: Optional[str] = None
    daily_limit: Optional[int] = None
    hourly_limit: Optional[int] = None
    priority: Optional[int] = None
    is_active: Optional[bool] = None
    skip_auth: Optional[bool] = None


def smtp_to_dict(s: SmtpServer, hide_password: bool = True) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "host": s.host,
        "port": s.port,
        "username": s.username,
        "use_tls": s.use_tls,
        "use_ssl": s.use_ssl,
        "from_email": s.from_email,
        "from_name": s.from_name,
        "daily_limit": s.daily_limit,
        "hourly_limit": s.hourly_limit,
        "emails_sent_today": s.emails_sent_today,
        "emails_sent_hour": s.emails_sent_hour,
        "priority": s.priority,
        "is_active": s.is_active,
        "skip_auth": s.skip_auth,
        "health_status": s.health_status.value if s.health_status else "unknown",
        "last_health_check": s.last_health_check,
        "last_error": s.last_error,
        "total_sent": s.total_sent,
        "total_failed": s.total_failed,
        "created_at": s.created_at,
        "updated_at": s.updated_at,
    }


# ─── Routes ───────────────────────────────────────────────────────────────────

@router.get("/")
async def list_smtp(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(SmtpServer).order_by(SmtpServer.priority))
    servers = result.scalars().all()
    return {"servers": [smtp_to_dict(s) for s in servers]}  # ← fix #6: wrap in object


@router.post("/", status_code=201)
async def create_smtp(
    data: SmtpCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    smtp = SmtpServer(
        name=data.name,
        host=data.host,
        port=data.port,
        username=data.username,
        password_enc=encrypt_password(data.password) if data.password else None,
        use_tls=data.use_tls,
        use_ssl=data.use_ssl,
        from_email=data.from_email,
        from_name=data.from_name,
        daily_limit=data.daily_limit,
        hourly_limit=data.hourly_limit,
        priority=data.priority,
        skip_auth=data.skip_auth,
    )
    db.add(smtp)
    await db.commit()
    await db.refresh(smtp)
    return smtp_to_dict(smtp)


@router.get("/{smtp_id}")
async def get_smtp(
    smtp_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(SmtpServer).where(SmtpServer.id == smtp_id))
    smtp = result.scalar_one_or_none()
    if not smtp:
        raise HTTPException(status_code=404, detail="SMTP server not found")
    return smtp_to_dict(smtp)


@router.patch("/{smtp_id}")
async def update_smtp(
    smtp_id: int,
    data: SmtpUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    result = await db.execute(select(SmtpServer).where(SmtpServer.id == smtp_id))
    smtp = result.scalar_one_or_none()
    if not smtp:
        raise HTTPException(status_code=404, detail="SMTP server not found")

    for field, value in data.model_dump(exclude_none=True).items():
        if field == "password":
            smtp.password_enc = encrypt_password(value)
        else:
            setattr(smtp, field, value)

    await db.commit()
    await db.refresh(smtp)
    return smtp_to_dict(smtp)


@router.delete("/{smtp_id}", status_code=204)
async def delete_smtp(
    smtp_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    result = await db.execute(select(SmtpServer).where(SmtpServer.id == smtp_id))
    smtp = result.scalar_one_or_none()
    if not smtp:
        raise HTTPException(status_code=404, detail="SMTP server not found")
    await db.delete(smtp)
    await db.commit()


@router.post("/{smtp_id}/test")
async def test_smtp(
    smtp_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Run the connection test BEFORE acquiring the lock so we don't hold
    # the row lock during the (potentially slow) SMTP handshake.
    # We do a plain read first just to validate the record exists and to
    # grab the credentials needed for the test.
    result = await db.execute(select(SmtpServer).where(SmtpServer.id == smtp_id))
    smtp = result.scalar_one_or_none()
    if not smtp:
        raise HTTPException(status_code=404, detail="SMTP server not found")

    start = time.monotonic()
    success, message = await test_smtp_connection(smtp)
    latency_ms = round((time.monotonic() - start) * 1000)

    # Re-fetch the row with FOR UPDATE so we own the lock before writing.
    # This prevents MySQL error 1020 when multiple workers test the same
    # server concurrently (optimistic-lock conflict on updated_at).
    # Note: db.expire() is synchronous in SQLAlchemy async — do NOT await it.
    db.expire(smtp)
    result2 = await db.execute(
        select(SmtpServer).where(SmtpServer.id == smtp_id).with_for_update()
    )
    smtp = result2.scalar_one_or_none()
    if smtp:
        smtp.health_status = SmtpHealth.healthy if success else SmtpHealth.failing
        smtp.last_health_check = datetime.utcnow()
        if not success:
            smtp.last_error = message
        await db.commit()

    return {"success": success, "message": message, "latency_ms": latency_ms}


@router.post("/health-check-all")
async def health_check_all(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    result = await db.execute(select(SmtpServer).where(SmtpServer.is_active == True))
    servers = result.scalars().all()
    results = []
    for smtp in servers:
        smtp_id_loop = smtp.id
        success, message = await test_smtp_connection(smtp)
        # Re-fetch each row with FOR UPDATE before writing to avoid
        # MySQL error 1020 when another worker touched the same row.
        # Note: db.expire() is synchronous — do NOT await it.
        db.expire(smtp)
        locked = await db.execute(
            select(SmtpServer).where(SmtpServer.id == smtp_id_loop).with_for_update()
        )
        smtp = locked.scalar_one_or_none()
        if smtp:
            smtp.health_status = SmtpHealth.healthy if success else SmtpHealth.failing
            smtp.last_health_check = datetime.utcnow()
            if not success:
                smtp.last_error = message
        results.append({"id": smtp_id_loop, "name": smtp.name if smtp else "?", "success": success, "message": message})
    await db.commit()
    return results