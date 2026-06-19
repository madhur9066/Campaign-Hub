# Emailer — Bulk Email Marketing Platform

**Stack:** FastAPI · MySQL · Redis · RQ Workers · SQLAlchemy 2.0 (async) · Vanilla JS SPA

A self-hosted bulk email marketing platform. Send campaigns to thousands of recipients, rotate across multiple SMTP servers, track opens and clicks in real time, manage recipient lists, and monitor everything from a built-in dashboard — all from one Docker Compose stack with no external dependencies.

---

## Quick Start

```bash
# 1. Configure environment
cp .env.example .env
# Required: DB_PASSWORD, JWT_SECRET_KEY, SMTP_ENCRYPTION_KEY, TRACKING_BASE_URL

# 2. Start all services
make up

# 3. Run migrations
make migrate

# 4. Create admin user
python scripts/create_admin.py

# 5. Open the app
open http://localhost:8000
```

API docs: `http://localhost:8000/api/docs` · ReDoc: `http://localhost:8000/api/redoc`

---

## Features

### Campaigns
- Create campaigns with a name, subject line, HTML body, and optional plain-text fallback
- Draft → Scheduled → Sending → Paused → Completed lifecycle with full status control
- **Send immediately** or **schedule** for a future datetime — the background scheduler picks it up automatically
- **Pause and resume** mid-send without losing progress
- **Clone** any campaign to create a copy as a new draft
- **Retry failed** emails (up to 3 attempts per recipient, retried on demand)
- Set a **recipient range** (row start/end) to send to a slice of a group — useful for split sends and warm-ups
- **Batch size** and **batch delay** controls to pace delivery and stay within SMTP rate limits
- Per-campaign toggle for open tracking and click tracking
- Live progress counters: total recipients, sent, delivered, opened, clicked, failed, bounced, unsubscribed

### Recipient Management
- Organise contacts into **named groups** with descriptions and live member counts
- **Import contacts** from CSV, XLSX (.xls/.xlsx), or plain text (one email per line, or comma/semicolon separated)
  - Auto-detects email column from common header names (`email`, `e-mail`, `email address`, `mail`)
  - Maps `first_name`, `last_name`, `company`, `phone` from column headers automatically
  - Skips duplicates within the same group; reports inserted vs skipped vs invalid counts
- **Paste emails** directly as free-form text
- Add individual contacts manually with full profile fields
- Per-contact `custom_data` JSON field — any key becomes available as a `{{variable}}` in templates
- Contact statuses: `active`, `unsubscribed`, `bounced`, `invalid`
- Search contacts by email, name, or company across all groups or within a specific group
- Delete individual contacts or entire groups (admin only)
- Group count is kept in sync automatically on every import, add, or delete

### Email Templates
- Save reusable HTML + plain-text template pairs
- Template **variable auto-detection** — `{{variable}}` placeholders are extracted automatically and shown in the template list
- Public/private visibility flag
- Load a template into the Compose editor with a single click — prompts before overwriting existing content
- Templates populate the subject line automatically if the compose subject is empty

### SMTP Server Management
- Add unlimited SMTP servers with full configuration: host, port, username, password, TLS/SSL, from address, display name
- `skip_auth` flag for relay servers that don't require authentication
- **Fernet-encrypted** password storage — passwords are never stored in plaintext
- Per-server **daily and hourly send limits** — counters reset automatically (daily at midnight, hourly on the hour)
- Daily and hourly counters displayed with a progress bar in the UI
- **Priority** ordering — lower number = higher priority; used by the `priority` and `failover` rotation strategies
- **Health check**: test any server on demand (measures latency in ms); health-check all active servers at once (admin)
- Health statuses: `healthy`, `degraded`, `failing`, `unknown`
- Automatic health checks run every 15 minutes via the background scheduler
- Enable/disable individual servers without deleting them
- Last error message stored and shown in the UI when a server fails a health check or send

### SMTP Rotation
Four rotation strategies, set per campaign:

