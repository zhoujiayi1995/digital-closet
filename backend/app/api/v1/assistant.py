from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, Response, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import (
    current_user,
    image_service_dep,
    job_service_dep,
    redis_dep,
    settings_dep,
    styling_provider_dep,
    weather_service_dep,
)
from app.models.user import User
from app.services.assistant_service import AssistantService, purge_unused_attachments
from app.services.daily_suggestion_service import DailySuggestionService

router = APIRouter(prefix="/assistant", tags=["assistant"])


def _svc(session, settings, provider, images, weather, jobs, user: User, redis=None) -> AssistantService:
    return AssistantService(session, settings, provider, images, weather, jobs, user.id, redis=redis)


def _daily_svc(session, settings, provider, weather, user: User, redis=None) -> DailySuggestionService:
    return DailySuggestionService(session, settings, provider, weather, user.id, redis=redis)


@router.get("/daily-suggestions")
async def get_daily_suggestions(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    weather=Depends(weather_service_dep),
    redis=Depends(redis_dep),
):
    return await _daily_svc(session, settings, provider, weather, user, redis=redis).get_today()


@router.post("/daily-suggestions/refresh")
async def refresh_daily_suggestions(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    weather=Depends(weather_service_dep),
    redis=Depends(redis_dep),
):
    return await _daily_svc(session, settings, provider, weather, user, redis=redis).refresh_today()


@router.get("/sessions")
async def list_sessions(
    limit: int = Query(30, ge=1, le=100),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, provider, images, weather, jobs, user).list_sessions(limit=limit)


@router.post("/sessions", status_code=201)
async def create_session(
    body: dict | None = None,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, provider, images, weather, jobs, user).create_session(body)


@router.get("/sessions/{session_id}")
async def get_session_detail(
    session_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, provider, images, weather, jobs, user).get_session_detail(session_id)


@router.patch("/sessions/{session_id}")
async def rename_session(
    session_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, provider, images, weather, jobs, user).rename_session(session_id, body)


@router.delete("/sessions/{session_id}", status_code=204)
async def delete_session(
    session_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
):
    await _svc(session, settings, provider, images, weather, jobs, user).delete_session(session_id)
    return Response(status_code=204)


@router.post("/attachments", status_code=201)
async def upload_attachment(
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
    redis=Depends(redis_dep),
):
    data = await file.read()
    return await _svc(session, settings, provider, images, weather, jobs, user, redis=redis).upload_attachment(data)


@router.delete("/attachments/{image_id}", status_code=204)
async def discard_attachment(
    image_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    images=Depends(image_service_dep),
):
    await purge_unused_attachments(session, images, user_id=user.id, image_ids=[image_id])
    return Response(status_code=204)


@router.post("/sessions/{session_id}/messages")
async def send_message(
    session_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
    redis=Depends(redis_dep),
):
    svc = _svc(session, settings, provider, images, weather, jobs, user, redis=redis)
    prepared = await svc.prepare_message(session_id, body)
    return StreamingResponse(
        svc.stream_reply(prepared),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/messages/{message_id}/outfits/{outfit_index}/adopt")
async def adopt_outfit(
    message_id: UUID,
    outfit_index: int,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
    redis=Depends(redis_dep),
):
    return await _svc(session, settings, provider, images, weather, jobs, user, redis=redis).adopt_outfit(
        message_id, outfit_index, body
    )


@router.post("/messages/{message_id}/notes/{proposal_index}/accept")
async def accept_note(
    message_id: UUID,
    proposal_index: int,
    body: dict | None = None,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, provider, images, weather, jobs, user).accept_note_proposal(
        message_id, proposal_index, body
    )


@router.post("/messages/{message_id}/notes/{proposal_index}/dismiss")
async def dismiss_note(
    message_id: UUID,
    proposal_index: int,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    provider=Depends(styling_provider_dep),
    images=Depends(image_service_dep),
    weather=Depends(weather_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, provider, images, weather, jobs, user).dismiss_note_proposal(
        message_id, proposal_index
    )
