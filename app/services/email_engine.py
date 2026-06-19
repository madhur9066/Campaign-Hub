# File: emailer/app/services/email_engine.py
import uuid
import random
import logging
import hashlib as _hashlib
import base64 as _base64
import time as _time
from typing import Optional
from datetime import datetime, timedelta

from sqlalchemy.orm import Session, sessionmaker, joinedload
from sqlalchemy import create_engine as sync_create_engine, func
from cryptography.fernet import Fernet as _Fernet, InvalidToken as _InvalidToken

from app.config import settings
from app.models.models import Campaign, Recipient, EmailLog, SmtpServer, EmailStatus, CampaignStatus
from app.services.smtp_service import send_email_via_smtp_sync, update_smtp_stats_sync
from app.utils.email_utils import render_template

logger = logging.getLogger(__name__)


# ─── Sync DB Engine for RQ Workers ────────────────────────────────────────────

sync_engine = sync_create_engine(
    settings.SYNC_DATABASE_URL,
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=10,
)

SyncSession = sessionmaker(bind=sync_engine, autoflush=False, autocommit=False)


# ─── Tracking Token Helpers ───────────────────────────────────────────────────
# Tokens are Fernet-encrypted so recipients cannot decode or tamper with them.
# Format before encryption: "<log_id>:<timestamp_unix>"
# The timestamp lets us reject tokens older than _MAX_TOKEN_AGE_SECONDS.

_MAX_TOKEN_AGE_SECONDS = 90 * 24 * 3600  # 90 days


def _get_tracking_fernet() -> _Fernet:
    """Derive a stable Fernet key from APP_SECRET_KEY."""
    key = _base64.urlsafe_b64encode(_hashlib.sha256(settings.APP_SECRET_KEY.encode()).digest())
    return _Fernet(key)


def _encode_tracking_token(log_id: int) -> str:
    """Return a URL-safe encrypted token for the given log_id."""
    payload = f"{log_id}:{int(_time.time())}".encode()
    # Fernet output is base64url already; strip = padding for cleaner URLs
    return _get_tracking_fernet().encrypt(payload).decode().rstrip("=")


def decode_tracking_token(token: str) -> Optional[int]:
    """Decrypt token and return log_id, or None if invalid/expired."""
    try:
        padding = (4 - len(token) % 4) % 4
        padded = (token + "=" * padding).encode()
        data = _get_tracking_fernet().decrypt(padded, ttl=_MAX_TOKEN_AGE_SECONDS).decode()
        parts = data.split(":")
        if len(parts) >= 1:
            return int(parts[0])
    except (_InvalidToken, Exception):
        return None
    return None


# ─── Tracking Helpers ─────────────────────────────────────────────────────────

def generate_tracking_pixel(log_id: int) -> str:
    """Return an invisible 1x1 tracking pixel img tag, or '' if disabled."""
    if not settings.PIXEL_TRACKING_ENABLED:
        return ""
    token = _encode_tracking_token(log_id)
    return (
        f'<img src="{settings.TRACKING_BASE_URL}/api/v1/track/open/{token}" '
        f'width="1" height="1" style="display:none" alt="" />'
    )


def wrap_tracked_links(html: str, log_id: int) -> str:
    """Rewrite all http(s) hrefs to pass through the click-tracking endpoint."""
    if not settings.CLICK_TRACKING_ENABLED:
        return html

    import re
    from urllib.parse import quote

    token = _encode_tracking_token(log_id)
    base = settings.TRACKING_BASE_URL

    def replace_link(match):
        original_url = match.group(1)
        if "/api/v1/track/" in original_url:
            return match.group(0)  # already wrapped — skip
        tracked_url = f"{base}/api/v1/track/click/{token}?url={quote(original_url, safe='')}"
        return f'href="{tracked_url}"'

    return re.sub(r'href="(https?://[^"]+)"', replace_link, html)


# ─── SMTP Rotation ────────────────────────────────────────────────────────────

