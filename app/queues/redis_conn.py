# File: emailer/app/queues/redis_conn.py
import redis
from rq import Queue
from app.config import settings
import logging

logger = logging.getLogger(__name__)

_redis_conn = None


def get_redis_connection() -> redis.Redis:
    global _redis_conn
    if _redis_conn is None:
        _redis_conn = redis.Redis(
            host=settings.REDIS_HOST,
            port=settings.REDIS_PORT,
            password=settings.REDIS_PASSWORD or None,
            db=settings.REDIS_DB,
            decode_responses=False,
            socket_connect_timeout=5,
            socket_timeout=5,
            retry_on_timeout=True,
        )
    return _redis_conn


def get_queue(name: str = "default") -> Queue:
    conn = get_redis_connection()
    return Queue(name, connection=conn, default_timeout=settings.RQ_JOB_TIMEOUT)


def get_high_queue() -> Queue:
    return get_queue("high")


def get_default_queue() -> Queue:
    return get_queue("default")


def get_low_queue() -> Queue:
    return get_queue("low")


def check_redis_connection() -> bool:
    try:
        conn = get_redis_connection()
        conn.ping()
        return True
    except Exception as e:
        logger.error(f"Redis connection failed: {e}")
        return False


def get_queue_stats() -> dict:
    try:
        conn = get_redis_connection()
        stats = {}
        for q_name in ["high", "default", "low"]:
            q = Queue(q_name, connection=conn)
            stats[q_name] = {
                "queued": len(q),
                "started": q.started_job_registry.count,
                "finished": q.finished_job_registry.count,
                "failed": q.failed_job_registry.count,
                "scheduled": q.scheduled_job_registry.count,
            }
        return stats
    except Exception as e:
        logger.error(f"Queue stats error: {e}")
        return {}
