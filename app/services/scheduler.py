# File: emailer/app/services/scheduler.py
"""
Background scheduler for periodic tasks:
  - SMTP health checks every 15 minutes
  - Hourly/daily SMTP counter resets
  - Scheduled campaign dispatch
  - Stale-log cleanup every 30 minutes (fix 4.3)
"""
import asyncio
import logging
from datetime import datetime, date, timedelta
from sqlalchemy import select
from app.database import AsyncSessionLocal
from app.models.models import SmtpServer, Campaign, CampaignStatus, EmailLog, EmailStatus
from app.services.smtp_service import check_smtp_health
from app.queues.redis_conn import get_default_queue

logger = logging.getLogger(__name__)

# ─── Scheduler Health State ───────────────────────────────────────────────────
# Exposed via GET /api/health/scheduler so monitoring can detect a stale scheduler.
scheduler_health: dict = {
    "last_success_at": None,   # datetime of last fully-completed tick
    "last_error_at": None,     # datetime of most recent per-task error
    "last_error_msg": None,
    "consecutive_failures": 0,
}

# Backoff config for the outer scheduler_loop error handler
_BACKOFF_BASE   = 5    # seconds — first retry wait
_BACKOFF_MAX    = 300  # seconds — ceiling (5 minutes)


async def run_smtp_health_check():
    try:
        async with AsyncSessionLocal() as db:
            await check_smtp_health(db)
        logger.info("SMTP health check completed")
    except Exception as e:
        logger.error("SMTP health check failed: %s", e)
        _record_error(e)


async def reset_smtp_counters():
    """Reset daily/hourly SMTP counters as needed."""
    try:
        async with AsyncSessionLocal() as db:
            today = date.today()
            now = datetime.utcnow()
            result = await db.execute(select(SmtpServer).where(SmtpServer.is_active == True))
            servers = result.scalars().all()
            for smtp in servers:
                changed = False
                if smtp.last_reset_daily != today:
                    smtp.emails_sent_today = 0
                    smtp.last_reset_daily = today
                    changed = True
                # Use total_seconds() — .seconds alone breaks after 24+ hour deltas
                if smtp.last_reset_hourly and (now - smtp.last_reset_hourly).total_seconds() >= 3600:
                    smtp.emails_sent_hour = 0
                    smtp.last_reset_hourly = now
                    changed = True
                if changed:
                    pass  # committed below
            await db.commit()
    except Exception as e:
        logger.error("SMTP counter reset failed: %s", e)
        _record_error(e)


async def dispatch_scheduled_campaigns():
    """Enqueue campaigns whose scheduled_at time has arrived."""
    try:
        async with AsyncSessionLocal() as db:
            now = datetime.utcnow()
            result = await db.execute(
                select(Campaign).where(
                    Campaign.status == CampaignStatus.scheduled,
                    Campaign.scheduled_at <= now,
                )
            )
            campaigns = result.scalars().all()
            # Collect all data we need BEFORE the commit — objects become
            # detached/expired after db.commit() in async SQLAlchemy.
            dispatch_jobs = []  # list of (campaign_id, batch_size, [recipient_ids])
            from app.models.models import Recipient
            for campaign in campaigns:
                logger.info("Dispatching scheduled campaign %d: %s", campaign.id, campaign.name)
                r_result = await db.execute(
                    select(Recipient).where(
                        Recipient.group_id == campaign.group_id,
                        Recipient.status == "active",
                    )
                )
                all_recipients = r_result.scalars().all()
                start = (campaign.range_start or 1) - 1
                end = campaign.range_end or len(all_recipients)
                recipient_ids = [r.id for r in all_recipients[start:end]]

                campaign.status = CampaignStatus.sending
                campaign.started_at = now
                campaign.total_recipients = len(recipient_ids)

                dispatch_jobs.append((campaign.id, campaign.batch_size or 50, recipient_ids))

            await db.commit()

            # Enqueue batches after commit — uses only plain Python values, no ORM objects
            from app.services.email_engine import send_campaign_batch
            q = get_default_queue()
            for campaign_id, batch_size, recipient_ids in dispatch_jobs:
                for i in range(0, len(recipient_ids), batch_size):
                    batch = recipient_ids[i:i + batch_size]
                    q.enqueue(send_campaign_batch, campaign_id, batch, job_timeout=3600)

    except Exception as e:
        logger.error("Scheduled campaign dispatch failed: %s", e)
        _record_error(e)


async def sweep_stale_logs():
    """
    Fix 4.3: Sweep EmailLog rows stuck in 'sending' for >30 minutes across ALL
    campaigns and mark them failed. This catches batches whose worker crashed
    before _update_campaign_stats ever ran, which would otherwise leave those
    logs in 'sending' indefinitely.
    """
    try:
        async with AsyncSessionLocal() as db:
            cutoff = datetime.utcnow() - timedelta(minutes=30)
            result = await db.execute(
                select(EmailLog).where(
                    EmailLog.status == EmailStatus.sending,
                    EmailLog.created_at < cutoff,
                )
            )
            stale_logs = result.scalars().all()
            if stale_logs:
                logger.warning(
                    "Stale-log sweep: marking %d stuck 'sending' logs as failed",
                    len(stale_logs),
                )
                for log in stale_logs:
                    log.status = EmailStatus.failed
                    log.error_message = "Timed out (worker crash — swept by scheduler)"
                await db.commit()
    except Exception as e:
        logger.error("Stale-log sweep failed: %s", e)
        _record_error(e)


# ─── Internal helpers ─────────────────────────────────────────────────────────

def _record_error(exc: Exception):
    scheduler_health["last_error_at"]  = datetime.utcnow()
    scheduler_health["last_error_msg"] = str(exc)
    scheduler_health["consecutive_failures"] += 1


def _record_success():
    scheduler_health["last_success_at"]      = datetime.utcnow()
    scheduler_health["consecutive_failures"] = 0


# ─── Main loop ────────────────────────────────────────────────────────────────

async def scheduler_loop():
    """
    Main scheduler loop. Runs inside the FastAPI lifespan.

    Uses exponential backoff (capped at _BACKOFF_MAX) when unexpected errors
    escape the per-task try/except, so a transient DB outage doesn't spin the
    loop at full speed. Each individual task also has its own try/except so one
    failing task cannot take down the others.
    """
    logger.info("Background scheduler started")
    tick = 0
    backoff = _BACKOFF_BASE

    while True:
        try:
            await asyncio.sleep(60)  # 1-minute base tick
            tick += 1

            # Every minute: reset SMTP counters & dispatch scheduled campaigns
            await reset_smtp_counters()
            await dispatch_scheduled_campaigns()

            # Every 15 minutes: SMTP health check
            if tick % 15 == 0:
                await run_smtp_health_check()

            # Every 30 minutes: sweep stale 'sending' logs (fix 4.3)
            if tick % 30 == 0:
                await sweep_stale_logs()

            _record_success()
            backoff = _BACKOFF_BASE  # reset after a clean tick

        except asyncio.CancelledError:
            logger.info("Scheduler loop cancelled — shutting down")
            break
        except Exception as e:
            _record_error(e)
            logger.error(
                "Scheduler loop unexpected error (consecutive failures: %d, backing off %ds): %s",
                scheduler_health["consecutive_failures"], backoff, e,
            )
            try:
                await asyncio.sleep(backoff)
            except asyncio.CancelledError:
                break
            backoff = min(backoff * 2, _BACKOFF_MAX)