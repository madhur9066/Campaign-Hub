# File: emailer/app/services/smtp_service.py
import asyncio
import aiosmtplib
import smtplib
import random
import logging
import ssl

from typing import Optional, List, Tuple

from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

from datetime import datetime, date

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.models import (
    SmtpServer,
    SmtpHealth,
)

from app.utils.encryption import decrypt_password
from app.config import settings

logger = logging.getLogger(__name__)

# ──────────────────────────────────────────────────────────────────────────────
# Round Robin State
# ──────────────────────────────────────────────────────────────────────────────

_rr_index: dict = {}


# ──────────────────────────────────────────────────────────────────────────────
# SSL Context
# ──────────────────────────────────────────────────────────────────────────────

def get_unverified_ssl_context():
    """
    SSL context for self-signed/internal SMTP.
    """

    context = ssl.SSLContext(
        ssl.PROTOCOL_TLS_CLIENT
    )

    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE

    return context


# ──────────────────────────────────────────────────────────────────────────────
# SMTP ROTATOR
# ──────────────────────────────────────────────────────────────────────────────

class SmtpRotator:
    """SMTP rotation strategies."""

    @staticmethod
    async def get_smtp(
        db: AsyncSession,
        strategy: str = "round_robin",
        smtp_ids: Optional[List[int]] = None,
    ) -> Optional[SmtpServer]:

        query = select(SmtpServer).where(
            SmtpServer.is_active == True
        )

        if smtp_ids:
            query = query.where(
                SmtpServer.id.in_(smtp_ids)
            )

        result = await db.execute(
            query.order_by(SmtpServer.priority)
        )

        servers = result.scalars().all()

        # Rate-limit filtering
        available = [
            s for s in servers
            if await SmtpRotator._check_rate_limit(s)
        ]

        if not available:
            logger.warning(
                "All SMTP servers unavailable"
            )
            return None

        # Random
        if strategy == "random":
            return random.choice(available)

        # Priority
        elif strategy == "priority":
            return available[0]

        # Failover
        elif strategy == "failover":

            for s in available:
                if (
                    s.health_status
                    == SmtpHealth.healthy
                ):
                    return s

            return available[0]

        # Round-robin
        else:

            key = (
                str(smtp_ids)
                if smtp_ids
                else "all"
            )

            idx = _rr_index.get(key, 0)

            server = available[
                idx % len(available)
            ]

            _rr_index[key] = (
                idx + 1
            ) % len(available)

            return server

    @staticmethod
    async def _check_rate_limit(
        smtp: SmtpServer,
    ) -> bool:

        today = date.today()
        now = datetime.utcnow()

        # Reset daily
        if smtp.last_reset_daily != today:
            return True

        # Reset hourly — use total_seconds() so multi-day deltas work correctly
        if (
            smtp.last_reset_hourly
            and (
                now - smtp.last_reset_hourly
            ).total_seconds() >= 3600
        ):
            return True

        daily_ok = (
            (smtp.daily_limit or 99999999)
            > (smtp.emails_sent_today or 0)
        )

        hourly_ok = (
            (smtp.hourly_limit or 99999999)
            > (smtp.emails_sent_hour or 0)
        )

        return daily_ok and hourly_ok


# ──────────────────────────────────────────────────────────────────────────────
# TEST SMTP CONNECTION
# ──────────────────────────────────────────────────────────────────────────────

async def test_smtp_connection(
    smtp: SmtpServer,
) -> Tuple[bool, str]:

    client = None

    try:

        ssl_context = (
            get_unverified_ssl_context()
        )

        password = ""

        if smtp.password_enc:
            try:
                password = decrypt_password(
                    smtp.password_enc
                )
            except Exception:
                password = ""

        client = aiosmtplib.SMTP(
            hostname=smtp.host,
            port=smtp.port,
            timeout=20,
            validate_certs=False,
            tls_context=ssl_context,
        )

        # Connect
        await client.connect()

        # STARTTLS
        if smtp.use_tls and not smtp.use_ssl:

            await client.starttls(
                validate_certs=False,
                tls_context=ssl_context,
            )

        # AUTH only if supported
        if smtp.username:

            try:

                await client.login(
                    smtp.username,
                    password,
                )

            except Exception as e:

                if (
                    "AUTH extension is not supported"
                    in str(e)
                ):

                    logger.warning(
                        f"SMTP AUTH unsupported "
                        f"for {smtp.host}, "
                        f"continuing without login"
                    )

                else:
                    raise

        await client.quit()

        return (
            True,
            "Connection successful",
        )

    except Exception as e:

        logger.error(
            f"SMTP test failed "
            f"({smtp.host}): {e}"
        )

        return False, str(e)

    finally:
        try:
            if client:
                await client.quit()
        except Exception:
            pass


# ──────────────────────────────────────────────────────────────────────────────
# SEND EMAIL
# ──────────────────────────────────────────────────────────────────────────────

