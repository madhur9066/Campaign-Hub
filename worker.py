# File: emailer/worker.py
#!/usr/bin/env python3
"""
Emailer RQ Worker
Run: python worker.py
"""
import os
import sys
import logging
from rq import Worker, Queue, Connection
from rq.timeouts import JobTimeoutException
from redis import Redis

# Add backend to path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.config import settings

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


def create_redis_connection() -> Redis:
    return Redis(
        host=settings.REDIS_HOST,
        port=settings.REDIS_PORT,
        password=settings.REDIS_PASSWORD or None,
        db=settings.REDIS_DB,
        decode_responses=False,
    )


def main():
    queues = [q.strip() for q in settings.RQ_WORKER_QUEUES.split(",")]
    logger.info(f"Starting RQ worker for queues: {queues}")

    conn = create_redis_connection()

    try:
        conn.ping()
        logger.info("✓ Redis connection established")
    except Exception as e:
        logger.error(f"✗ Redis connection failed: {e}")
        sys.exit(1)

    with Connection(conn):
        queue_list = [Queue(q, connection=conn) for q in queues]
        worker = Worker(
            queue_list,
            connection=conn,
            default_result_ttl=settings.RQ_RESULT_TTL,
            exc_handler=handle_worker_exception,
        )
        logger.info("Worker started. Waiting for jobs...")
        worker.work(with_scheduler=True)


def handle_worker_exception(job, exc_type, exc_value, traceback):
    logger.error(f"Job {job.id} failed: {exc_type.__name__}: {exc_value}")

    # Update DB job record on failure
    try:
        from app.services.email_engine import SyncSession
        from app.models.models import QueueJob
        db = SyncSession()
        q_job = db.query(QueueJob).filter(QueueJob.job_id == job.id).first()
        if q_job:
            q_job.status = "failed"
            q_job.error = str(exc_value)
            from datetime import datetime
            q_job.ended_at = datetime.utcnow()
            db.commit()
        db.close()
    except Exception:
        pass

    return True  # Let RQ handle retries


if __name__ == "__main__":
    main()
