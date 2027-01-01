import os
import signal
from dataclasses import dataclass
from uuid import UUID

import structlog
from arq import cron
from arq.connections import RedisSettings
from redis.asyncio import Redis

from app.config import get_settings
from app.core.logging import configure_logging
from app.db import init_engine
from app.providers.email.factory import build_email_provider
from app.providers.image_gen.factory import build_image_gen_provider
from app.providers.segmentation.factory import build_segmentation_provider
from app.providers.storage.factory import build_storage_provider
from app.providers.styling.factory import build_styling_provider
from app.providers.weather.factory import build_weather_provider
from app.services.assistant_service import purge_unused_attachments
from app.services.auth_service import purge_expired_password_reset_tokens
from app.services.daily_suggestion_service import prewarm_daily_suggestions, prewarm_single_user
from app.services.image_service import ImageService
from app.services.job_service import JOB_TIMEOUT
from app.workers.handlers.segmentation import process_job, recover_jobs

logger = structlog.get_logger(__name__)


@dataclass
class WorkerLifetime:
    limit: int
    completed: int = 0

    def record_completion(self) -> None:
        self.completed += 1
        if self.limit > 0 and self.completed == self.limit:
            logger.info("worker_draining", completed=self.completed)
            # ARQ stops accepting jobs on SIGTERM and waits for in-flight tasks.
            signal.raise_signal(signal.SIGTERM)


async def startup(ctx: dict) -> None:
    configure_logging()
    settings = get_settings()
    init_engine(settings)
    from app.db import SessionLocal as factory

    ctx["session_factory"] = factory
    # ARQ shallow-copies ctx for each invocation and owns the queue connection.
    ctx["lifetime"] = WorkerLifetime(settings.WORKER_MAX_JOBS)
    ctx["arq"] = ctx["redis"]
    ctx["redis"] = Redis.from_url(settings.REDIS_URL, decode_responses=True)
    ctx["storage_provider"] = build_storage_provider(settings)
    ctx["local_segmentation_provider"] = build_segmentation_provider(settings)
    if settings.effective_segmentation_provider != "rembg_local":
        ctx["segmentation_provider"] = build_segmentation_provider(settings, allow_cloud=True)
    ctx["styling_provider"] = build_styling_provider(settings)
    ctx["image_gen_provider"] = build_image_gen_provider(settings)
    ctx["weather_provider"] = build_weather_provider(settings)
    ctx["email_provider"] = build_email_provider(settings)
    # Kick off a delayed sweep shortly after startup so restarts don't wait for the next :05 cron.
    if settings.ASSISTANT_DAILY_PREWARM_ENABLED:
        try:
            await ctx["arq"].enqueue_job(
                "run_daily_prewarm_sweep",
                _defer_by=5,
                _job_id="daily_prewarm_startup",
            )
        except Exception:
            logger.exception("prewarm_enqueue_failed")


async def shutdown(ctx: dict) -> None:
    redis = ctx.get("redis")
    if redis is not None:
        await redis.aclose()


async def dispatch_job(ctx: dict, job_id: str) -> None:
    if await process_job(ctx, job_id):
        ctx["lifetime"].record_completion()


async def cleanup_attachments(ctx: dict) -> None:
    images = ImageService(get_settings(), ctx["storage_provider"])
    async with ctx["session_factory"]() as session:
        await purge_unused_attachments(session, images)


async def cleanup_password_reset_tokens(ctx: dict) -> None:
    async with ctx["session_factory"]() as session:
        removed = await purge_expired_password_reset_tokens(session)
        if removed:
            logger.info("password_reset_tokens_purged", count=removed)


async def send_password_reset_email(
    ctx: dict,
    to_email: str,
    reset_url: str,
    expires_minutes: int,
) -> None:
    provider = ctx["email_provider"]
    try:
        await provider.send_password_reset(
            to_email=to_email,
            reset_url=reset_url,
            expires_minutes=expires_minutes,
        )
    except Exception:
        logger.error(
            "password_reset_email_failed",
            to_email=to_email,
            provider=type(provider).__name__,
        )
        raise


async def refresh_daily_assistant_suggestions(ctx: dict) -> None:
    await prewarm_daily_suggestions(
        ctx["session_factory"],
        get_settings(),
        ctx["styling_provider"],
        ctx["weather_provider"],
        redis=ctx.get("redis"),
    )


async def run_daily_prewarm_sweep(ctx: dict) -> dict:
    return await prewarm_daily_suggestions(
        ctx["session_factory"],
        get_settings(),
        ctx["styling_provider"],
        ctx["weather_provider"],
        redis=ctx.get("redis"),
    )


async def prewarm_user_daily_suggestions(ctx: dict, user_id: str) -> str:
    return await prewarm_single_user(
        ctx["session_factory"],
        get_settings(),
        ctx["styling_provider"],
        ctx["weather_provider"],
        UUID(user_id),
        redis=ctx.get("redis"),
    )


class WorkerSettings:
    cron_jobs = (
        cron(recover_jobs, second={0, 30}, run_at_startup=True),
        cron(cleanup_attachments, minute={0, 15, 30, 45}),
        cron(refresh_daily_assistant_suggestions, minute=5),
        cron(cleanup_password_reset_tokens, hour=4, minute=20),
    )
    functions = (
        dispatch_job,
        prewarm_user_daily_suggestions,
        run_daily_prewarm_sweep,
        send_password_reset_email,
    )
    on_startup = startup
    on_shutdown = shutdown
    max_jobs = int(os.environ.get("WORKER_CONCURRENCY", "4"))
    job_timeout = JOB_TIMEOUT
    job_completion_wait = JOB_TIMEOUT + 10
    keep_result = 0
    redis_settings = RedisSettings.from_dsn(os.environ.get("QUEUE_REDIS_URL") or os.environ.get("REDIS_URL", "redis://localhost:6379/0"))
