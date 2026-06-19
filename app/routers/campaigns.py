# File: emailer/app/routers/campaigns.py
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime
from app.database import get_db
from app.models.models import (
    Campaign, CampaignStatus, Recipient, EmailLog, EmailStatus,
    RecipientGroup, User, UserRole, SmtpRotation, SmtpServer
)
from app.utils.auth import get_current_user, require_admin
from app.queues.redis_conn import get_default_queue, get_high_queue
from app.services.email_engine import send_campaign_batch, retry_failed_emails
from app.services.smtp_service import send_email_via_smtp

router = APIRouter(prefix="/api/v1/campaigns", tags=["campaigns"])


# ─── Schemas ──────────────────────────────────────────────────────────────────

class CampaignCreate(BaseModel):
    name: str
    subject: str
    preheader: Optional[str] = None
    html_content: Optional[str] = None
    text_content: Optional[str] = None
    template_id: Optional[int] = None
    group_id: Optional[int] = None
    smtp_rotation: str = "round_robin"
    smtp_ids: Optional[List[int]] = None
    batch_size: int = 50
    batch_delay_sec: int = 5
    range_start: int = 1
    range_end: Optional[int] = None
    scheduled_at: Optional[datetime] = None
    track_opens: bool = True
    track_clicks: bool = True


class CampaignUpdate(BaseModel):
    name: Optional[str] = None
    subject: Optional[str] = None
    preheader: Optional[str] = None
    html_content: Optional[str] = None
    text_content: Optional[str] = None
    group_id: Optional[int] = None
    smtp_rotation: Optional[str] = None
    smtp_ids: Optional[List[int]] = None
    batch_size: Optional[int] = None
    batch_delay_sec: Optional[int] = None
    range_start: Optional[int] = None
    range_end: Optional[int] = None
    scheduled_at: Optional[datetime] = None
    track_opens: Optional[bool] = None
    track_clicks: Optional[bool] = None


class TestSendRequest(BaseModel):
    to_email: str
    subject: str
    html_content: Optional[str] = None
    smtp_ids: Optional[List[int]] = None


def campaign_to_dict(c: Campaign) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "subject": c.subject,
        "preheader": c.preheader,
        "html_content": c.html_content,
        "text_content": c.text_content,
        "template_id": c.template_id,
        "group_id": c.group_id,
        "smtp_rotation": c.smtp_rotation.value if c.smtp_rotation else "round_robin",
        "smtp_ids": c.smtp_ids,
        "status": c.status.value if c.status else "draft",
        "scheduled_at": c.scheduled_at,
        "started_at": c.started_at,
        "completed_at": c.completed_at,
        "batch_size": c.batch_size,
        "batch_delay_sec": c.batch_delay_sec,
        "range_start": c.range_start,
        "range_end": c.range_end,
        "total_recipients": c.total_recipients,
        "sent_count": c.sent_count,
        "delivered_count": c.delivered_count,
        "failed_count": c.failed_count,
        "opened_count": c.opened_count,
        "clicked_count": c.clicked_count,
        "track_opens": c.track_opens,
        "track_clicks": c.track_clicks,
        "created_by": c.created_by,
        "created_by_username": c.creator.username if c.creator else None,
        "created_by_full_name": c.creator.full_name if c.creator else None,
        "created_at": c.created_at,
        "updated_at": c.updated_at,
    }



def _to_utc_naive(dt) -> datetime:
    """Convert a timezone-aware datetime to a naive UTC datetime.
    If already naive, return as-is (assumed to be UTC already)."""
    if dt is None:
        return None
    if dt.tzinfo is not None:
        from datetime import timezone
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt

# ─── Routes ───────────────────────────────────────────────────────────────────