def _get_smtp_sync(db: Session, campaign: Campaign) -> Optional[SmtpServer]:
    """Select an SMTP server according to the campaign's rotation strategy.

    Strategies:
      random      — uniform random pick from the eligible pool
      priority    — always the highest-priority (lowest priority number) server
      failover    — first healthy server, falling back to highest-priority
      round_robin — true round-robin via a Redis INCR counter shared across all
                    workers. Falls back to random if Redis is unavailable.
    """
    query = db.query(SmtpServer).filter(SmtpServer.is_active == True)
    if campaign.smtp_ids:
        query = query.filter(SmtpServer.id.in_(campaign.smtp_ids))
    servers = query.order_by(SmtpServer.priority.asc()).all()

    if not servers:
        return None

    strategy = campaign.smtp_rotation.value if campaign.smtp_rotation else "round_robin"

    if strategy == "random":
        return random.choice(servers)

    elif strategy == "priority":
        return servers[0]

    elif strategy == "failover":
        for server in servers:
            if (
                hasattr(server, "health_status")
                and server.health_status
                and server.health_status.value == "healthy"
            ):
                return server
        return servers[0]  # no healthy server — fall back to highest priority

    else:
        # FIX: true round_robin via a shared Redis INCR counter.
        # Each call atomically increments and picks servers[counter % len(servers)],
        # distributing load evenly across all worker processes.
        # Key is scoped per-campaign so different campaigns don't interfere.
        try:
            from app.queues.redis_conn import get_redis_connection
            idx = int(get_redis_connection().incr(f"smtp_rr:{campaign.id}")) % len(servers)
            return servers[idx]
        except Exception as e:
            logger.warning("Round-robin Redis counter unavailable, falling back to random: %s", e)
            return random.choice(servers)


# ─── Send Single Email ────────────────────────────────────────────────────────

def _send_single_email(db: Session, campaign: Campaign, recipient: Recipient, smtp: SmtpServer):
    """Create an EmailLog row, render the template, inject tracking, and send."""
    log = EmailLog(
        campaign_id=campaign.id,
        recipient_id=recipient.id,
        smtp_id=smtp.id,
        to_email=recipient.email,
        subject=campaign.subject,
        status=EmailStatus.sending,
        created_at=datetime.utcnow(),
    )
    db.add(log)
    db.flush()  # populate log.id for tracking token generation

    full_name = " ".join(filter(None, [recipient.first_name, recipient.last_name]))
    unsub_token = _encode_tracking_token(log.id)
    unsubscribe_url = f"{settings.TRACKING_BASE_URL}/api/v1/track/unsubscribe/{unsub_token}"

    variables = {
        "name":            full_name or recipient.email.split("@")[0],
        "email":           recipient.email,
        "first_name":      recipient.first_name or "",
        "last_name":       recipient.last_name or "",
        "company":         recipient.company or "",
        "unsubscribe_url": unsubscribe_url,
        "dashboard_url":   settings.TRACKING_BASE_URL,
        "shop_url":        settings.TRACKING_BASE_URL,
        "keep_url":        unsubscribe_url.replace("/unsubscribe/", "/keep/"),
    }
    if recipient.custom_data:
        variables.update(recipient.custom_data)

    # If campaign has no inline content, fall back to the linked template
    raw_html = campaign.html_content or (campaign.template.html_content if campaign.template else "") or ""
    raw_text = campaign.text_content or (campaign.template.text_content if campaign.template else "") or ""

    html = render_template(raw_html, variables)
    text = render_template(raw_text, variables)

    # Inject open-tracking pixel BEFORE </body> — appending after </html> is
    # silently ignored by most mail clients.
    if campaign.track_opens and html:
        pixel = generate_tracking_pixel(log.id)
        if pixel:
            idx = html.lower().rfind("</body>")
            html = (html[:idx] + pixel + html[idx:]) if idx != -1 else html + pixel

    if campaign.track_clicks and html:
        html = wrap_tracked_links(html, log.id)

    msg_id = f"<{uuid.uuid4()}@emailer.local>"
    log.message_id = msg_id

    try:
        success, _, error = send_email_via_smtp_sync(
            smtp=smtp,
            to_email=recipient.email,
            subject=campaign.subject,
            html_content=html,
            text_content=text,
            message_id=msg_id,
        )
        if success:
            log.status = EmailStatus.delivered
            log.sent_at = datetime.utcnow()
            log.delivered_at = datetime.utcnow()
            logger.info("Delivered -> %s", recipient.email)
        else:
            log.status = EmailStatus.failed
            log.error_message = error
            logger.error("Failed -> %s | %s", recipient.email, error)

        update_smtp_stats_sync(db, smtp, success)

    except Exception as e:
        log.status = EmailStatus.failed
        log.error_message = str(e)
        logger.exception("Send error -> %s: %s", recipient.email, e)

    db.commit()


# ─── Campaign Stats ───────────────────────────────────────────────────────────