async def send_email_via_smtp(
    smtp: SmtpServer,
    to_email: str,
    subject: str,
    html_content: str,
    text_content: str = "",
    from_name: str = None,
    reply_to: str = None,
    message_id: str = None,
    custom_headers: dict = None,
) -> Tuple[bool, str, str]:

    client = None

    try:

        ssl_context = (
            get_unverified_ssl_context()
        )

        password = ""

        if smtp.password_enc:
            try:
                password = decrypt_password(
                    smtp.password_enc
                )
            except Exception:
                password = ""

        sender_name = (
            from_name
            or smtp.from_name
            or ""
        )

        from_addr = (
            f"{sender_name} <{smtp.from_email}>"
            if sender_name
            else smtp.from_email
        )

        # ──────────────────────────────────────────
        # MIME Message
        # ──────────────────────────────────────────

        msg = MIMEMultipart("alternative")

        msg["Subject"] = subject
        msg["From"] = from_addr
        msg["To"] = to_email

        if reply_to:
            msg["Reply-To"] = reply_to

        if message_id:
            msg["Message-ID"] = message_id

        if custom_headers:
            for k, v in custom_headers.items():
                msg[k] = v

        # Plain text
        if text_content:
            msg.attach(
                MIMEText(
                    text_content,
                    "plain",
                    "utf-8",
                )
            )

        # HTML
        if html_content:
            msg.attach(
                MIMEText(
                    html_content,
                    "html",
                    "utf-8",
                )
            )

        # ──────────────────────────────────────────
        # SMTP Client
        # ──────────────────────────────────────────

        client = aiosmtplib.SMTP(
            hostname=smtp.host,
            port=smtp.port,
            timeout=30,
            validate_certs=False,
            tls_context=ssl_context,
        )

        # CONNECT
        await client.connect()

        # STARTTLS
        if smtp.use_tls and not smtp.use_ssl:

            await client.starttls(
                validate_certs=False,
                tls_context=ssl_context,
            )

        # LOGIN — skip entirely when skip_auth is set (e.g. internal relay
        # servers that allow unauthenticated sends from trusted IPs).
        skip_auth = getattr(smtp, "skip_auth", False)
        if smtp.username and not skip_auth:

            try:

                await client.login(
                    smtp.username,
                    password,
                )

            except Exception as e:

                if (
                    "AUTH extension is not supported"
                    in str(e)
                ):
                    # AUTH is not supported and skip_auth wasn't set —
                    # fail hard so the log is marked failed, not delivered.
                    logger.error(
                        f"SMTP AUTH required but unsupported "
                        f"for {smtp.host} — aborting send. "
                        f"Enable \'Skip AUTH\' for this server in SMTP settings "
                        f"if it is a trusted relay that does not require login."
                    )
                    return (
                        False,
                        "",
                        f"SMTP AUTH not supported by {smtp.host}; "
                        f"enable \'Skip AUTH\' in SMTP settings for relay servers.",
                    )

                else:
                    raise

        # SEND
        await client.sendmail(
            smtp.from_email,
            [to_email],
            msg.as_string(),
        )

        logger.info(
            f"Email sent successfully "
            f"via {smtp.host} "
            f"to {to_email}"
        )

        await client.quit()

        return (
            True,
            msg.get("Message-ID", ""),
            "",
        )

    except Exception as e:

        logger.error(
            f"SMTP send error "
            f"({smtp.host}): {e}"
        )

        return (
            False,
            "",
            str(e),
        )

    finally:
        try:
            if client:
                await client.quit()
        except Exception:
            pass


# ──────────────────────────────────────────────────────────────────────────────
# UPDATE SMTP STATS
# ──────────────────────────────────────────────────────────────────────────────

async def update_smtp_stats(
    db: AsyncSession,
    smtp_id: int,
    success: bool,
):

    today = date.today()
    now = datetime.utcnow()

    result = await db.execute(
        select(SmtpServer).where(
            SmtpServer.id == smtp_id
        )
    )

    smtp = result.scalar_one_or_none()

    if not smtp:
        return

    # Reset daily
    if smtp.last_reset_daily != today:

        smtp.emails_sent_today = 0
        smtp.last_reset_daily = today

    # Reset hourly — use total_seconds() so multi-day deltas work correctly
    if (
        smtp.last_reset_hourly
        and (
            now - smtp.last_reset_hourly
        ).total_seconds() >= 3600
    ):

        smtp.emails_sent_hour = 0
        smtp.last_reset_hourly = now

    elif not smtp.last_reset_hourly:

        smtp.last_reset_hourly = now

    # Success
    if success:

        smtp.emails_sent_today = (
            smtp.emails_sent_today or 0
        ) + 1

        smtp.emails_sent_hour = (
            smtp.emails_sent_hour or 0
        ) + 1

        smtp.total_sent = (
            smtp.total_sent or 0
        ) + 1

    # Failure
    else:

        smtp.total_failed = (
            smtp.total_failed or 0
        ) + 1

    await db.commit()