@router.get("/")
async def list_campaigns(
    status: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = select(Campaign).options(selectinload(Campaign.creator))
    if status:
        query = query.where(Campaign.status == status)

    count_result = await db.execute(select(func.count()).select_from(query.subquery()))
    total = count_result.scalar()

    query = query.offset((page - 1) * page_size).limit(page_size).order_by(Campaign.created_at.desc())
    result = await db.execute(query)
    campaigns = result.scalars().all()

    return {
        "total": total,
        "page": page,
        "pages": (total + page_size - 1) // page_size,
        "campaigns": [campaign_to_dict(c) for c in campaigns],  # ← fix #4: was "items"
    }


@router.post("/", status_code=201)
async def create_campaign(
    data: CampaignCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    html_content = data.html_content
    text_content = data.text_content

    # If no html_content was provided but a template_id was, resolve content from the template.
    # This is the server-side safety net for cases where the frontend sends template_id
    # but html_content is missing (e.g. the editor wasn't populated before saving).
    if not html_content and data.template_id:
        from app.models.models import EmailTemplate
        tpl_result = await db.execute(select(EmailTemplate).where(EmailTemplate.id == data.template_id))
        tpl = tpl_result.scalar_one_or_none()
        if tpl:
            html_content = tpl.html_content
            if not text_content:
                text_content = tpl.text_content

    # Normalize scheduled_at to naive UTC before storing/comparing
    scheduled_at_utc = _to_utc_naive(data.scheduled_at)

    # Auto-set status to 'scheduled' if a future scheduled_at is provided
    initial_status = CampaignStatus.draft
    if scheduled_at_utc and scheduled_at_utc > datetime.utcnow():
        initial_status = CampaignStatus.scheduled

    campaign = Campaign(
        name=data.name,
        subject=data.subject,
        preheader=data.preheader,
        html_content=html_content,
        text_content=text_content,
        template_id=data.template_id,
        group_id=data.group_id,
        smtp_rotation=data.smtp_rotation,
        smtp_ids=data.smtp_ids,
        batch_size=data.batch_size,
        batch_delay_sec=data.batch_delay_sec,
        range_start=data.range_start,
        range_end=data.range_end,
        scheduled_at=scheduled_at_utc,
        track_opens=data.track_opens,
        track_clicks=data.track_clicks,
        created_by=current_user.id,
        status=initial_status,
    )
    db.add(campaign)
    await db.commit()
    await db.refresh(campaign)
    return campaign_to_dict(campaign)


@router.get("/{campaign_id}")
async def get_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    return campaign_to_dict(campaign)


@router.get("/{campaign_id}/stats")
async def get_campaign_stats(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Live stats for a campaign — counts are read directly from email_logs
    so they reflect real-time worker progress, not the denormalized counters."""
    result = await db.execute(
        select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id)
    )
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    # Live per-status counts straight from email_logs
    counts_result = await db.execute(
        select(EmailLog.status, func.count(EmailLog.id))
        .where(EmailLog.campaign_id == campaign_id)
        .group_by(EmailLog.status)
    )
    status_counts = {str(row[0].value if row[0] else "unknown"): row[1] for row in counts_result.all()}

    total = campaign.total_recipients or 0
    sent      = status_counts.get("delivered", 0) + status_counts.get("opened", 0) + status_counts.get("clicked", 0) + status_counts.get("failed", 0) + status_counts.get("bounced", 0) + status_counts.get("sending", 0)
    failed    = status_counts.get("failed", 0) + status_counts.get("bounced", 0)
    delivered = status_counts.get("delivered", 0) + status_counts.get("opened", 0) + status_counts.get("clicked", 0)
    queued    = status_counts.get("queued", 0)
    opened    = status_counts.get("opened", 0) + status_counts.get("clicked", 0)
    clicked   = status_counts.get("clicked", 0)

    return {
        "campaign_id":     campaign_id,
        "name":            campaign.name,
        "status":          campaign.status.value if campaign.status else "unknown",
        "template_id":     campaign.template_id,
        "total_recipients": total,
        "queued":          queued,
        "sent":            sent,
        "delivered":       delivered,
        "failed":          failed,
        "opened":          opened,
        "clicked":         clicked,
        "scheduled_at":    campaign.scheduled_at,
        "started_at":      campaign.started_at,
        "completed_at":    campaign.completed_at,
        "progress_pct":    round(sent / total * 100, 1) if total > 0 else 0,
    }


@router.patch("/{campaign_id}")
async def update_campaign(
    campaign_id: int,
    data: CampaignUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    if campaign.status not in [CampaignStatus.draft, CampaignStatus.scheduled]:
        raise HTTPException(status_code=400, detail="Cannot edit a campaign that is sending or completed")

    update_data = data.model_dump(exclude_none=True)

    # If html_content is not being updated but a template_id is provided and the
    # campaign currently has no html_content, resolve it from the template.
    template_id = update_data.get("template_id", campaign.template_id)
    if not update_data.get("html_content") and not campaign.html_content and template_id:
        from app.models.models import EmailTemplate
        tpl_result = await db.execute(select(EmailTemplate).where(EmailTemplate.id == template_id))
        tpl = tpl_result.scalar_one_or_none()
        if tpl:
            update_data["html_content"] = tpl.html_content
            if not update_data.get("text_content") and not campaign.text_content:
                update_data["text_content"] = tpl.text_content

    # Normalize scheduled_at to naive UTC if it was updated
    if "scheduled_at" in update_data and update_data["scheduled_at"] is not None:
        update_data["scheduled_at"] = _to_utc_naive(update_data["scheduled_at"])

    for field, value in update_data.items():
        setattr(campaign, field, value)

    # Sync status with scheduled_at:
    # - If scheduled_at is now set to a future time → mark scheduled
    # - If scheduled_at is cleared → revert to draft
    if "scheduled_at" in update_data:
        if campaign.scheduled_at and campaign.scheduled_at > datetime.utcnow():
            campaign.status = CampaignStatus.scheduled
        else:
            campaign.status = CampaignStatus.draft

    await db.commit()
    await db.refresh(campaign)
    return campaign_to_dict(campaign)


@router.delete("/{campaign_id}", status_code=204)
async def delete_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    if campaign.status in [CampaignStatus.sending, CampaignStatus.paused]:
        raise HTTPException(status_code=400, detail="Cannot delete a campaign that is sending or paused. Cancel it first.")
    await db.delete(campaign)
    await db.commit()


@router.post("/{campaign_id}/send")
async def send_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    if campaign.status not in [CampaignStatus.draft, CampaignStatus.paused, CampaignStatus.scheduled]:
        raise HTTPException(status_code=400, detail=f"Cannot send campaign in {campaign.status.value} status")

    if not campaign.group_id:
        raise HTTPException(status_code=400, detail="Campaign has no recipient group")

    # Fetch recipients
    r_query = select(Recipient).where(
        Recipient.group_id == campaign.group_id,
        Recipient.status == "active",
    )
    r_result = await db.execute(r_query)
    all_recipients = r_result.scalars().all()

    # Apply range
    start = (campaign.range_start or 1) - 1
    end = campaign.range_end or len(all_recipients)
    recipients = all_recipients[start:end]

    if not recipients:
        raise HTTPException(status_code=400, detail="No active recipients in range")

    campaign.status = CampaignStatus.sending
    campaign.started_at = datetime.utcnow()
    campaign.total_recipients = len(recipients)
    await db.commit()

    # Enqueue batches
    q = get_default_queue()
    batch_size = campaign.batch_size or 50
    recipient_ids = [r.id for r in recipients]

    jobs_enqueued = 0
    for i in range(0, len(recipient_ids), batch_size):
        batch = recipient_ids[i:i + batch_size]
        q.enqueue(
            send_campaign_batch,
            campaign_id,
            batch,
            job_timeout=3600,
        )
        jobs_enqueued += 1

    return {
        "message": "Campaign queued for sending",
        "recipients": len(recipients),
        "batches": jobs_enqueued,
    }


@router.post("/{campaign_id}/pause")
async def pause_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    if campaign.status != CampaignStatus.sending:
        raise HTTPException(status_code=400, detail="Campaign is not currently sending")
    campaign.status = CampaignStatus.paused
    await db.commit()
    return {"message": "Campaign paused"}


@router.post("/{campaign_id}/resume")
async def resume_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    if campaign.status != CampaignStatus.paused:
        raise HTTPException(status_code=400, detail="Campaign is not paused")
    campaign.status = CampaignStatus.sending
    await db.commit()
    return {"message": "Campaign resumed"}


@router.post("/{campaign_id}/cancel")
async def cancel_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    if campaign.status not in [CampaignStatus.sending, CampaignStatus.paused]:
        raise HTTPException(status_code=400, detail="Only a sending or paused campaign can be cancelled")
    campaign.status = CampaignStatus.cancelled
    await db.commit()
    return {"message": "Campaign cancelled"}

@router.post("/{campaign_id}/retry-failed")
async def retry_failed(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    # Only the campaign owner or an admin can retry failed emails
    is_owner = campaign.created_by == current_user.id
    is_admin = current_user.role == UserRole.admin
    if not (is_owner or is_admin):
        raise HTTPException(status_code=403, detail="Only the campaign owner or an admin can retry failed emails")

    failed_count_result = await db.execute(
        select(func.count(EmailLog.id)).where(
            EmailLog.campaign_id == campaign_id,
            EmailLog.status == "failed",
            EmailLog.retry_count < 3,
        )
    )
    failed_count = failed_count_result.scalar()

    q = get_default_queue()
    q.enqueue(retry_failed_emails, campaign_id, job_timeout=3600)

    return {"message": "Retry job queued", "failed_emails": failed_count}


@router.post("/{campaign_id}/clone")
async def clone_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Campaign).options(selectinload(Campaign.creator)).where(Campaign.id == campaign_id))
    original = result.scalar_one_or_none()
    if not original:
        raise HTTPException(status_code=404, detail="Campaign not found")

    clone = Campaign(
        name=f"[Copy] {original.name}",
        subject=original.subject,
        preheader=original.preheader,
        html_content=original.html_content,
        text_content=original.text_content,
        template_id=original.template_id,
        group_id=original.group_id,
        smtp_rotation=original.smtp_rotation,
        smtp_ids=original.smtp_ids,
        batch_size=original.batch_size,
        batch_delay_sec=original.batch_delay_sec,
        range_start=original.range_start,
        range_end=original.range_end,
        track_opens=original.track_opens,
        track_clicks=original.track_clicks,
        created_by=current_user.id,
        status=CampaignStatus.draft,
    )
    db.add(clone)
    await db.commit()
    await db.refresh(clone)
    return campaign_to_dict(clone)


# ─── Test Send (standalone, no campaign_id) ───────────────────────────────────

@router.post("/test-send")
async def test_send_standalone(
    payload: TestSendRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Send a one-off test email using any active SMTP server."""
    # Resolve SMTP server(s) to use
    if payload.smtp_ids:
        result = await db.execute(
            select(SmtpServer).where(
                SmtpServer.id.in_(payload.smtp_ids),
                SmtpServer.is_active == True,
            )
        )
        servers = result.scalars().all()
    else:
        result = await db.execute(
            select(SmtpServer).where(SmtpServer.is_active == True).order_by(SmtpServer.priority)
        )
        servers = result.scalars().all()

    if not servers:
        raise HTTPException(status_code=400, detail="No active SMTP servers available")

    smtp = servers[0]
    success, _msg, _err = await send_email_via_smtp(
        smtp=smtp,
        to_email=payload.to_email,
        subject=payload.subject,
        html_content=payload.html_content or "",
        text_content="",
    )

    if not success:
        raise HTTPException(status_code=500, detail=_err or "Failed to send test email")

    return {"message": "Test email sent", "to": payload.to_email, "smtp": smtp.name}


# ─── Test Send (campaign-scoped) ──────────────────────────────────────────────

@router.post("/{campaign_id}/test-send")
async def test_send_campaign(
    campaign_id: int,
    payload: TestSendRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Send a test email using the SMTP config associated with a campaign."""
    result = await db.execute(select(Campaign).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    # Prefer SMTP IDs from payload, then from campaign, then any active server
    smtp_ids = payload.smtp_ids or campaign.smtp_ids or []

    if smtp_ids:
        q = await db.execute(
            select(SmtpServer).where(
                SmtpServer.id.in_(smtp_ids),
                SmtpServer.is_active == True,
            )
        )
        servers = q.scalars().all()
    else:
        q = await db.execute(
            select(SmtpServer).where(SmtpServer.is_active == True).order_by(SmtpServer.priority)
        )
        servers = q.scalars().all()

    if not servers:
        raise HTTPException(status_code=400, detail="No active SMTP servers available")

    smtp = servers[0]
    success, _msg, _err = await send_email_via_smtp(
        smtp=smtp,
        to_email=payload.to_email,
        subject=payload.subject,
        html_content=payload.html_content or "",
        text_content="",
    )

    if not success:
        raise HTTPException(status_code=500, detail=_err or "Failed to send test email")

    return {"message": "Test email sent", "to": payload.to_email, "smtp": smtp.name}