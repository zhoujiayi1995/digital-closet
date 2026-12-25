from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.user import UserSettings


async def ai_enabled(session: AsyncSession, user_id: UUID) -> bool:
    preferences = await session.get(UserSettings, user_id)
    return bool(preferences and preferences.ai_enabled)


async def require_ai(session: AsyncSession, user_id: UUID) -> None:
    if not await ai_enabled(session, user_id):
        raise AppError("AI_DISABLED", "已关闭云端 AI，请在「我的」中开启后重试", 403)
