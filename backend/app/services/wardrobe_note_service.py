from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError, NotFound, ValidationFailed
from app.core.ids import uuid7
from app.models.assistant import WardrobeNote
from app.models.user import User
from app.services.serializers import iso

NOTE_CONTENT_MAX_LEN = 200


def serialize_note(note: WardrobeNote) -> dict:
    return {
        "id": str(note.id),
        "content": note.content,
        "source": note.source,
        "created_at": iso(note.created_at),
        "updated_at": iso(note.updated_at),
    }


class WardrobeNoteService:
    def __init__(self, session: AsyncSession, settings: Settings, user_id: UUID) -> None:
        self.session = session
        self.settings = settings
        self.user_id = user_id

    async def list_notes(self) -> dict:
        rows = list(
            (
                await self.session.execute(
                    select(WardrobeNote)
                    .where(
                        WardrobeNote.user_id == self.user_id,
                        WardrobeNote.deleted_at.is_(None),
                    )
                    .order_by(WardrobeNote.created_at.desc())
                )
            )
            .scalars()
            .all()
        )
        return {
            "items": [serialize_note(r) for r in rows],
            "total": len(rows),
            "max_total": self.settings.WARDROBE_NOTES_MAX_COUNT,
        }

    async def notes_for_prompt(self, limit: int | None = None) -> list[dict]:
        cap = limit if limit is not None else self.settings.WARDROBE_NOTES_MAX_COUNT
        rows = (
            await self.session.execute(
                select(WardrobeNote)
                .where(
                    WardrobeNote.user_id == self.user_id,
                    WardrobeNote.deleted_at.is_(None),
                )
                .order_by(WardrobeNote.created_at.desc())
                .limit(cap)
            )
        ).scalars().all()
        return [{"id": str(r.id), "content": r.content} for r in rows]

    @staticmethod
    def fingerprint(notes: list[dict]) -> str:
        if not notes:
            return ""
        raw = json.dumps([n.get("content") for n in notes], ensure_ascii=False)
        return hashlib.sha256(raw.encode()).hexdigest()[:12]

    async def create(self, body: dict, *, source: str = "manual") -> dict:
        note = await self.stage_create(body, source=source)
        await self.session.commit()
        return serialize_note(note)

    async def stage_create(self, body: dict, *, source: str) -> WardrobeNote:
        """Flush within the caller's transaction, including any proposal updates."""
        content = str(body.get("content") or "").strip()
        if not content or len(content) > NOTE_CONTENT_MAX_LEN:
            raise ValidationFailed(
                f"笔记内容需为 1~{NOTE_CONTENT_MAX_LEN} 字",
                [{"field": "content", "message": f"内容需为 1~{NOTE_CONTENT_MAX_LEN} 字"}],
            )
        if source not in ("manual", "assistant"):
            source = "manual"

        total = await self._count()
        if total >= self.settings.WARDROBE_NOTES_MAX_COUNT:
            raise AppError(
                "NOTES_LIMIT_REACHED",
                f"个人穿搭笔记最多保存 {self.settings.WARDROBE_NOTES_MAX_COUNT} 条，请先删除不需要的笔记",
                422,
            )

        note = WardrobeNote(
            id=uuid7(),
            user_id=self.user_id,
            content=content,
            source=source,
        )
        self.session.add(note)
        await self.session.flush()
        return note

    async def update(self, note_id: UUID, body: dict) -> dict:
        note = await self._get_owned(note_id)
        if "content" in body and body["content"] is not None:
            content = str(body["content"]).strip()
            if not content or len(content) > NOTE_CONTENT_MAX_LEN:
                raise ValidationFailed(
                    f"笔记内容需为 1~{NOTE_CONTENT_MAX_LEN} 字",
                    [{"field": "content", "message": f"内容需为 1~{NOTE_CONTENT_MAX_LEN} 字"}],
                )
            note.content = content

        await self.session.commit()
        await self.session.refresh(note)
        return serialize_note(note)

    async def delete(self, note_id: UUID) -> None:
        note = await self._get_owned(note_id)
        note.deleted_at = datetime.now(UTC)
        await self.session.commit()

    async def _get_owned(self, note_id: UUID) -> WardrobeNote:
        note = await self.session.scalar(
            select(WardrobeNote)
            .where(WardrobeNote.id == note_id, WardrobeNote.user_id == self.user_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if not note or note.user_id != self.user_id or note.deleted_at is not None:
            raise NotFound("NOTE_NOT_FOUND", "笔记不存在")
        return note

    async def _count(self) -> int:
        # Serialize admissions even for the first note, when there is no note row to lock.
        await self.session.execute(select(User.id).where(User.id == self.user_id).with_for_update())
        return int(
            await self.session.scalar(
                select(func.count(WardrobeNote.id)).where(
                    WardrobeNote.user_id == self.user_id,
                    WardrobeNote.deleted_at.is_(None),
                )
            )
            or 0
        )