| Strategy | Behaviour |
|---|---|
| `round_robin` | Distributes evenly across selected servers (random selection in current implementation) |
| `random` | Picks a server at random for each batch |
| `priority` | Always uses the highest-priority active server |
| `failover` | Uses the first healthy server in priority order; falls back to next if unhealthy |

Pin specific servers to a campaign using the **SMTP Servers** multi-select in Compose. Leave blank to rotate across all active servers.

### Open & Click Tracking
- **Open tracking**: a 1×1 transparent GIF pixel is injected just before `</body>` at send time
- **Click tracking**: every `https://` link in the HTML body is rewritten to a redirect URL that records the click and then forwards the user to the original destination
- **Unsubscribe**: every email includes an `{{unsubscribe_url}}` merge tag that, when clicked, immediately marks the recipient as `unsubscribed` and prevents future sends
- **Keep subscribed**: a `{{keep_url}}` re-engagement link re-activates an unsubscribed recipient
- All tracking URLs are **Fernet-encrypted tokens** tied to the email log ID, expiring after 90 days
- Tracking endpoints are exempt from rate limiting so pixels fired by email clients are never dropped
- First open and first click timestamps are recorded on the email log row; every subsequent event is recorded as a separate `TrackingEvent` row (with IP address, user agent, and URL for clicks)
- Campaign `opened_count` and `clicked_count` counters are updated in real time as events arrive

### Analytics & Reporting
- **Dashboard**: total emails sent/failed all-time, active campaigns count, Redis/queue status, SMTP health summary, sparkline chart of email volume over the last 14 days, and a live feed of the 20 most recent email log entries
- **Analytics page**: configurable date range (7/14/30/90 days); summary stat cards (delivered, open rate, click rate, failed); daily volume chart (sent vs failed); per-campaign breakdown table with sent, opens, open rate, clicks, click rate, failed; SMTP server health summary
- **Email logs**: filterable by campaign, status, or recipient email; paginated at 50 per page
- **Per-campaign analytics**: delivery rate, open rate, click rate, status breakdown, hourly open distribution, top clicked links

### Scheduling
The background scheduler runs inside the FastAPI process and performs these tasks on a 1-minute tick:

| Task | Frequency |
|---|---|
| Dispatch scheduled campaigns | Every minute |
| Reset SMTP hourly send counters | Every minute (when the hour rolls over) |
| Reset SMTP daily send counters | Every minute (when the date rolls over) |
| SMTP health check for all active servers | Every 15 minutes |

Stale email log rows stuck in `sending` status for more than 10 minutes (caused by worker crashes) are automatically marked as `failed` when campaign stats are recalculated.

### Authentication & Users
- JWT authentication with **access tokens** (60 min default) and **refresh tokens** (7 days default)
- Automatic token refresh: the frontend transparently refreshes the access token on a 401 and retries the original request; forces logout if the refresh token is also expired
- **Enter key** support on the login form
- Auto-login on page load using stored tokens
- User roles: `admin` and `user`
- **API key** per user — generate or revoke from the profile; use as `Authorization: Bearer <key>` for programmatic access
- Change password from the profile page
- **Admin panel**: list all users, assign roles (`admin`/`user`), enable/disable accounts, generate API keys for any user

### Frontend (SPA)
A zero-dependency vanilla JS single-page application served directly from FastAPI. No build step, no framework.

| Page | Features |
|---|---|
| **Dashboard** | Live stats, 14-day sparkline, system status, recent email feed, auto-refreshes every 30 seconds |
| **Campaigns** | Sortable list with status badges, progress bars, open/click counts; per-row actions; status filter dropdown; client-side search |
| **Compose** | Campaign editor with HTML/Plain Text/Preview tabs; merge-tag insertion buttons; SMTP multi-select; batch/delay/range/schedule controls; "Save as Draft" and "Save & Send" buttons |
| **Analytics** | Date range picker; stat cards; SVG volume chart; campaign table; SMTP health table |
| **Recipients** | Group overview cards; contacts table with group/status badges; group filter; CSV/text import modal; client-side search |
| **SMTP Servers** | Server cards with daily/hourly progress bars, health badge, last error; test and health-check-all; add/edit/enable/disable/delete |
| **Templates** | Template list with auto-detected variable badges; create/edit/delete; public/private flag |
| **Admin** | User table; inline role dropdown; enable/disable toggle; API key reset; links to Swagger and ReDoc |

