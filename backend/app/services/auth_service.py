from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from jwt import InvalidTokenError
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError, Conflict, Unauthorized
from app.core.ids import uuid7
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models.user import PasswordResetToken, RefreshToken, User, UserProfile, UserSettings


class AuthService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self.session = session
        self.settings = settings

    async def register(
        self,
        email: str,
        password: str,
        nickname: str | None,
        device: str | None,
        timezone: str | None = None,
    ) -> dict:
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

    async def _locked_session(self, raw: str) -> tuple[User, RefreshToken]:
        try:
            payload = decode_token(self.settings, raw)
            if payload["typ"] != "refresh":
                raise InvalidTokenError
            user_id = UUID(str(payload["sub"]))
            token_id = UUID(str(payload["jti"]))
        except (InvalidTokenError, KeyError, ValueError) as exc:
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效或已过期") from exc

        # Serialize refresh/logout across generations, including an older token
        # racing with the current token. Only revoke tokens of this login.
        user = await self.session.get(User, user_id, with_for_update=True, populate_existing=True)
        row = await self.session.get(RefreshToken, token_id, populate_existing=True)
        if not user or not row or row.user_id != user_id or row.token_hash != hash_token(raw):
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效")
        return user, row

    async def refresh(self, refresh_token: str, device: str | None) -> dict:
        user, row = await self._locked_session(refresh_token)
        now = datetime.now(UTC)
        if not user.is_active or user.deleted_at or row.expires_at <= now:
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌无效")
        if row.revoked_at is not None:
            if now - row.revoked_at < timedelta(seconds=10):
                # The winning tab may still be receiving its Set-Cookie header.
                active = await self.session.scalar(
                    select(RefreshToken.id)
                    .where(
                        RefreshToken.user_id == user.id,
                        RefreshToken.family_id == row.family_id,
                        RefreshToken.revoked_at.is_(None),
                        RefreshToken.expires_at > now,
                    )
                    .limit(1)
                )
                if active:
                    raise Conflict("REFRESH_IN_PROGRESS", "其他页面正在刷新，请稍后重试")
            await self._revoke_family(row)
            raise Unauthorized("REFRESH_TOKEN_INVALID", "刷新令牌已失效，请重新登录")
        row.revoked_at = now
        profile = await self._profile(user.id)
        tokens = await self._issue(user, device, row.family_id)
        await self.session.commit()
        return {**tokens, "user": self._user_brief(user, profile)}

    async def logout(self, refresh_token: str | None) -> None:
        if not refresh_token:
            return
        try:
            _, row = await self._locked_session(refresh_token)
        except Unauthorized:
            return
        await self._revoke_family(row)

    async def _revoke_family(self, row: RefreshToken) -> None:
        await self.session.execute(
            update(RefreshToken)
            .where(
                RefreshToken.user_id == row.user_id,
                RefreshToken.family_id == row.family_id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=datetime.now(UTC))
        )
        await self.session.commit()

    async def request_password_reset(self, email: str, request_ip: str | None) -> tuple[str, str] | None:
        user = await self._get_user_by_email(email.strip().lower())
        if not user or not user.is_active or user.deleted_at:
            return None
        now = datetime.now(UTC)
        await self.session.execute(
            update(PasswordResetToken)
            .where(
                PasswordResetToken.user_id == user.id,
                PasswordResetToken.used_at.is_(None),
            )
            .values(used_at=now)
        )
        raw_token = secrets.token_urlsafe(32)
        self.session.add(
            PasswordResetToken(
                id=uuid7(),
                user_id=user.id,
                token_hash=hash_token(raw_token),
                expires_at=now + timedelta(minutes=self.settings.PASSWORD_RESET_EXPIRE_MINUTES),
                request_ip=(request_ip or "")[:64] or None,
            )
        )
        await self.session.commit()
        reset_url = f"{self.settings.APP_PUBLIC_URL.rstrip('/')}/reset-password?token={raw_token}"
        return user.email, reset_url

    async def reset_password(self, raw_token: str, new_password: str) -> None:
        token = (raw_token or "").strip()
        if not token:
            raise AppError("RESET_TOKEN_INVALID", "重置链接无效或已过期，请重新申请", 400)
        now = datetime.now(UTC)
        stmt = (
            select(PasswordResetToken)
            .where(PasswordResetToken.token_hash == hash_token(token))
            .with_for_update()
        )
        row = (await self.session.execute(stmt)).scalar_one_or_none()
        if not row or row.used_at is not None or row.expires_at <= now:
            raise AppError("RESET_TOKEN_INVALID", "重置链接无效或已过期，请重新申请", 400)
        user = await self.session.get(User, row.user_id, with_for_update=True, populate_existing=True)
        if not user or not user.is_active or user.deleted_at:
            raise AppError("RESET_TOKEN_INVALID", "重置链接无效或已过期，请重新申请", 400)
        await self.session.execute(
            update(PasswordResetToken)
            .where(
                PasswordResetToken.user_id == user.id,
                PasswordResetToken.used_at.is_(None),
            )
            .values(used_at=now)
        )
        user.password_hash = hash_password(new_password)
        await self.session.execute(
            update(RefreshToken)
            .where(
                RefreshToken.user_id == user.id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        await self.session.commit()

    async def change_password(
        self,
        user: User,
        current_password: str,
        new_password: str,
        device: str | None,
    ) -> dict:
        locked_user = await self.session.get(User, user.id, with_for_update=True, populate_existing=True)
        if not locked_user or not locked_user.is_active or locked_user.deleted_at:
            raise Unauthorized("UNAUTHORIZED", "账户不可用，请重新登录")
        if not verify_password(current_password, locked_user.password_hash):
            raise AppError("INVALID_CURRENT_PASSWORD", "当前密码不正确", 400)
        if current_password == new_password:
            raise AppError("PASSWORD_UNCHANGED", "新密码不能与当前密码相同", 400)
        now = datetime.now(UTC)
        locked_user.password_hash = hash_password(new_password)
        await self.session.execute(
            update(PasswordResetToken)
            .where(
                PasswordResetToken.user_id == locked_user.id,
                PasswordResetToken.used_at.is_(None),
            )
            .values(used_at=now)
        )
        await self.session.execute(
            update(RefreshToken)
            .where(
                RefreshToken.user_id == locked_user.id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        profile = await self._profile(locked_user.id)
        tokens = await self._issue(locked_user, device)
        await self.session.commit()
        return {**tokens, "user": self._user_brief(locked_user, profile)}

    async def _issue(self, user: User, device: str | None, family_id: UUID | None = None) -> dict:
        token_id = uuid7()
        refresh = create_refresh_token(self.settings, user.id, token_id)
        self.session.add(
            RefreshToken(
                id=token_id,
                family_id=family_id or token_id,
                user_id=user.id,
                token_hash=hash_token(refresh),
                expires_at=datetime.now(UTC)
                + timedelta(days=self.settings.REFRESH_TOKEN_EXPIRE_DAYS),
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


async def purge_expired_password_reset_tokens(session: AsyncSession) -> int:
    cutoff = datetime.now(UTC) - timedelta(hours=24)
    result = await session.execute(
        delete(PasswordResetToken).where(PasswordResetToken.expires_at < cutoff)
    )
    await session.commit()
    return int(result.rowcount or 0)