def _update_campaign_stats(db: Session, campaign_id: int):
    """Recompute denormalised counters on the Campaign row from EmailLog truth."""
    from sqlalchemy import case as sa_case

    campaign = db.query(Campaign).filter(Campaign.id == campaign_id).first()
    if not campaign:
        return

    # Mark logs stuck in "sending" for >10 min as failed first, so the
    # aggregation below picks up the corrected statuses in one pass.
    stale_cutoff = datetime.utcnow() - timedelta(minutes=10)
    stale = db.query(EmailLog).filter(
        EmailLog.campaign_id == campaign_id,
        EmailLog.status == "sending",
        EmailLog.created_at < stale_cutoff,
    ).all()
    for stale_log in stale:
        stale_log.status = EmailStatus.failed
        stale_log.error_message = "Timed out (worker crash or stale send)"
    if stale:
        db.flush()

    # Single aggregated query replacing 5 individual COUNTs.
    row = db.query(
        func.count().label("total"),
        func.sum(
            sa_case((EmailLog.status.in_(["delivered", "opened", "clicked"]), 1), else_=0)
        ).label("sent"),
        func.sum(
            sa_case((EmailLog.status == "failed", 1), else_=0)
        ).label("failed"),
        func.sum(
            sa_case((EmailLog.opened_at.isnot(None), 1), else_=0)
        ).label("opened"),
        func.sum(
            sa_case((EmailLog.status.in_(["queued", "sending"]), 1), else_=0)
        ).label("remaining"),
    ).filter(EmailLog.campaign_id == campaign_id).one()

    total     = row.total     or 0
    sent      = row.sent      or 0
    failed    = row.failed    or 0
    opened    = row.opened    or 0
    remaining = row.remaining or 0

    campaign.sent_count      = sent
    campaign.delivered_count = sent
    campaign.failed_count    = failed
    campaign.opened_count    = opened

    if remaining == 0 and total > 0:
        campaign.status = CampaignStatus.completed
        campaign.completed_at = datetime.utcnow()

    db.commit()


# ─── RQ Worker Tasks ──────────────────────────────────────────────────────────

def send_campaign_batch(campaign_id: int, recipient_ids: list, smtp_id: Optional[int] = None):
    """Send a batch of emails for a campaign. Called by RQ workers."""
    db = SyncSession()
    try:
        campaign = (
            db.query(Campaign)
            .options(joinedload(Campaign.template))
            .filter(Campaign.id == campaign_id)
            .first()
        )
        if not campaign:
            logger.error("Campaign %d not found", campaign_id)
            return

        if campaign.status and campaign.status.value == "paused":
            logger.info("Campaign %d is paused — skipping batch", campaign_id)
            return

        smtp = None
        if smtp_id:
            smtp = db.query(SmtpServer).filter(
                SmtpServer.id == smtp_id, SmtpServer.is_active == True
            ).first()
        if not smtp:
            smtp = _get_smtp_sync(db, campaign)
        if not smtp:
            logger.error("No SMTP available for campaign %d", campaign_id)
            return

        recipients = db.query(Recipient).filter(
            Recipient.id.in_(recipient_ids),
            Recipient.status == "active",
        ).all()

        for recipient in recipients:
            try:
                _send_single_email(db, campaign, recipient, smtp)
            except Exception as exc:
                # Ensure this recipient's log row is never left in 'sending'.
                # Look up any log row that _send_single_email may have flushed
                # before the exception; if found, mark it failed so it surfaces
                # in stats and is eligible for retry. Then re-raise so the
                # outer handler can record the batch-level failure.
                try:
                    orphan = (
                        db.query(EmailLog)
                        .filter(
                            EmailLog.campaign_id == campaign_id,
                            EmailLog.recipient_id == recipient.id,
                            EmailLog.status == EmailStatus.sending,
                        )
                        .order_by(EmailLog.id.desc())
                        .first()
                    )
                    if orphan:
                        orphan.status = EmailStatus.failed
                        orphan.error_message = f"Unhandled batch error: {exc}"
                        db.commit()
                except Exception:
                    pass  # best-effort — don't mask the original exception
                raise

        _update_campaign_stats(db, campaign_id)

    except Exception as e:
        logger.exception("Batch send error (campaign %d): %s", campaign_id, e)
    finally:
        db.close()


def retry_failed_emails(campaign_id: int):
    """Re-send failed emails for a campaign (up to retry_count < 3). Called by RQ workers."""
    db = SyncSession()
    try:
        campaign = (
            db.query(Campaign)
            .options(joinedload(Campaign.template))
            .filter(Campaign.id == campaign_id)
            .first()
        )
        if not campaign:
            return

        # FIX: eagerly load recipient to avoid N+1 lazy SELECTs / DetachedInstanceError
        failed_logs = (
            db.query(EmailLog)
            .options(joinedload(EmailLog.recipient))
            .filter(
                EmailLog.campaign_id == campaign_id,
                EmailLog.status == "failed",
                EmailLog.retry_count < 3,
            )
            .all()
        )

        smtp = _get_smtp_sync(db, campaign)
        if not smtp:
            logger.error("No SMTP available for retry on campaign %d", campaign_id)
            return

        for log in failed_logs:
            if not log.recipient:
                continue
            log.retry_count += 1
            log.status = EmailStatus.queued
            db.commit()
            _send_single_email(db, campaign, log.recipient, smtp)

    except Exception as e:
        logger.exception("Retry failed for campaign %d: %s", campaign_id, e)
    finally:
        db.close()