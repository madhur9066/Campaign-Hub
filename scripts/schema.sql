-- ============================================================
-- Emailer - MySQL Database Schema
-- ============================================================

CREATE DATABASE IF NOT EXISTS emailer_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE emailer_db;

-- ============================================================
-- USERS
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
    id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    email         VARCHAR(255) NOT NULL UNIQUE,
    username      VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name     VARCHAR(255),
    role          ENUM('admin','user') NOT NULL DEFAULT 'user',
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    api_key       VARCHAR(64) UNIQUE,
    last_login    DATETIME,
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_users_email (email),
    INDEX idx_users_role (role),
    INDEX idx_users_api_key (api_key)
) ENGINE=InnoDB;

-- ============================================================
-- SMTP SERVERS
-- ============================================================
CREATE TABLE IF NOT EXISTS smtp_servers (
    id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name             VARCHAR(100) NOT NULL,
    host             VARCHAR(255) NOT NULL,
    port             SMALLINT UNSIGNED NOT NULL DEFAULT 587,
    username         VARCHAR(255) NOT NULL,
    password_enc     TEXT NOT NULL,               -- AES/Fernet encrypted
    use_tls          BOOLEAN NOT NULL DEFAULT TRUE,
    use_ssl          BOOLEAN NOT NULL DEFAULT FALSE,
    from_email       VARCHAR(255) NOT NULL,
    from_name        VARCHAR(255),
    daily_limit      INT UNSIGNED DEFAULT 10000,
    hourly_limit     INT UNSIGNED DEFAULT 500,
    emails_sent_today INT UNSIGNED DEFAULT 0,
    emails_sent_hour  INT UNSIGNED DEFAULT 0,
    last_reset_daily  DATE,
    last_reset_hourly DATETIME,
    priority         TINYINT UNSIGNED DEFAULT 5,   -- 1=highest, 10=lowest
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    health_status    ENUM('healthy','degraded','failing','unknown') DEFAULT 'unknown',
    last_health_check DATETIME,
    last_error       TEXT,
    total_sent       INT UNSIGNED DEFAULT 0,
    total_failed     INT UNSIGNED DEFAULT 0,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_smtp_active (is_active),
    INDEX idx_smtp_priority (priority),
    INDEX idx_smtp_health (health_status)
) ENGINE=InnoDB;

-- ============================================================
-- SENDER IDENTITIES
-- ============================================================
CREATE TABLE IF NOT EXISTS sender_identities (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    smtp_id     INT UNSIGNED NOT NULL,
    from_email  VARCHAR(255) NOT NULL,
    from_name   VARCHAR(255),
    reply_to    VARCHAR(255),
    is_default  BOOLEAN DEFAULT FALSE,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (smtp_id) REFERENCES smtp_servers(id) ON DELETE CASCADE,
    INDEX idx_sender_smtp (smtp_id)
) ENGINE=InnoDB;

-- ============================================================
-- RECIPIENT GROUPS
-- ============================================================
CREATE TABLE IF NOT EXISTS recipient_groups (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(255) NOT NULL,
    description TEXT,
    created_by  INT UNSIGNED,
    total_count INT UNSIGNED DEFAULT 0,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_rgroup_name (name)
) ENGINE=InnoDB;

-- ============================================================
-- RECIPIENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS recipients (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    email       VARCHAR(255) NOT NULL,
    first_name  VARCHAR(100),
    last_name   VARCHAR(100),
    full_name   VARCHAR(255) GENERATED ALWAYS AS (TRIM(CONCAT(COALESCE(first_name,''),' ',COALESCE(last_name,'')))) STORED,
    phone       VARCHAR(50),
    company     VARCHAR(255),
    custom_data JSON,
    group_id    INT UNSIGNED,
    status      ENUM('active','unsubscribed','bounced','invalid') DEFAULT 'active',
    is_valid    BOOLEAN DEFAULT TRUE,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (group_id) REFERENCES recipient_groups(id) ON DELETE SET NULL,
    UNIQUE INDEX idx_recipient_email_group (email, group_id),
    INDEX idx_recipient_email (email),
    INDEX idx_recipient_status (status),
    INDEX idx_recipient_group (group_id),
    FULLTEXT INDEX idx_recipient_search (email, first_name, last_name, company)
) ENGINE=InnoDB;

-- ============================================================
-- EMAIL TEMPLATES
-- ============================================================
CREATE TABLE IF NOT EXISTS email_templates (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name         VARCHAR(255) NOT NULL,
    subject      VARCHAR(500) NOT NULL,
    html_content LONGTEXT,
    text_content LONGTEXT,
    variables    JSON,              -- list of detected {{variables}}
    thumbnail    VARCHAR(500),
    created_by   INT UNSIGNED,
    is_public    BOOLEAN DEFAULT TRUE,
    created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_template_name (name)
) ENGINE=InnoDB;

