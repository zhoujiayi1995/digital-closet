from __future__ import annotations

from uuid import UUID

import structlog

from app.providers.styling.factory import build_styling_provider
from app.providers.weather.factory import build_weather_provider
from app.services.job_service import JobService
from app.services.styling_service import StylingService
from app.services.weather_service import WeatherService

logger = structlog.get_logger(__name__)


async def run_ai_styling(session, settings, job, ctx: dict | None = None) -> None:
    payload = job.payload or {}
    raw_suggestion_id = payload.get("suggestion_id") or (str(job.target_id) if job.target_id else None)
    if not raw_suggestion_id:
        raise ValueError("AI styling job missing suggestion_id")
    suggestion_id = UUID(str(raw_suggestion_id))

    provider = (ctx or {}).get("styling_provider") or build_styling_provider(settings)
    weather_provider = (ctx or {}).get("weather_provider") or build_weather_provider(settings)
    weather = WeatherService(session, settings, weather_provider)
    jobs = JobService(session, settings, (ctx or {}).get("arq"))
    redis = (ctx or {}).get("redis")

    svc = StylingService(
        session=session,
        settings=settings,
        provider=provider,
        weather=weather,
        jobs=jobs,
        user_id=job.user_id,
        redis=redis,
    )
    result = await svc.execute_suggestion(suggestion_id, payload=payload, job=job)
    job.result = result
    logger.info(
        "ai_styling_job_completed",
        job_id=str(job.id),
        suggestion_id=str(suggestion_id),
        generation_mode=result.get("generation_mode"),
        outfits_count=result.get("outfits_count"),
    )
