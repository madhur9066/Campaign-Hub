# File: emailer/app/routers/tracking.py
from fastapi import APIRouter, Request
from fastapi.responses import Response, RedirectResponse
from sqlalchemy.orm import Session
from app.services.email_engine import decode_tracking_token, SyncSession
from app.models.models import EmailLog, TrackingEvent, EmailStatus, TrackingEventType, Campaign
from datetime import datetime
import base64
import logging

router = APIRouter(prefix="/api/v1/track", tags=["tracking"])

logger = logging.getLogger(__name__)

# 1x1 transparent GIF
PIXEL_GIF = base64.b64decode(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
)


@router.get("/open/{token}")
async def track_open(token: str, request: Request):
    """Record email open event and return tracking pixel."""
    already_opened = False
    try:
        log_id = decode_tracking_token(token)
        if log_id:
            db: Session = SyncSession()
            try:
                log = db.query(EmailLog).filter(EmailLog.id == log_id).first()
                if log:
                    if log.opened_at is None:
                        log.opened_at = datetime.utcnow()
                        log.status = EmailStatus.opened

                        event = TrackingEvent(
                            log_id=log_id,
                            campaign_id=log.campaign_id,
                            event_type=TrackingEventType.open,
                            ip_address=request.client.host if request.client else None,
                            user_agent=request.headers.get("user-agent"),
                        )
                        db.add(event)

                        # Update campaign open count
                        if log.campaign_id:
                            campaign = db.query(Campaign).filter(Campaign.id == log.campaign_id).first()
                            if campaign:
                                campaign.opened_count = (campaign.opened_count or 0) + 1

                        db.commit()
                    else:
                        # Already recorded — tell the client to cache forever
                        already_opened = True
            finally:
                db.close()
    except Exception as e:
        logger.error(f"Open tracking error: {e}")

    if already_opened:
        # 1-year cache: mail clients / proxies will never fetch this pixel again
        return Response(
            content=PIXEL_GIF,
            media_type="image/gif",
            headers={
                "Cache-Control": "public, max-age=31536000, immutable",
                "Expires": (datetime.utcnow().replace(year=datetime.utcnow().year + 1)).strftime(
                    "%a, %d %b %Y %H:%M:%S GMT"
                ),
            },
        )

    return Response(
        content=PIXEL_GIF,
        media_type="image/gif",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )


@router.get("/click/{token}")
async def track_click(token: str, url: str, request: Request):
    from urllib.parse import unquote
    url = unquote(url)  # decode URL-encoded redirect target
    """Record click event and redirect to original URL."""
    try:
        log_id = decode_tracking_token(token)
        if log_id:
            db: Session = SyncSession()
            try:
                log = db.query(EmailLog).filter(EmailLog.id == log_id).first()
                if log:
                    if log.clicked_at is None:
                        log.clicked_at = datetime.utcnow()
                        log.status = EmailStatus.clicked

                        if log.campaign_id:
                            campaign = db.query(Campaign).filter(Campaign.id == log.campaign_id).first()
                            if campaign:
                                campaign.clicked_count = (campaign.clicked_count or 0) + 1

                    event = TrackingEvent(
                        log_id=log_id,
                        campaign_id=log.campaign_id,
                        event_type=TrackingEventType.click,
                        url=url,
                        ip_address=request.client.host if request.client else None,
                        user_agent=request.headers.get("user-agent"),
                    )
                    db.add(event)
                    db.commit()
            finally:
                db.close()
    except Exception as e:
        logger.error(f"Click tracking error: {e}")

    return RedirectResponse(url=url, status_code=302)


@router.get("/unsubscribe/{token}")
async def unsubscribe(token: str, request: Request):
    """Handle unsubscribe link."""
    try:
        log_id = decode_tracking_token(token)
        if log_id:
            db: Session = SyncSession()
            try:
                from app.models.models import Recipient, RecipientStatus
                log = db.query(EmailLog).filter(EmailLog.id == log_id).first()
                if log and log.recipient_id:
                    recipient = db.query(Recipient).filter(Recipient.id == log.recipient_id).first()
                    if recipient:
                        recipient.status = RecipientStatus.unsubscribed

                    event = TrackingEvent(
                        log_id=log_id,
                        campaign_id=log.campaign_id,
                        event_type=TrackingEventType.unsubscribe,
                        ip_address=request.client.host if request.client else None,
                    )
                    db.add(event)

                    if log.campaign_id:
                        campaign = db.query(Campaign).filter(Campaign.id == log.campaign_id).first()
                        if campaign:
                            campaign.unsubscribed_count = (campaign.unsubscribed_count or 0) + 1

                    db.commit()
            finally:
                db.close()
    except Exception as e:
        logger.error(f"Unsubscribe error: {e}")

    return Response(
        content="<html><body><h2>You have been unsubscribed.</h2></body></html>",
        media_type="text/html",
    )

@router.get("/keep/{token}")
async def keep_subscribed(token: str, request: Request):
    """Handle re-engagement keep-subscribed link."""
    try:
        log_id = decode_tracking_token(token)
        if log_id:
            db: Session = SyncSession()
            try:
                log = db.query(EmailLog).filter(EmailLog.id == log_id).first()
                if log and log.recipient_id:
                    from app.models.models import Recipient, RecipientStatus
                    recipient = db.query(Recipient).filter(Recipient.id == log.recipient_id).first()
                    if recipient and recipient.status != RecipientStatus.active:
                        recipient.status = RecipientStatus.active
                    db.commit()
            finally:
                db.close()
    except Exception as e:
        logger.error(f"Keep subscribed error: {e}")

    return Response(
        content="<html><body style='font-family:sans-serif;text-align:center;padding:60px'><h2>✓ You're still subscribed!</h2><p>Thanks for staying with us.</p></body></html>",
        media_type="text/html",
    )