---

## Project Structure

```
emailer/
├── app/
│   ├── main.py              # FastAPI app, lifespan, middleware stack
│   ├── config.py            # Pydantic Settings — all config read from .env
│   ├── database.py          # Async SQLAlchemy engine, session factory
│   ├── middleware/
│   │   └── rate_limit.py    # Redis sliding-window rate limiter
│   ├── models/
│   │   └── models.py        # All ORM models and enums
│   ├── routers/
│   │   ├── auth.py          # Login, register, refresh, me, change-password, API keys, admin user management
│   │   ├── campaigns.py     # Campaign CRUD + send/pause/resume/clone/retry-failed
│   │   ├── recipients.py    # Contact + group CRUD, CSV/XLSX/text/paste import
│   │   ├── smtp.py          # SMTP server CRUD, test, health-check-all
│   │   ├── analytics.py     # Dashboard, campaigns analytics, smtp-stats, email logs
│   │   ├── tracking.py      # Open pixel, click redirect, unsubscribe, keep
│   │   └── templates.py     # Email template CRUD
│   ├── services/
│   │   ├── email_engine.py  # RQ job functions: send_campaign_batch, retry_failed_emails
│   │   ├── smtp_service.py  # aiosmtplib send, SmtpRotator, health check
│   │   └── scheduler.py     # Async background loop: health checks, counter resets, scheduled sends
│   ├── utils/
│   │   ├── auth.py          # JWT encode/decode, bcrypt hashing, FastAPI dependencies
│   │   ├── email_utils.py   # CSV/XLSX/text parsing, email validation, merge-tag rendering
│   │   └── encryption.py    # Fernet encrypt/decrypt for SMTP passwords
│   └── queues/
│       └── redis_conn.py    # Redis connection, RQ queue factory, queue stats
├── frontend/
│   ├── templates/
│   │   └── index.html       # SPA shell
│   └── static/js/
│       ├── core/
│       │   ├── auth.js      # Login/register/logout, auto-login, token refresh
│       │   └── router.js    # navigate(), page dispatch, topbar management
│       ├── utils/
│       │   └── ui.js        # fetch wrappers (GET/POST/PATCH/DELETE), toasts, modals,
│       │                    # confirmDialog, pagination, date/number formatters, status badges
│       └── pages/
│           ├── dashboard/index.js
│           ├── campaigns/index.js
│           ├── compose/index.js
│           ├── analytics/index.js
│           ├── recipients/index.js
│           ├── smtp/index.js
│           ├── templates/index.js
│           └── admin/index.js
├── migrations/              # Alembic async migrations
├── tests/                   # pytest-asyncio suite
├── scripts/
│   ├── schema.sql           # Raw MySQL DDL reference
│   ├── seed.py              # Default data seeder
│   └── create_admin.py      # Interactive admin account creator
├── worker.py                # RQ worker entry point
├── Dockerfile
├── Dockerfile.worker
├── docker-compose.yml
├── alembic.ini
├── pyproject.toml
└── Makefile
```

---

## Data Models

| Model | Purpose |
|---|---|
| `User` | Accounts with role, bcrypt password hash, API key, last login |
| `SmtpServer` | SMTP config with encrypted password, health status, daily/hourly counters |
| `SenderIdentity` | Additional from-addresses per SMTP server |
| `RecipientGroup` | Named list of contacts with a live member count |
| `Recipient` | Contact with email, name, company, phone, custom JSON data, status |
| `EmailTemplate` | Reusable HTML + plain-text template with auto-extracted variable list |
| `Campaign` | Full campaign config + live stat counters (sent, opened, clicked, failed, …) |
| `EmailLog` | One row per email sent — status, timestamps for sent/opened/clicked, error, retry count |
| `TrackingEvent` | One row per open/click/unsubscribe event with IP and user-agent |
| `QueueJob` | RQ job tracking with status and error capture |
| `AuditLog` | User action audit trail |

---

