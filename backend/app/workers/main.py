import os
from uuid import UUID

from arq import create_pool, cron
from arq.connections import RedisSettings
from redis.asyncio import Redis

from app.config import get_settings
from app.core.logging import configure_logging
from app.db import init_engine
from app.providers.image_gen.factory import build_image_gen_provider
from app.providers.segmentation.factory import build_segmentation_provider
from app.providers.storage.factory import build_storage_provider
from app.providers.styling.factory import build_styling_provider
from app.providers.weather.factory import build_weather_provider
from app.services.assistant_service import purge_unused_attachments
from app.services.daily_suggestion_service import prewarm_daily_suggestions, prewarm_single_user
from app.services.image_service import ImageService
from app.workers.handlers.segmentation import process_job


async def startup(ctx: dict) -> None:
    configure_logging()
    settings = get_settings()
    init_engine(settings)
    from app.db import SessionLocal as factory

    ctx["session_factory"] = factory
    ctx["jobs_done"] = 0
    ctx["arq"] = await create_pool(RedisSettings.from_dsn(settings.REDIS_URL))
    ctx["redis"] = Redis.from_url(settings.REDIS_URL, decode_responses=True)
    ctx["storage_provider"] = build_storage_provider(settings)
    ctx["segmentation_provider"] = build_segmentation_provider(settings)
    ctx["styling_provider"] = build_styling_provider(settings)
    ctx["image_gen_provider"] = build_image_gen_provider(settings)
    ctx["weather_provider"] = build_weather_provider(settings)
    # Kick off a delayed sweep shortly after startup so restarts don't wait for the next :05 cron.
    if settings.ASSISTANT_DAILY_PREWARM_ENABLED:
        try:
            await ctx["arq"].enqueue_job(
                "run_daily_prewarm_sweep",
                _defer_by=5,
                _job_id="daily_prewarm_startup",
            )
        except Exception:
            pass


async def shutdown(ctx: dict) -> None:
    pool = ctx.get("arq")
    if pool is not None:
        await pool.close()
    redis = ctx.get("redis")
    if redis is not None:
        await redis.aclose()


async def dispatch_job(ctx: dict, job_id: str) -> None:
    await process_job(ctx, job_id)
    ctx["jobs_done"] = ctx.get("jobs_done", 0) + 1
    settings = get_settings()
    if ctx["jobs_done"] >= settings.WORKER_MAX_JOBS:
        raise SystemExit(0)


async def cleanup_attachments(ctx: dict) -> None:
    images = ImageService(get_settings(), ctx["storage_provider"])
    async with ctx["session_factory"]() as session:
        await purge_unused_attachments(session, images)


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
        cron(cleanup_attachments, minute={0, 15, 30, 45}),
        cron(refresh_daily_assistant_suggestions, minute=5),
    )
    functions = [dispatch_job, prewarm_user_daily_suggestions, run_daily_prewarm_sweep]
    on_startup = startup
    on_shutdown = shutdown
    max_jobs = int(os.environ.get("WORKER_CONCURRENCY", "4"))
    job_timeout = 240
    keep_result = 0
    redis_settings = RedisSettings.from_dsn(os.environ.get("REDIS_URL", "redis://localhost:6379/0"))