-- ============================================================
-- CAMPAIGNS
-- ============================================================
CREATE TABLE IF NOT EXISTS campaigns (
    id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name             VARCHAR(255) NOT NULL,
    subject          VARCHAR(500) NOT NULL,
    html_content     LONGTEXT,
    text_content     LONGTEXT,
    template_id      INT UNSIGNED,
    group_id         INT UNSIGNED,
    smtp_rotation    ENUM('round_robin','random','priority','failover') DEFAULT 'round_robin',
    smtp_ids         JSON,           -- array of specific smtp_server ids (null = all)
    status           ENUM('draft','scheduled','sending','paused','completed','cancelled') DEFAULT 'draft',
    scheduled_at     DATETIME,
    started_at       DATETIME,
    completed_at     DATETIME,
    batch_size       INT UNSIGNED DEFAULT 50,
    batch_delay_sec  INT UNSIGNED DEFAULT 5,
    range_start      INT UNSIGNED DEFAULT 1,
    range_end        INT UNSIGNED,
    total_recipients INT UNSIGNED DEFAULT 0,
    sent_count       INT UNSIGNED DEFAULT 0,
    delivered_count  INT UNSIGNED DEFAULT 0,
    failed_count     INT UNSIGNED DEFAULT 0,
    opened_count     INT UNSIGNED DEFAULT 0,
    clicked_count    INT UNSIGNED DEFAULT 0,
    unsubscribed_count INT UNSIGNED DEFAULT 0,
    bounced_count    INT UNSIGNED DEFAULT 0,
    track_opens      BOOLEAN DEFAULT TRUE,
    track_clicks     BOOLEAN DEFAULT TRUE,
    created_by       INT UNSIGNED,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (template_id) REFERENCES email_templates(id) ON DELETE SET NULL,
    FOREIGN KEY (group_id) REFERENCES recipient_groups(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_campaign_status (status),
    INDEX idx_campaign_scheduled (scheduled_at),
    INDEX idx_campaign_created (created_at)
) ENGINE=InnoDB;

-- ============================================================
-- EMAIL LOGS
-- ============================================================
CREATE TABLE IF NOT EXISTS email_logs (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    campaign_id     INT UNSIGNED,
    recipient_id    INT UNSIGNED,
    smtp_id         INT UNSIGNED,
    to_email        VARCHAR(255) NOT NULL,
    subject         VARCHAR(500),
    status          ENUM('queued','sending','delivered','failed','bounced','opened','clicked') DEFAULT 'queued',
    message_id      VARCHAR(255),
    error_message   TEXT,
    retry_count     TINYINT UNSIGNED DEFAULT 0,
    sent_at         DATETIME,
    delivered_at    DATETIME,
    opened_at       DATETIME,
    clicked_at      DATETIME,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
    FOREIGN KEY (recipient_id) REFERENCES recipients(id) ON DELETE SET NULL,
    FOREIGN KEY (smtp_id) REFERENCES smtp_servers(id) ON DELETE SET NULL,
    INDEX idx_log_campaign (campaign_id),
    INDEX idx_log_status (status),
    INDEX idx_log_email (to_email),
    INDEX idx_log_sent_at (sent_at),
    INDEX idx_log_message_id (message_id)
) ENGINE=InnoDB;

-- ============================================================
-- TRACKING EVENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS tracking_events (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    log_id      BIGINT UNSIGNED NOT NULL,
    campaign_id INT UNSIGNED,
    event_type  ENUM('open','click','unsubscribe','bounce') NOT NULL,
    url         VARCHAR(2048),       -- for click events
    ip_address  VARCHAR(45),
    user_agent  VARCHAR(500),
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (log_id) REFERENCES email_logs(id) ON DELETE CASCADE,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
    INDEX idx_track_log (log_id),
    INDEX idx_track_campaign (campaign_id),
    INDEX idx_track_type (event_type),
    INDEX idx_track_created (created_at)
) ENGINE=InnoDB;

-- ============================================================
-- AUDIT LOGS
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     INT UNSIGNED,
    action      VARCHAR(100) NOT NULL,
    resource    VARCHAR(100),
    resource_id VARCHAR(50),
    details     JSON,
    ip_address  VARCHAR(45),
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_audit_user (user_id),
    INDEX idx_audit_action (action),
    INDEX idx_audit_created (created_at)
) ENGINE=InnoDB;

-- ============================================================
-- QUEUE JOBS (optional tracking table)
-- ============================================================
CREATE TABLE IF NOT EXISTS queue_jobs (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    job_id      VARCHAR(100) NOT NULL UNIQUE,
    queue_name  VARCHAR(50) NOT NULL DEFAULT 'default',
    job_type    VARCHAR(100),
    campaign_id INT UNSIGNED,
    status      ENUM('queued','started','finished','failed','cancelled') DEFAULT 'queued',
    payload     JSON,
    result      JSON,
    error       TEXT,
    enqueued_at DATETIME,
    started_at  DATETIME,
    ended_at    DATETIME,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE SET NULL,
    INDEX idx_job_status (status),
    INDEX idx_job_campaign (campaign_id),
    INDEX idx_job_queue (queue_name)
) ENGINE=InnoDB;

-- ============================================================
-- DEFAULT ADMIN USER (password: Admin@123)
-- ============================================================
INSERT IGNORE INTO users (email, username, password_hash, full_name, role, is_active)
VALUES (
    'admin@emailer.local',
    'admin',
    '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewKyNiAYz6hF1jNO',
    'System Administrator',
    'admin',
    TRUE
);
