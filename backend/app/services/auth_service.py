from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import Conflict, NotFound, Unauthorized, ValidationFailed
from app.core.ids import uuid7
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models.user import RefreshToken, User, UserProfile, UserSettings


class AuthService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self.session = session
        self.settings = settings

    async def register(self, email: str, password: str, nickname: str | None, device: str | None, timezone: str | None = None) -> dict:
        email = email.strip().lower()
        existing = await self._get_user_by_email(email)
        if existing:
            raise Conflict("EMAIL_ALREADY_EXISTS", "该邮箱已注册")
        user = User(id=uuid7(), email=email, password_hash=hash_password(password))
        nick = (nickname or email.split("@")[0])[:20]
        profile = UserProfile(user_id=user.id, nickname=nick, timezone=timezone)
        settings = UserSettings(user_id=user.id)
        self.session.add_all([user, profile, settings])
        await self.session.flush()
        tokens = await self._issue(user, device)
        await self.session.commit()
        return {**tokens, "user": self._user_brief(user, profile)}

    async def login(self, email: str, password: str, device: str | None) -> dict:
        user = await self._get_user_by_email(email.strip().lower())
        if not user or not user.is_active or user.deleted_at:
            raise Unauthorized("UNAUTHORIZED", "邮箱或密码错误")
        if not verify_password(password, user.password_hash):
            raise Unauthorized("UNAUTHORIZED", "邮箱或密码错误")
        user.last_login_at = datetime.now(UTC)
        profile = await self._profile(user.id)
        tokens = await self._issue(user, device)
        await self.session.commit()
        return {**tokens, "user": self._user_brief(user, profile)}

    async def refresh(self, refresh_token: str, device: str | None) -> dict:
        from jwt import ExpiredSignatureError, InvalidTokenError
        from app.core.security import decode_token

        try:
            payload = decode_token(self.settings, refresh_token)
        except ExpiredSignatureError:
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌已过期")
        except InvalidTokenError:
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效")
        if payload.get("typ") != "refresh":
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效")
        token_id = UUID(payload["jti"])
        user_id = UUID(payload["sub"])
        stmt = select(RefreshToken).where(RefreshToken.id == token_id)
        row = (await self.session.execute(stmt)).scalar_one_or_none()
        hashed = hash_token(refresh_token)
        if not row or row.user_id != user_id:
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效")
        if row.revoked_at is not None:
            await self._revoke_all(user_id)
            await self.session.commit()
            raise Unauthorized("REFRESH_TOKEN_INVALID", "检测到令牌重放，已撤销全部会话")
        if row.token_hash != hashed or row.expires_at < datetime.now(UTC):
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效")
        row.revoked_at = datetime.now(UTC)
        user = await self.session.get(User, user_id)
        if not user:
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效")
        profile = await self._profile(user.id)
        tokens = await self._issue(user, device)
        await self.session.commit()
        return {**tokens, "user": self._user_brief(user, profile)}

    async def logout(self, refresh_token: str | None) -> None:
        if not refresh_token:
            return
        from jwt import InvalidTokenError
        from app.core.security import decode_token

        try:
            payload = decode_token(self.settings, refresh_token)
            token_id = UUID(payload["jti"])
        except (InvalidTokenError, KeyError, ValueError):
            return
        row = await self.session.get(RefreshToken, token_id)
        if row and row.revoked_at is None:
            row.revoked_at = datetime.now(UTC)
            await self.session.commit()

    async def _issue(self, user: User, device: str | None) -> dict:
        token_id = uuid7()
        refresh = create_refresh_token(self.settings, user.id, token_id)
        self.session.add(
            RefreshToken(
                id=token_id,
                user_id=user.id,
                token_hash=hash_token(refresh),
                expires_at=datetime.now(UTC) + timedelta(days=self.settings.REFRESH_TOKEN_EXPIRE_DAYS),
                device_label=(device or "")[:64] or None,
            )
        )
        access = create_access_token(self.settings, user.id, user.email)
        return {
            "access_token": access,
            "refresh_token": refresh,
            "token_type": "bearer",
            "expires_in": self.settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        }

    async def _revoke_all(self, user_id: UUID) -> None:
        stmt = select(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
        rows = (await self.session.execute(stmt)).scalars().all()
        now = datetime.now(UTC)
        for row in rows:
            row.revoked_at = now

    async def _get_user_by_email(self, email: str) -> User | None:
        stmt = select(User).where(User.email == email, User.deleted_at.is_(None))
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def _profile(self, user_id: UUID) -> UserProfile:
        stmt = select(UserProfile).where(UserProfile.user_id == user_id)
        profile = (await self.session.execute(stmt)).scalar_one()
        return profile

    def _user_brief(self, user: User, profile: UserProfile) -> dict:
        return {
            "id": str(user.id),
            "email": user.email,
            "nickname": profile.nickname,
            "onboarding_completed": profile.onboarding_completed,
        }
