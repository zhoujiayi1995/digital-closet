from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.domain.enums import DEFAULT_ASSISTANT_THINKING_DEPTH, resolve_thinking_depth
from app.models.user import UserSettings


async def ai_enabled(session: AsyncSession, user_id: UUID) -> bool:
    preferences = await session.get(UserSettings, user_id)
    return bool(preferences and preferences.ai_enabled)


async def require_ai(session: AsyncSession, user_id: UUID) -> None:
    if not await ai_enabled(session, user_id):
        raise AppError("AI_DISABLED", "已关闭云端 AI，请在「我的」中开启后重试", 403)


async def assistant_thinking_depth(session: AsyncSession, user_id: UUID) -> str:
    preferences = await session.get(UserSettings, user_id)
    return resolve_thinking_depth(
        getattr(preferences, "assistant_thinking_depth", None),
        default=DEFAULT_ASSISTANT_THINKING_DEPTH,
    )