## API Reference

All endpoints require `Authorization: Bearer <token>` unless noted. Admin-only endpoints require the `admin` role.

### Auth — `/api/v1/auth`

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/login` | Public | Email + password → access token + refresh token |
| POST | `/register` | Public | Create new user account |
| POST | `/refresh` | Public | Exchange refresh token for new access token |
| GET | `/me` | User | Current user profile + API key |
| POST | `/change-password` | User | Change own password |
| POST | `/generate-api-key` | User | Generate API key for own account |
| DELETE | `/revoke-api-key` | User | Revoke own API key |
| GET | `/users` | Admin | List all users |
| PATCH | `/users/{id}` | Admin | Update role or active status |
| POST | `/users/{id}/generate-api-key` | Admin | Generate API key for any user |

### Campaigns — `/api/v1/campaigns`

| Method | Path | Description |
|---|---|---|
| GET | `/` | List campaigns — filterable by status, paginated |
| POST | `/` | Create campaign (returns draft) |
| GET | `/{id}` | Get single campaign |
| PATCH | `/{id}` | Update draft or scheduled campaign |
| DELETE | `/{id}` | Delete campaign (blocked if status is `sending`) |
| POST | `/{id}/send` | Immediately enqueue campaign for sending |
| POST | `/{id}/pause` | Pause a sending campaign |
| POST | `/{id}/resume` | Resume a paused campaign |
| POST | `/{id}/retry-failed` | Re-queue failed emails (max 3 retries per recipient) |
| POST | `/{id}/clone` | Duplicate campaign as a new draft |

### Recipients — `/api/v1/recipients`

| Method | Path | Description |
|---|---|---|
| GET | `/groups` | List all groups |
| POST | `/groups` | Create group |
| DELETE | `/groups/{id}` | Delete group (admin) |
| GET | `/` | List contacts — filterable by group, status, search; paginated |
| POST | `/` | Add single contact |
| DELETE | `/{id}` | Delete contact |
| POST | `/import` | Import from CSV/XLSX file or pasted text |
| POST | `/upload` | Upload CSV/XLSX/TXT file |
| POST | `/paste` | Import from pasted plain text |

### SMTP — `/api/v1/smtp`

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/` | User | List all SMTP servers |
| POST | `/` | Admin | Add SMTP server |
| GET | `/{id}` | User | Get single server |
| PATCH | `/{id}` | Admin | Update server config |
| DELETE | `/{id}` | Admin | Delete server |
| POST | `/{id}/test` | User | Test connection + measure latency |
| POST | `/health-check-all` | Admin | Test all active servers |

### Templates — `/api/v1/templates`

| Method | Path | Description |
|---|---|---|
| GET | `/` | List templates |
| POST | `/` | Create template |
| GET | `/{id}` | Get full template with HTML content |
| PATCH | `/{id}` | Update template |
| DELETE | `/{id}` | Delete template |

### Analytics — `/api/v1/analytics`

| Method | Path | Description |
|---|---|---|
| GET | `/dashboard` | Overview stats, daily chart data, recent activity, queue/SMTP health |
| GET | `/campaigns?days=14` | Campaign list with stats for the given date range |
| GET | `/campaigns/{id}` | Full stats for one campaign: delivery rate, open rate, hourly opens, top links |
| GET | `/smtp-stats` | Healthy/degraded/down/unknown counts for active SMTP servers |
| GET | `/logs` | Email log browser — filterable by campaign, status, recipient email; paginated |

### Tracking — `/api/v1/track` (public, rate-limit exempt)

| Method | Path | Description |
|---|---|---|
| GET | `/open/{token}` | Returns 1×1 GIF, records open event |
| GET | `/click/{token}?url=…` | Records click event, redirects to original URL |
| GET | `/unsubscribe/{token}` | Marks recipient as unsubscribed, returns confirmation page |
| GET | `/keep/{token}` | Re-activates unsubscribed recipient, returns confirmation page |

