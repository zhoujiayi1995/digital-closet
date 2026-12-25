from fastapi import APIRouter, Cookie, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError
from app.core.rate_limit import RateLimiter
from app.db import get_session
from app.deps import redis_dep, settings_dep
from app.services.auth_service import AuthService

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
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(settings_dep),
    redis=Depends(redis_dep),
):
    await _limit(redis, request, "register")
    _validate_password(body.password)
    svc = AuthService(session, settings)
    data = await svc.register(body.email, body.password, body.nickname, request.headers.get("user-agent"), body.timezone)
    _set_refresh_cookie(response, data["refresh_token"], settings)
    return data


@router.post("/login")
async def login(
    body: LoginIn,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(settings_dep),
    redis=Depends(redis_dep),
):
    await _limit(redis, request, "login")
    svc = AuthService(session, settings)
    data = await svc.login(body.email, body.password, request.headers.get("user-agent"))
    _set_refresh_cookie(response, data["refresh_token"], settings)
    return data


@router.post("/refresh")
async def refresh(
    request: Request,
    response: Response,
    body: RefreshIn | None = None,
    refresh_token: str | None = Cookie(default=None, alias="refresh_token"),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(settings_dep),
):
    token = (body.refresh_token if body else None) or refresh_token
    if not token:
        from app.core.errors import Unauthorized

        raise Unauthorized("REFRESH_TOKEN_INVALID", "缺少刷新令牌")
    svc = AuthService(session, settings)
    data = await svc.refresh(token, request.headers.get("user-agent"))
    _set_refresh_cookie(response, data["refresh_token"], settings)
    return data


@router.post("/logout", status_code=204)
async def logout(
    response: Response,
    body: RefreshIn | None = None,
    refresh_token: str | None = Cookie(default=None, alias="refresh_token"),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(settings_dep),
):
    token = (body.refresh_token if body else None) or refresh_token
    await AuthService(session, settings).logout(token)
    response.delete_cookie("refresh_token", httponly=True, samesite="lax", path="/api")
    return Response(status_code=204)


def _set_refresh_cookie(response: Response, token: str, settings: Settings) -> None:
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
    ok, _ = await limiter.hit(f"auth:{kind}:{ip}", 10, 60)
    if not ok:
        raise AppError("RATE_LIMITED", "操作过于频繁，请稍后再试", 429)
