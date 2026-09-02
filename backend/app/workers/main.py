import os

from arq.connections import RedisSettings

from app.config import get_settings
from app.db import init_engine
from app.workers.handlers.segmentation import process_job


async def startup(ctx: dict) -> None:
    settings = get_settings()
    init_engine(settings)
    from app.db import SessionLocal as factory

    ctx["session_factory"] = factory
    ctx["jobs_done"] = 0


async def shutdown(ctx: dict) -> None:
    return None


async def dispatch_job(ctx: dict, job_id: str) -> None:
    await process_job(ctx, job_id)
    ctx["jobs_done"] = ctx.get("jobs_done", 0) + 1
    settings = get_settings()
    if ctx["jobs_done"] >= settings.WORKER_MAX_JOBS:
        raise SystemExit(0)


class WorkerSettings:
    functions = [dispatch_job]
    on_startup = startup
    on_shutdown = shutdown
    max_jobs = 2
    job_timeout = 180
    keep_result = 0
    redis_settings = RedisSettings.from_dsn(os.environ.get("REDIS_URL", "redis://localhost:6379/0"))
