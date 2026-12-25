from fastapi import APIRouter

from app.api.v1 import (
    assistant,
    auth,
    calendar,
    categories,
    images,
    items,
    jobs,
    meta,
    notes,
    outfits,
    stats,
    styling,
    tags,
    users,
    wear_logs,
    weather,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(categories.router)
api_router.include_router(items.router)
api_router.include_router(images.router)
api_router.include_router(tags.router)
api_router.include_router(outfits.router)
api_router.include_router(weather.router)
api_router.include_router(calendar.router)
api_router.include_router(wear_logs.router)
api_router.include_router(stats.router)
api_router.include_router(styling.router)
api_router.include_router(notes.router)
api_router.include_router(assistant.router)
api_router.include_router(jobs.router)
api_router.include_router(meta.router)
