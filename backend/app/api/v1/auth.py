from typing import Annotated

import structlog
from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError, Unauthorized
from app.core.rate_limit import RateLimiter
from app.core.security import hash_token
from app.db import get_session
from app.deps import arq_dep, current_user, redis_dep, settings_dep
from app.models.user import User
from app.providers.email.factory import build_email_provider
from app.services.auth_service import AuthService

logger = structlog.get_logger(__name__)
router = APIRouter(prefix="/auth", tags=["auth"])


class RegisterIn(BaseModel):
    timezone: str | None = Field(default=None, max_length=64)
    email: EmailStr
    password: str = Field(min_length=8, max_length=64)
    nickname: str | None = Field(default=None, max_length=20)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class RefreshIn(BaseModel):
    refresh_token: str | None = None


class ForgotPasswordIn(BaseModel):
    email: EmailStr


class ResetPasswordIn(BaseModel):
    token: str = Field(min_length=16, max_length=256)
    new_password: str = Field(min_length=8, max_length=64)


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=64)


def _validate_password(password: str) -> None:
    has_letter = any(c.isalpha() for c in password)
    has_digit = any(c.isdigit() for c in password)
    if not (has_letter and has_digit):
        raise AppError("VALIDATION_ERROR", "密码须同时包含字母与数字", 422)


@router.post("/register", status_code=201)
async def register(
    body: RegisterIn,
    request: Request,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(settings_dep)],
    redis: Annotated[Redis, Depends(redis_dep)],
):
    await _limit(redis, request, "register")
    _validate_password(body.password)
    svc = AuthService(session, settings)
    data = await svc.register(
        body.email, body.password, body.nickname, request.headers.get("user-agent"), body.timezone
    )
    _set_refresh_cookie(response, data.pop("refresh_token"), settings)
    return data


@router.post("/login")
async def login(
    body: LoginIn,
    request: Request,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(settings_dep)],
    redis: Annotated[Redis, Depends(redis_dep)],
):
    await _limit(redis, request, "login")
    svc = AuthService(session, settings)
    data = await svc.login(body.email, body.password, request.headers.get("user-agent"))
    _set_refresh_cookie(response, data.pop("refresh_token"), settings)
    return data


@router.post("/refresh")
async def refresh(
    request: Request,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(settings_dep)],
    redis: Annotated[Redis, Depends(redis_dep)],
    body: RefreshIn | None = None,
    refresh_token: Annotated[str | None, Cookie()] = None,
):
    await _limit(redis, request, "refresh")
    token = refresh_token or (body.refresh_token if body else None)
    if not token:
        raise Unauthorized("REFRESH_TOKEN_INVALID", "缺少刷新令牌")
    svc = AuthService(session, settings)
    data = await svc.refresh(token, request.headers.get("user-agent"))
    _set_refresh_cookie(response, data.pop("refresh_token"), settings)
    return data


@router.post("/logout", status_code=204)
async def logout(
    response: Response,
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(settings_dep)],
    body: RefreshIn | None = None,
    refresh_token: Annotated[str | None, Cookie()] = None,
):
    token = refresh_token or (body.refresh_token if body else None)
    await AuthService(session, settings).logout(token)
    response.status_code = 204
    response.delete_cookie(
        "refresh_token", httponly=True, secure=not settings.is_dev, samesite="lax", path="/api"
    )
    return response


@router.post("/forgot-password")
async def forgot_password(
    body: ForgotPasswordIn,
    request: Request,
    background_tasks: BackgroundTasks,
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(settings_dep)],
    redis: Annotated[Redis, Depends(redis_dep)],
    arq=Depends(arq_dep),
):
    if not settings.password_reset_enabled:
        raise AppError("PASSWORD_RESET_DISABLED", "当前站点未开启邮件重置密码，请联系站点管理员", 503)
    limiter = RateLimiter(redis)
    ip = request.client.host if request.client else "unknown"
    ok_ip, _ = await limiter.hit(f"auth:forgot:ip:{ip}", 5, 900)
    if not ok_ip:
        raise AppError("RATE_LIMITED", "操作过于频繁，请稍后再试", 429)

    email_key = hash_token(body.email.strip().lower())[:16]
    ok_cd, _ = await limiter.hit(f"auth:forgot:email:cd:{email_key}", 1, 60)
    ok_hr, _ = await limiter.hit(f"auth:forgot:email:hr:{email_key}", 3, 3600)
    if ok_cd and ok_hr:
        svc = AuthService(session, settings)
        issued = await svc.request_password_reset(body.email, ip)
        if issued:
            to_email, reset_url = issued
            expires = settings.PASSWORD_RESET_EXPIRE_MINUTES
            enqueued = False
            if arq is not None and settings.effective_email_provider != "console":
                try:
                    await arq.enqueue_job("send_password_reset_email", to_email, reset_url, expires)
                    enqueued = True
                except Exception:
                    logger.warning("password_reset_enqueue_failed", to_email=to_email)
            if not enqueued:
                provider = build_email_provider(settings)
                background_tasks.add_task(
                    provider.send_password_reset,
                    to_email=to_email,
                    reset_url=reset_url,
                    expires_minutes=expires,
                )

    return {"message": "如果该邮箱已注册，我们已向其发送重置密码链接，请注意查收"}


@router.post("/reset-password")
async def reset_password(
    body: ResetPasswordIn,
    request: Request,
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(settings_dep)],
    redis: Annotated[Redis, Depends(redis_dep)],
):
    limiter = RateLimiter(redis)
    ip = request.client.host if request.client else "unknown"
    ok, _ = await limiter.hit(f"auth:reset:ip:{ip}", 10, 900)
    if not ok:
        raise AppError("RATE_LIMITED", "操作过于频繁，请稍后再试", 429)
    _validate_password(body.new_password)
    await AuthService(session, settings).reset_password(body.token, body.new_password)
    return {"message": "密码已重置，请使用新密码登录"}


@router.post("/change-password")
async def change_password(
    body: ChangePasswordIn,
    request: Request,
    response: Response,
    user: Annotated[User, Depends(current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(settings_dep)],
    redis: Annotated[Redis, Depends(redis_dep)],
):
    limiter = RateLimiter(redis)
    ok, _ = await limiter.hit(f"auth:change_pw:{user.id}", 10, 900)
    if not ok:
        raise AppError("RATE_LIMITED", "操作过于频繁，请稍后再试", 429)
    _validate_password(body.new_password)
    svc = AuthService(session, settings)
    data = await svc.change_password(
        user,
        body.current_password,
        body.new_password,
        request.headers.get("user-agent"),
    )
    _set_refresh_cookie(response, data.pop("refresh_token"), settings)
    return data


def _set_refresh_cookie(response: Response, token: str, settings: Settings) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(
        "refresh_token",
        token,
        httponly=True,
        samesite="lax",
        secure=not settings.is_dev,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        path="/api",
    )


async def _limit(redis, request: Request, kind: str) -> None:
    limiter = RateLimiter(redis)
    ip = request.client.host if request.client else "unknown"
    ok, _ = await limiter.hit(f"auth:{kind}:{ip}", 60 if kind == "refresh" else 10, 60)
    if not ok:
        raise AppError("RATE_LIMITED", "操作过于频繁，请稍后再试", 429)
