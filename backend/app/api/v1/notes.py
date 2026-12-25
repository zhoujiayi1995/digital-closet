from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, settings_dep
from app.models.user import User
from app.services.wardrobe_note_service import WardrobeNoteService

router = APIRouter(prefix="/notes", tags=["notes"])


def _svc(session: AsyncSession, settings, user: User) -> WardrobeNoteService:
    return WardrobeNoteService(session, settings, user.id)


@router.get("")
async def list_notes(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await _svc(session, settings, user).list_notes()


@router.post("", status_code=201)
async def create_note(
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await _svc(session, settings, user).create(body, source="manual")


@router.patch("/{note_id}")
async def update_note(
    note_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await _svc(session, settings, user).update(note_id, body)


@router.delete("/{note_id}", status_code=204)
async def delete_note(
    note_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    await _svc(session, settings, user).delete(note_id)
    return Response(status_code=204)
