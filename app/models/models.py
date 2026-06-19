# File: emailer/app/models/models.py
from sqlalchemy import (
    Column, Integer, BigInteger, String, Text, Boolean, DateTime,
    Enum as SAEnum, SmallInteger, JSON, Date, ForeignKey,
    Float, Index
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.database import Base
import enum


# ─── Enums ────────────────────────────────────────────────────────────────────

class UserRole(str, enum.Enum):
    admin = "admin"
    user = "user"


class SmtpHealth(str, enum.Enum):
    healthy = "healthy"
    degraded = "degraded"
    failing = "failing"
    unknown = "unknown"


class RecipientStatus(str, enum.Enum):
    active = "active"
    unsubscribed = "unsubscribed"
    bounced = "bounced"
    invalid = "invalid"


class CampaignStatus(str, enum.Enum):
    draft = "draft"
    scheduled = "scheduled"
    sending = "sending"
    paused = "paused"
    completed = "completed"
    cancelled = "cancelled"


class SmtpRotation(str, enum.Enum):
    round_robin = "round_robin"
    random = "random"
    priority = "priority"
    failover = "failover"


class EmailStatus(str, enum.Enum):
    queued = "queued"
    sending = "sending"
    delivered = "delivered"
    failed = "failed"
    bounced = "bounced"
    opened = "opened"
    clicked = "clicked"


class TrackingEventType(str, enum.Enum):
    open = "open"
    click = "click"
    unsubscribe = "unsubscribe"
    bounce = "bounce"


class JobStatus(str, enum.Enum):
    queued = "queued"
    started = "started"
    finished = "finished"
    failed = "failed"
    cancelled = "cancelled"


# ─── Models ───────────────────────────────────────────────────────────────────

class User(Base):
    __tablename__ = "users"

    id            = Column(Integer, primary_key=True, autoincrement=True)
    email         = Column(String(255), nullable=False, unique=True)
    username      = Column(String(100), nullable=False, unique=True)
    password_hash = Column(String(255), nullable=False)
    full_name     = Column(String(255))
    role          = Column(SAEnum(UserRole), nullable=False, default=UserRole.user)
    is_active     = Column(Boolean, nullable=False, default=True)
    api_key       = Column(String(64), unique=True)
    last_login    = Column(DateTime)
    created_at    = Column(DateTime, server_default=func.now())
    updated_at    = Column(DateTime, server_default=func.now(), onupdate=func.now())

    campaigns     = relationship("Campaign", back_populates="creator")
    audit_logs    = relationship("AuditLog", back_populates="user")


class SmtpServer(Base):
    __tablename__ = "smtp_servers"

    id                = Column(Integer, primary_key=True, autoincrement=True)
    name              = Column(String(100), nullable=False)
    host              = Column(String(255), nullable=False)
    port              = Column(SmallInteger, nullable=False, default=587)
    username          = Column(String(255), nullable=True, default='')
    password_enc      = Column(Text, nullable=True, default='')
    use_tls           = Column(Boolean, nullable=False, default=True)
    use_ssl           = Column(Boolean, nullable=False, default=False)
    skip_auth         = Column(Boolean, nullable=False, default=False)
    from_email        = Column(String(255), nullable=False)
    from_name         = Column(String(255))
    daily_limit       = Column(Integer, default=10000)
    hourly_limit      = Column(Integer, default=500)
    emails_sent_today = Column(Integer, default=0)
    emails_sent_hour  = Column(Integer, default=0)
    last_reset_daily  = Column(Date)
    last_reset_hourly = Column(DateTime)
    priority          = Column(SmallInteger, default=5)
    is_active         = Column(Boolean, nullable=False, default=True)
    health_status     = Column(SAEnum(SmtpHealth), default=SmtpHealth.unknown)
    last_health_check = Column(DateTime)
    last_error        = Column(Text)
    total_sent        = Column(Integer, default=0)
    total_failed      = Column(Integer, default=0)
    created_at        = Column(DateTime, server_default=func.now())
    updated_at        = Column(DateTime, server_default=func.now(), onupdate=func.now())

    sender_identities = relationship("SenderIdentity", back_populates="smtp_server", cascade="all, delete-orphan")
    email_logs        = relationship("EmailLog", back_populates="smtp_server")


class SenderIdentity(Base):
    __tablename__ = "sender_identities"

    id         = Column(Integer, primary_key=True, autoincrement=True)
    smtp_id    = Column(Integer, ForeignKey("smtp_servers.id", ondelete="CASCADE"), nullable=False)
    from_email = Column(String(255), nullable=False)
    from_name  = Column(String(255))
    reply_to   = Column(String(255))
    is_default = Column(Boolean, default=False)
    created_at = Column(DateTime, server_default=func.now())

    smtp_server = relationship("SmtpServer", back_populates="sender_identities")


class RecipientGroup(Base):
    __tablename__ = "recipient_groups"

    id          = Column(Integer, primary_key=True, autoincrement=True)
    name        = Column(String(255), nullable=False)
    description = Column(Text)
    created_by  = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    total_count = Column(Integer, default=0)
    created_at  = Column(DateTime, server_default=func.now())
    updated_at  = Column(DateTime, server_default=func.now(), onupdate=func.now())

    recipients  = relationship("Recipient", back_populates="group")
    campaigns   = relationship("Campaign", back_populates="group")


class Recipient(Base):
    __tablename__ = "recipients"

    id          = Column(Integer, primary_key=True, autoincrement=True)
    email       = Column(String(255), nullable=False)
    first_name  = Column(String(100))
    last_name   = Column(String(100))
    phone       = Column(String(50))
    company     = Column(String(255))
    custom_data = Column(JSON)
    group_id    = Column(Integer, ForeignKey("recipient_groups.id", ondelete="SET NULL"))
    status      = Column(SAEnum(RecipientStatus), default=RecipientStatus.active)
    is_valid    = Column(Boolean, default=True)
    created_at  = Column(DateTime, server_default=func.now())
    updated_at  = Column(DateTime, server_default=func.now(), onupdate=func.now())

    group       = relationship("RecipientGroup", back_populates="recipients")
    email_logs  = relationship("EmailLog", back_populates="recipient")

    __table_args__ = (
        Index("idx_recipient_email_group", "email", "group_id", unique=True),
    )


class EmailTemplate(Base):
    __tablename__ = "email_templates"

    id           = Column(Integer, primary_key=True, autoincrement=True)
    name         = Column(String(255), nullable=False)
    subject      = Column(String(500), nullable=False)
    html_content = Column(Text)
    text_content = Column(Text)
    variables    = Column(JSON)
    thumbnail    = Column(String(500))
    created_by   = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    is_public    = Column(Boolean, default=True)
    created_at   = Column(DateTime, server_default=func.now())
    updated_at   = Column(DateTime, server_default=func.now(), onupdate=func.now())

    campaigns    = relationship("Campaign", back_populates="template")


class Campaign(Base):
    __tablename__ = "campaigns"

    id                  = Column(Integer, primary_key=True, autoincrement=True)
    name                = Column(String(255), nullable=False)
    subject             = Column(String(500), nullable=False)
    preheader           = Column(String(200))
    html_content        = Column(Text)
    text_content        = Column(Text)
    template_id         = Column(Integer, ForeignKey("email_templates.id", ondelete="SET NULL"))
    group_id            = Column(Integer, ForeignKey("recipient_groups.id", ondelete="SET NULL"))
    smtp_rotation       = Column(SAEnum(SmtpRotation), default=SmtpRotation.round_robin)
    smtp_ids            = Column(JSON)
    status              = Column(SAEnum(CampaignStatus), default=CampaignStatus.draft)
    scheduled_at        = Column(DateTime)
    started_at          = Column(DateTime)
    completed_at        = Column(DateTime)
    batch_size          = Column(Integer, default=50)
    batch_delay_sec     = Column(Integer, default=5)
    range_start         = Column(Integer, default=1)
    range_end           = Column(Integer)
    total_recipients    = Column(Integer, default=0)
    sent_count          = Column(Integer, default=0)
    delivered_count     = Column(Integer, default=0)
    failed_count        = Column(Integer, default=0)
    opened_count        = Column(Integer, default=0)
    clicked_count       = Column(Integer, default=0)
    unsubscribed_count  = Column(Integer, default=0)
    bounced_count       = Column(Integer, default=0)
    track_opens         = Column(Boolean, default=True)
    track_clicks        = Column(Boolean, default=True)
    created_by          = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    created_at          = Column(DateTime, server_default=func.now())
    updated_at          = Column(DateTime, server_default=func.now(), onupdate=func.now())

    template    = relationship("EmailTemplate", back_populates="campaigns")
    group       = relationship("RecipientGroup", back_populates="campaigns")
    creator     = relationship("User", back_populates="campaigns")
    email_logs  = relationship("EmailLog", back_populates="campaign", cascade="all, delete-orphan")
    queue_jobs  = relationship("QueueJob", back_populates="campaign")

    __table_args__ = (
        Index("idx_campaign_status", "status"),
        Index("idx_campaign_created_at", "created_at"),
    )


class EmailLog(Base):
    __tablename__ = "email_logs"

    id            = Column(BigInteger, primary_key=True, autoincrement=True)
    campaign_id   = Column(Integer, ForeignKey("campaigns.id", ondelete="CASCADE"))
    recipient_id  = Column(Integer, ForeignKey("recipients.id", ondelete="SET NULL"))
    smtp_id       = Column(Integer, ForeignKey("smtp_servers.id", ondelete="SET NULL"))
    to_email      = Column(String(255), nullable=False)
    subject       = Column(String(500))
    status        = Column(SAEnum(EmailStatus), default=EmailStatus.queued)
    message_id    = Column(String(255))
    error_message = Column(Text)
    retry_count   = Column(SmallInteger, default=0)
    sent_at       = Column(DateTime)
    delivered_at  = Column(DateTime)
    opened_at     = Column(DateTime)
    clicked_at    = Column(DateTime)
    created_at    = Column(DateTime, server_default=func.now())
    updated_at    = Column(DateTime, server_default=func.now(), onupdate=func.now())

    campaign      = relationship("Campaign", back_populates="email_logs")
    recipient     = relationship("Recipient", back_populates="email_logs")
    smtp_server   = relationship("SmtpServer", back_populates="email_logs")
    tracking_events = relationship("TrackingEvent", back_populates="email_log", cascade="all, delete-orphan")


class TrackingEvent(Base):
    __tablename__ = "tracking_events"

    id          = Column(BigInteger, primary_key=True, autoincrement=True)
    log_id      = Column(BigInteger, ForeignKey("email_logs.id", ondelete="CASCADE"), nullable=False)
    campaign_id = Column(Integer, ForeignKey("campaigns.id", ondelete="CASCADE"))
    event_type  = Column(SAEnum(TrackingEventType), nullable=False)
    url         = Column(String(2048))
    ip_address  = Column(String(45))
    user_agent  = Column(String(500))
    created_at  = Column(DateTime, server_default=func.now())

    email_log   = relationship("EmailLog", back_populates="tracking_events")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id          = Column(Integer, primary_key=True, autoincrement=True)
    user_id     = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    action      = Column(String(100), nullable=False)
    resource    = Column(String(100))
    resource_id = Column(String(50))
    details     = Column(JSON)
    ip_address  = Column(String(45))
    created_at  = Column(DateTime, server_default=func.now())

    user        = relationship("User", back_populates="audit_logs")


class QueueJob(Base):
    __tablename__ = "queue_jobs"

    id          = Column(Integer, primary_key=True, autoincrement=True)
    job_id      = Column(String(100), nullable=False, unique=True)
    queue_name  = Column(String(50), nullable=False, default="default")
    job_type    = Column(String(100))
    campaign_id = Column(Integer, ForeignKey("campaigns.id", ondelete="SET NULL"))
    status      = Column(SAEnum(JobStatus), default=JobStatus.queued)
    payload     = Column(JSON)
    result      = Column(JSON)
    error       = Column(Text)
    enqueued_at = Column(DateTime)
    started_at  = Column(DateTime)
    ended_at    = Column(DateTime)
    created_at  = Column(DateTime, server_default=func.now())

    campaign    = relationship("Campaign", back_populates="queue_jobs")