# ──────────────────────────────────────────────────────────────────────────────
# SMTP HEALTH CHECK
# ──────────────────────────────────────────────────────────────────────────────

async def check_smtp_health(
    db: AsyncSession,
):

    result = await db.execute(
        select(SmtpServer).where(
            SmtpServer.is_active == True
        )
    )

    servers = result.scalars().all()

    for smtp in servers:

        success, msg = (
            await test_smtp_connection(
                smtp
            )
        )

        smtp.health_status = (
            SmtpHealth.healthy
            if success
            else SmtpHealth.failing
        )

        smtp.last_health_check = (
            datetime.utcnow()
        )

        if not success:
            smtp.last_error = msg

    await db.commit()

    logger.info(
        f"SMTP health check completed "
        f"for {len(servers)} servers"
    )

# ──────────────────────────────────────────────────────────────────────────────
# SYNC SEND EMAIL (for RQ workers — no event loop required)
# ──────────────────────────────────────────────────────────────────────────────

def send_email_via_smtp_sync(
    smtp: SmtpServer,
    to_email: str,
    subject: str,
    html_content: str,
    text_content: str = "",
    from_name: str = None,
    reply_to: str = None,
    message_id: str = None,
    custom_headers: dict = None,
) -> Tuple[bool, str, str]:
    """
    Synchronous SMTP send using stdlib smtplib.
    Safe to call from RQ workers (no asyncio event loop needed).
    """

    try:
        password = ""
        if smtp.password_enc:
            try:
                password = decrypt_password(smtp.password_enc)
            except Exception:
                password = ""

        sender_name = from_name or smtp.from_name or ""
        from_addr = (
            f"{sender_name} <{smtp.from_email}>"
            if sender_name
            else smtp.from_email
        )

        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = from_addr
        msg["To"] = to_email

        if reply_to:
            msg["Reply-To"] = reply_to
        if message_id:
            msg["Message-ID"] = message_id
        if custom_headers:
            for k, v in custom_headers.items():
                msg[k] = v

        if text_content:
            msg.attach(MIMEText(text_content, "plain", "utf-8"))
        if html_content:
            msg.attach(MIMEText(html_content, "html", "utf-8"))

        ssl_context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ssl_context.check_hostname = False
        ssl_context.verify_mode = ssl.CERT_NONE

        if smtp.use_ssl:
            client = smtplib.SMTP_SSL(
                smtp.host,
                smtp.port,
                timeout=30,
                context=ssl_context,
            )
        else:
            client = smtplib.SMTP(
                smtp.host,
                smtp.port,
                timeout=30,
            )

        with client:
            if smtp.use_tls and not smtp.use_ssl:
                client.starttls(context=ssl_context)

            skip_auth = getattr(smtp, "skip_auth", False)
            if smtp.username and not skip_auth:
                try:
                    client.login(smtp.username, password)
                except smtplib.SMTPException as e:
                    if "not supported" in str(e).lower() or "auth" in str(e).lower():
                        logger.error(
                            f"SMTP AUTH required but unsupported for {smtp.host} — "
                            f"enable 'Skip AUTH' in SMTP settings for relay servers."
                        )
                        return (
                            False,
                            "",
                            f"SMTP AUTH not supported by {smtp.host}; "
                            f"enable 'Skip AUTH' in SMTP settings for relay servers.",
                        )
                    raise

            client.sendmail(smtp.from_email, [to_email], msg.as_string())

        logger.info(
            f"Email sent (sync) via {smtp.host} to {to_email}"
        )
        return True, msg.get("Message-ID", ""), ""

    except Exception as e:
        logger.error(f"Sync SMTP send error ({smtp.host}): {e}")
        return False, "", str(e)


# ──────────────────────────────────────────────────────────────────────────────
# SYNC SMTP STATS UPDATE (for RQ workers)
# ──────────────────────────────────────────────────────────────────────────────

def update_smtp_stats_sync(
    db,
    smtp: SmtpServer,
    success: bool,
):
    """
    Update SMTP send counters synchronously (for use in RQ workers).
    Handles daily/hourly resets. Replaces manual counter increments
    in _send_single_email to avoid double-counting.
    """
    today = date.today()
    now = datetime.utcnow()

    # Reset daily counter
    if smtp.last_reset_daily != today:
        smtp.emails_sent_today = 0
        smtp.last_reset_daily = today

    # Reset hourly counter — use total_seconds() not .seconds
    if smtp.last_reset_hourly and (
        now - smtp.last_reset_hourly
    ).total_seconds() >= 3600:
        smtp.emails_sent_hour = 0
        smtp.last_reset_hourly = now
    elif not smtp.last_reset_hourly:
        smtp.last_reset_hourly = now

    if success:
        smtp.emails_sent_today = (smtp.emails_sent_today or 0) + 1
        smtp.emails_sent_hour = (smtp.emails_sent_hour or 0) + 1
        smtp.total_sent = (smtp.total_sent or 0) + 1
    else:
        smtp.total_failed = (smtp.total_failed or 0) + 1