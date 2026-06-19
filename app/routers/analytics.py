# File: emailer/app/routers/analytics.py
# NOTE: func.hour() used in get_campaign_analytics is MySQL-specific and will
# not work on SQLite (e.g. in tests). Use func.extract('hour', ...) for portability.
import asyncio
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, text, cast, Integer, case
from sqlalchemy.orm import joinedload
from typing import Optional
from datetime import datetime, timedelta, date
from app.database import get_db
from app.models.models import (
    Campaign, EmailLog, TrackingEvent, SmtpServer,
    CampaignStatus, EmailStatus, User
)
from app.utils.auth import get_current_user
from app.queues.redis_conn import get_queue_stats, check_redis_connection

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


@router.get("/dashboard")
async def get_dashboard(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # FIX: run all independent DB queries in parallel with asyncio.gather
    # instead of sequentially — cuts dashboard load time significantly.
    since = datetime.utcnow() - timedelta(days=14)

    (
        total_sent_res,
        total_failed_res,
        total_opened_res,
        total_clicked_res,
        active_campaigns_res,
        sending_campaigns_res,
        total_campaigns_res,
        smtp_res,
        daily_res,
        recent_res,
    ) = await asyncio.gather(
        db.execute(
            select(func.count(EmailLog.id)).where(
                EmailLog.status.in_(["delivered", "opened", "clicked"])
            )
        ),
        db.execute(
            select(func.count(EmailLog.id)).where(EmailLog.status == "failed")
        ),
        db.execute(
            select(func.count(EmailLog.id)).where(EmailLog.status.in_(["opened", "clicked"]))
        ),
        db.execute(
            select(func.count(EmailLog.id)).where(EmailLog.status == "clicked")
        ),
        db.execute(
            select(func.count(Campaign.id)).where(Campaign.status == "sending")
        ),
        db.execute(
            select(Campaign.id, Campaign.name)
            .where(Campaign.status == "sending")
            .order_by(Campaign.id)
            .limit(10)
        ),
        db.execute(select(func.count(Campaign.id))),
        db.execute(
            select(SmtpServer.health_status, func.count(SmtpServer.id))
            .where(SmtpServer.is_active == True)
            .group_by(SmtpServer.health_status)
        ),
        db.execute(
            select(
                func.date(EmailLog.sent_at).label("day"),
                func.count(EmailLog.id).label("count"),
                func.sum(
                    cast(
                        case((EmailLog.status == "failed", 1), else_=0),
                        Integer
                    )
                ).label("failed"),
            )
            .where(EmailLog.sent_at >= since)
            .group_by(func.date(EmailLog.sent_at))
            .order_by(func.date(EmailLog.sent_at))
        ),
        db.execute(
            select(EmailLog)
            .options(joinedload(EmailLog.campaign))
            .order_by(EmailLog.created_at.desc())
            .limit(20)
        ),
    )

    smtp_health = {
        str(row[0].value if row[0] else "unknown"): row[1]
        for row in smtp_res.all()
    }
    daily_stats = [
        {"date": str(row.day), "sent": row.count, "failed": row.failed or 0}
        for row in daily_res.all()
    ]
    recent = [
        {
            "id": log.id,
            "to_email": log.to_email,
            "subject": log.subject,
            "status": log.status.value if log.status else "unknown",
            "campaign_id": log.campaign_id,
            "campaign_name": log.campaign.name if log.campaign else None,
            "sent_at": log.sent_at,
            "created_at": log.created_at,
        }
        for log in recent_res.scalars().all()
    ]

    queue_stats = get_queue_stats()
    redis_ok = check_redis_connection()

    return {
        "total_sent": total_sent_res.scalar() or 0,
        "total_failed": total_failed_res.scalar() or 0,
        "total_opened": total_opened_res.scalar() or 0,
        "total_clicked": total_clicked_res.scalar() or 0,
        "active_campaigns": active_campaigns_res.scalar() or 0,
        "sending_campaigns": [{"id": r.id, "name": r.name} for r in sending_campaigns_res.all()],
        "total_campaigns": total_campaigns_res.scalar() or 0,
        "smtp_health": smtp_health,
        "daily_stats": daily_stats,
        "queue_stats": queue_stats,
        "redis_connected": redis_ok,
        "recent_activity": recent,
    }


# FIX: Added missing /smtp-stats route (was returning 404, called by dashboard JS)
@router.get("/smtp-stats")
async def get_smtp_stats(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(SmtpServer.health_status, func.count(SmtpServer.id))
        .where(SmtpServer.is_active == True)
        .group_by(SmtpServer.health_status)
    )
    health_counts = {str(row[0].value if row[0] else "unknown"): row[1] for row in result.all()}

    total_result = await db.execute(select(func.count(SmtpServer.id)).where(SmtpServer.is_active == True))
    total = total_result.scalar() or 0

    return {
        "total_active": total,
        "healthy": health_counts.get("healthy", 0),
        "degraded": health_counts.get("degraded", 0),
        "down": health_counts.get("down", 0),
        "unknown": health_counts.get("unknown", 0),
    }


# FIX: Added missing /campaigns route with ?days= filter (was returning 404)
@router.get("/campaigns")
async def get_campaigns_analytics(
    days: int = Query(14, ge=1, le=90),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    since = datetime.utcnow() - timedelta(days=days)

    result = await db.execute(
        select(Campaign)
        .where(Campaign.created_at >= since)
        .order_by(Campaign.created_at.desc())
    )
    campaigns = result.scalars().all()

    items = []
    for c in campaigns:
        total = c.total_recipients or 1
        delivered = c.delivered_count or 0
        opened = c.opened_count or 0
        clicked = c.clicked_count or 0
        items.append({
            "id": c.id,
            "name": c.name,
            "status": c.status.value if c.status else "unknown",
            "total_recipients": c.total_recipients or 0,
            "sent_count": c.sent_count or 0,
            "delivered_count": delivered,
            "failed_count": c.failed_count or 0,
            "opened_count": opened,
            "clicked_count": clicked,
            "delivery_rate": round(delivered / total * 100, 2) if total > 0 else 0,
            "open_rate": round(opened / max(delivered, 1) * 100, 2),
            "click_rate": round(clicked / max(delivered, 1) * 100, 2),
            "created_at": c.created_at,
        })

    return {
        "days": days,
        "total": len(items),
        "items": items,
    }


@router.get("/campaigns/{campaign_id}")
async def get_campaign_analytics(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    campaign = await db.execute(select(Campaign).where(Campaign.id == campaign_id))
    campaign = campaign.scalar_one_or_none()
    if not campaign:
        return {"error": "Campaign not found"}

    # Email status breakdown
    status_result = await db.execute(
        select(EmailLog.status, func.count(EmailLog.id))
        .where(EmailLog.campaign_id == campaign_id)
        .group_by(EmailLog.status)
    )
    status_breakdown = {str(row[0].value if row[0] else "unknown"): row[1] for row in status_result.all()}

    # Open rate hourly — func.extract() is portable (works on PostgreSQL, SQLite, MySQL)
    hourly_opens = await db.execute(
        select(
            func.extract('hour', TrackingEvent.created_at).label("hour"),
            func.count(TrackingEvent.id).label("count"),
        )
        .where(
            TrackingEvent.campaign_id == campaign_id,
            TrackingEvent.event_type == "open",
        )
        .group_by(func.extract('hour', TrackingEvent.created_at))
        .order_by(func.extract('hour', TrackingEvent.created_at))
    )

    # Click tracking
    top_links = await db.execute(
        select(TrackingEvent.url, func.count(TrackingEvent.id).label("clicks"))
        .where(
            TrackingEvent.campaign_id == campaign_id,
            TrackingEvent.event_type == "click",
            TrackingEvent.url.isnot(None),
        )
        .group_by(TrackingEvent.url)
        .order_by(func.count(TrackingEvent.id).desc())
        .limit(10)
    )

    total = campaign.total_recipients or 1
    delivered = campaign.delivered_count or 0
    opened = campaign.opened_count or 0
    clicked = campaign.clicked_count or 0

    return {
        "campaign": {
            "id": campaign.id,
            "name": campaign.name,
            "status": campaign.status.value if campaign.status else "unknown",
        },
        "stats": {
            "total_recipients": campaign.total_recipients,
            "sent": campaign.sent_count,
            "delivered": delivered,
            "failed": campaign.failed_count,
            "opened": opened,
            "clicked": clicked,
            "delivery_rate": round(delivered / total * 100, 2) if total > 0 else 0,
            "open_rate": round(opened / max(delivered, 1) * 100, 2),
            "click_rate": round(clicked / max(delivered, 1) * 100, 2),
        },
        "status_breakdown": status_breakdown,
        "hourly_opens": [{"hour": row.hour, "count": row.count} for row in hourly_opens.all()],
        "top_links": [{"url": row.url, "clicks": row.clicks} for row in top_links.all()],
    }


@router.get("/logs")
async def get_email_logs(
    campaign_id: Optional[int] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = select(EmailLog).order_by(EmailLog.created_at.desc())

    if campaign_id:
        query = query.where(EmailLog.campaign_id == campaign_id)
    if status:
        query = query.where(EmailLog.status == status)
    if search:
        query = query.where(EmailLog.to_email.ilike(f"%{search}%"))

    count_result = await db.execute(select(func.count()).select_from(query.subquery()))
    total = count_result.scalar()

    query = query.offset((page - 1) * page_size).limit(page_size)
    result = await db.execute(query)
    logs = result.scalars().all()

    return {
        "total": total,
        "page": page,
        "pages": (total + page_size - 1) // page_size,
        "items": [
            {
                "id": log.id,
                "campaign_id": log.campaign_id,
                "to_email": log.to_email,
                "subject": log.subject,
                "status": log.status.value if log.status else "unknown",
                "smtp_id": log.smtp_id,
                "error_message": log.error_message,
                "retry_count": log.retry_count,
                "sent_at": log.sent_at,
                "opened_at": log.opened_at,
                "clicked_at": log.clicked_at,
                "created_at": log.created_at,
            }
            for log in logs
        ],
    }