### Health

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Returns DB + Redis connection status and app version |

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DB_HOST` | ✓ | `127.0.0.1` | MySQL host |
| `DB_PORT` | | `3306` | MySQL port |
| `DB_USER` | ✓ | `mailer` | MySQL username |
| `DB_PASSWORD` | ✓ | *(empty)* | MySQL password |
| `DB_NAME` | ✓ | `emailer_db` | MySQL database |
| `REDIS_HOST` | ✓ | `127.0.0.1` | Redis host |
| `REDIS_PORT` | | `6379` | Redis port |
| `REDIS_PASSWORD` | | *(none)* | Redis AUTH password |
| `REDIS_DB` | | `0` | Redis database index |
| `JWT_SECRET_KEY` | ✓ | *(insecure default)* | JWT signing secret — **must change** |
| `APP_SECRET_KEY` | ✓ | *(insecure default)* | Used to derive tracking token encryption key |
| `JWT_ACCESS_TOKEN_EXPIRE_MINUTES` | | `60` | Access token lifetime |
| `JWT_REFRESH_TOKEN_EXPIRE_DAYS` | | `7` | Refresh token lifetime |
| `SMTP_ENCRYPTION_KEY` | ✓ | *(empty)* | Fernet key for SMTP password encryption |
| `TRACKING_BASE_URL` | ✓ | *(empty)* | Public URL for tracking pixel/redirect URLs |
| `PIXEL_TRACKING_ENABLED` | | `true` | Inject open-tracking pixel into outgoing emails |
| `CLICK_TRACKING_ENABLED` | | `true` | Rewrite links in outgoing emails for click tracking |
| `RATE_LIMIT_ENABLED` | | `true` | Enable Redis sliding-window rate limiter |
| `RATE_LIMIT_REQUESTS` | | `100` | Max requests per window per IP per path |
| `RATE_LIMIT_WINDOW` | | `60` | Rate limit window in seconds |
| `LOG_LEVEL` | | `INFO` | `DEBUG` / `INFO` / `WARNING` / `ERROR` |
| `LOG_FILE` | | `logs/emailer.log` | Log file path |
| `DEBUG` | | `false` | Enables auto-reload and single uvicorn worker |
| `ALLOWED_ORIGINS` | | `localhost` variants | CORS allowed origins (JSON list) |

> On startup, the app emits `warnings.warn` if `JWT_SECRET_KEY`, `APP_SECRET_KEY`, or `DB_PASSWORD` are still set to their insecure default values.

---

## Merge Tags

Available in HTML content and subject lines:

| Tag | Source |
|---|---|
| `{{first_name}}` | Recipient first name |
| `{{last_name}}` | Recipient last name |
| `{{name}}` | Full name, or email username if blank |
| `{{email}}` | Recipient email address |
| `{{company}}` | Recipient company |
| `{{unsubscribe_url}}` | Fernet-encrypted one-click unsubscribe link |
| `{{keep_url}}` | Re-engagement keep-subscribed link |
| `{{dashboard_url}}` | Value of `TRACKING_BASE_URL` |
| `{{any_key}}` | Any key from the recipient's `custom_data` JSON |

---

## Security

- SMTP passwords are **Fernet-encrypted at rest** — the raw password is never stored in the database
- JWT tokens signed with HS256; rotating `JWT_SECRET_KEY` immediately invalidates all sessions
- Passwords hashed with **bcrypt** at cost factor 12
- Rate limiting on all API endpoints (exempt: `/api/health`, `/api/v1/track/*`)
- Security headers on every response: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `X-XSS-Protection`, `Referrer-Policy`
- Tracking tokens are Fernet-encrypted and expire after 90 days
- Admin-only endpoints (`POST /smtp`, `DELETE /smtp`, `GET /auth/users`, etc.) enforce `UserRole.admin` via a FastAPI dependency

---

## Known Limitations

- `func.hour()` in `GET /analytics/campaigns/{id}` (hourly open distribution) is **MySQL-specific** — it will fail on SQLite used in local tests without a real MySQL connection
- The background scheduler runs inside the API process; under high load, move scheduled dispatch to a dedicated RQ worker queue
- RQ workers use a synchronous SQLAlchemy session — connection pool size is fixed at 5 with max overflow 10 per worker process