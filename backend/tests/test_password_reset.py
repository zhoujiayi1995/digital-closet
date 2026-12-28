import secrets
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI

from app.api.v1 import auth, meta
from app.config import Settings
from app.core.errors import AppError, app_error_handler
from app.core.security import hash_password, hash_token, verify_password
from app.db import get_session
from app.deps import arq_dep, current_user, redis_dep, settings_dep
from app.providers.email import (
    EmailDeliveryError,
    build_email_provider,
    render_password_reset_email,
)
from app.providers.email.console import ConsoleEmailProvider
from app.providers.email.disabled import DisabledEmailProvider
from app.providers.email.resend import ResendEmailProvider
from app.providers.email.smtp import SmtpEmailProvider
from app.services.auth_service import AuthService


def _settings(**overrides) -> Settings:
    base = dict(
        _env_file=None,
        APP_ENV="development",
        APP_SECRET_KEY=secrets.token_hex(32),
        APP_PUBLIC_URL="https://closet.example.com",
        DATABASE_URL="postgresql+asyncpg://closet:closet123456@localhost:5432/closet",
    )
    base.update(overrides)
    return Settings(**base)


def test_email_provider_factory_defaults_and_fallbacks():
    assert isinstance(build_email_provider(_settings(APP_ENV="development")), ConsoleEmailProvider)
    assert isinstance(build_email_provider(_settings(APP_ENV="test")), ConsoleEmailProvider)
    assert isinstance(build_email_provider(_settings(APP_ENV="production")), DisabledEmailProvider)
    assert isinstance(
        build_email_provider(_settings(EMAIL_PROVIDER="resend", RESEND_API_KEY="")),
        DisabledEmailProvider,
    )
    assert isinstance(
        build_email_provider(_settings(EMAIL_PROVIDER="resend", RESEND_API_KEY="re_test_123")),
        ResendEmailProvider,
    )
    assert isinstance(
        build_email_provider(_settings(EMAIL_PROVIDER="smtp", SMTP_HOST="")),
        DisabledEmailProvider,
    )
    assert isinstance(
        build_email_provider(_settings(EMAIL_PROVIDER="smtp", SMTP_HOST="smtp.example.com")),
        SmtpEmailProvider,
    )


def test_render_password_reset_email_escapes_html():
    url = 'https://closet.example.com/reset-password?token=abc"><script>alert(1)</script>'
    subject, text_body, html_body = render_password_reset_email(url, 15)
    assert "重置" in subject
    assert url in text_body
    assert "15 分钟" in text_body
    assert "<script>" not in html_body
    assert "&lt;script&gt;" in html_body


async def test_resend_provider_posts_expected_payload(monkeypatch):
    captured = {}

    class DummyResponse:
        status_code = 200

    class DummyClient:
        def __init__(self, timeout):
            captured["timeout"] = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def post(self, url, json, headers):
            captured["url"] = url
            captured["json"] = json
            captured["headers"] = headers
            return DummyResponse()

    monkeypatch.setattr(httpx, "AsyncClient", DummyClient)
    provider = ResendEmailProvider(
        api_key="re_secret",
        from_email="OOTD Studio <noreply@example.com>",
        base_url="https://api.resend.com/",
        timeout=10,
    )
    await provider.send_password_reset(
        to_email="u@example.com",
        reset_url="https://closet.example.com/reset-password?token=xyz",
        expires_minutes=15,
    )
    assert captured["url"] == "https://api.resend.com/emails"
    assert captured["headers"]["Authorization"] == "Bearer re_secret"
    assert captured["json"]["to"] == ["u@example.com"]
    assert captured["json"]["from"] == "OOTD Studio <noreply@example.com>"


async def test_resend_provider_raises_on_error_status(monkeypatch):
    class DummyResponse:
        status_code = 422

    class DummyClient:
        def __init__(self, timeout):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def post(self, url, json, headers):
            return DummyResponse()

    monkeypatch.setattr(httpx, "AsyncClient", DummyClient)
    provider = ResendEmailProvider(api_key="re_secret", from_email="a@b.com")
    with pytest.raises(EmailDeliveryError):
        await provider.send_password_reset(
            to_email="u@example.com",
            reset_url="https://closet.example.com/reset-password?token=xyz",
            expires_minutes=15,
        )


def _make_app(cfg: Settings, session, redis, arq=None, user=None) -> FastAPI:
    app = FastAPI()
    app.include_router(auth.router, prefix="/api/v1")
    app.include_router(meta.router, prefix="/api/v1")
    app.add_exception_handler(AppError, app_error_handler)
    app.dependency_overrides[settings_dep] = lambda: cfg
    app.dependency_overrides[get_session] = lambda: session
    app.dependency_overrides[redis_dep] = lambda: redis
    app.dependency_overrides[arq_dep] = lambda: arq
    if user is not None:
        app.dependency_overrides[current_user] = lambda: user
    return app


async def test_auth_capabilities_reflects_email_provider():
    session, redis = AsyncMock(), AsyncMock()
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=_make_app(_settings(APP_ENV="development"), session, redis)),
        base_url="https://test",
    ) as client:
        res = await client.get("/api/v1/meta/auth-capabilities")
        assert res.status_code == 200
        assert res.json() == {"password_reset_enabled": True, "password_reset_expire_minutes": 15}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=_make_app(_settings(EMAIL_PROVIDER="disabled"), session, redis)),
        base_url="https://test",
    ) as client:
        res = await client.get("/api/v1/meta/auth-capabilities")
        assert res.status_code == 200
        assert res.json()["password_reset_enabled"] is False


async def test_forgot_password_disabled_returns_503():
    cfg = _settings(EMAIL_PROVIDER="disabled")
    app = _make_app(cfg, AsyncMock(), AsyncMock())
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        res = await client.post("/api/v1/auth/forgot-password", json={"email": "a@example.com"})
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "PASSWORD_RESET_DISABLED"


async def test_forgot_password_rate_limit_and_enumeration_resistance(monkeypatch):
    cfg = _settings(EMAIL_PROVIDER="resend", RESEND_API_KEY="re_key")
    redis = AsyncMock()
    session = AsyncMock()
    arq = AsyncMock()
    app = _make_app(cfg, session, redis, arq=arq)

    # IP limit exceeded -> 429
    redis.incr.return_value = 6
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        res = await client.post("/api/v1/auth/forgot-password", json={"email": "ghost@example.com"})
        assert res.status_code == 429

    # Nonexistent email -> 200 identical message, no enqueue
    redis.incr.return_value = 1
    monkeypatch.setattr(AuthService, "request_password_reset", AsyncMock(return_value=None))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        res_missing = await client.post("/api/v1/auth/forgot-password", json={"email": "ghost@example.com"})
    assert res_missing.status_code == 200
    arq.enqueue_job.assert_not_awaited()

    # Existing email -> same 200 message, enqueued to ARQ
    monkeypatch.setattr(
        AuthService,
        "request_password_reset",
        AsyncMock(return_value=("user@example.com", "https://closet.example.com/reset-password?token=tok123")),
    )
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        res_found = await client.post("/api/v1/auth/forgot-password", json={"email": "user@example.com"})
    assert res_found.status_code == 200
    assert res_found.json() == res_missing.json()
    arq.enqueue_job.assert_awaited_once_with(
        "send_password_reset_email",
        "user@example.com",
        "https://closet.example.com/reset-password?token=tok123",
        15,
    )

    # Per-email cooldown hit (IP count=1, cooldown count=2) -> silent 200 without new DB/email call
    arq.enqueue_job.reset_mock()
    mock_req = AsyncMock(return_value=("user@example.com", "url"))
    monkeypatch.setattr(AuthService, "request_password_reset", mock_req)
    redis.incr.side_effect = [1, 2, 2]
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        res_cd = await client.post("/api/v1/auth/forgot-password", json={"email": "user@example.com"})
    assert res_cd.status_code == 200
    assert res_cd.json() == res_missing.json()
    mock_req.assert_not_awaited()
    arq.enqueue_job.assert_not_awaited()


async def test_request_password_reset_hashes_token_and_revokes_previous():
    user = SimpleNamespace(id=uuid4(), email="user@example.com", is_active=True, deleted_at=None)
    session = AsyncMock()
    session.add = MagicMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = user
    session.execute.return_value = result

    svc = AuthService(session, _settings())
    issued = await svc.request_password_reset("  User@Example.com ", "127.0.0.1")
    assert issued is not None
    to_email, reset_url = issued
    assert to_email == "user@example.com"
    assert reset_url.startswith("https://closet.example.com/reset-password?token=")
    raw_token = reset_url.split("token=", 1)[1]
    assert len(raw_token) >= 32
    saved_row = session.add.call_args.args[0]
    assert saved_row.token_hash == hash_token(raw_token)
    assert saved_row.token_hash != raw_token
    assert saved_row.expires_at > datetime.now(UTC) + timedelta(minutes=14)
    session.commit.assert_awaited_once()


async def test_reset_password_updates_hash_and_rejects_used_or_expired():
    user = SimpleNamespace(
        id=uuid4(),
        email="user@example.com",
        password_hash=hash_password("OldPass123"),
        is_active=True,
        deleted_at=None,
    )
    active_token = SimpleNamespace(
        user_id=user.id,
        used_at=None,
        expires_at=datetime.now(UTC) + timedelta(minutes=10),
    )
    session = AsyncMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = active_token
    session.execute.return_value = result
    session.get.return_value = user

    svc = AuthService(session, _settings())
    await svc.reset_password("valid-token-value-123456", "NewPass456")
    assert verify_password("NewPass456", user.password_hash)
    assert not verify_password("OldPass123", user.password_hash)
    # 1 select + 1 update unused reset tokens + 1 update revoke refresh tokens
    assert session.execute.await_count == 3
    session.commit.assert_awaited_once()

    # Already used token -> 400
    active_token.used_at = datetime.now(UTC)
    with pytest.raises(AppError) as exc_info:
        await svc.reset_password("valid-token-value-123456", "Another789")
    assert exc_info.value.code == "RESET_TOKEN_INVALID"

    # Expired token -> 400
    active_token.used_at = None
    active_token.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    with pytest.raises(AppError) as exc_info:
        await svc.reset_password("valid-token-value-123456", "Another789")
    assert exc_info.value.code == "RESET_TOKEN_INVALID"


async def test_reset_password_endpoint_validates_password_strength():
    redis = AsyncMock()
    redis.incr.return_value = 1
    app = _make_app(_settings(), AsyncMock(), redis)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        res = await client.post(
            "/api/v1/auth/reset-password",
            json={"token": "a" * 32, "new_password": "onlyletters"},
        )
        assert res.status_code == 422


async def test_change_password_checks_current_and_reissues_tokens():
    user = SimpleNamespace(
        id=uuid4(),
        email="user@example.com",
        password_hash=hash_password("OldPass123"),
        is_active=True,
        deleted_at=None,
    )
    profile = SimpleNamespace(nickname="Tester", onboarding_completed=True)
    session = AsyncMock()
    session.add = MagicMock()
    session.get.return_value = user
    prof_result = MagicMock()
    prof_result.scalar_one.return_value = profile
    session.execute.return_value = prof_result

    svc = AuthService(session, _settings())

    with pytest.raises(AppError) as wrong_exc:
        await svc.change_password(user, "Wrong1234", "NewPass456", "pytest")
    assert wrong_exc.value.code == "INVALID_CURRENT_PASSWORD"

    with pytest.raises(AppError) as same_exc:
        await svc.change_password(user, "OldPass123", "OldPass123", "pytest")
    assert same_exc.value.code == "PASSWORD_UNCHANGED"

    data = await svc.change_password(user, "OldPass123", "NewPass456", "pytest")
    assert verify_password("NewPass456", user.password_hash)
    assert "access_token" in data and "refresh_token" in data
    assert data["user"]["email"] == "user@example.com"
    session.commit.assert_awaited_once()


async def test_change_password_endpoint_requires_auth_and_sets_cookie(monkeypatch):
    redis = AsyncMock()
    redis.incr.return_value = 1
    cfg = _settings()

    # Unauthenticated -> 401
    unauth_app = _make_app(cfg, AsyncMock(), redis)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=unauth_app), base_url="https://test"
    ) as client:
        assert (
            await client.post(
                "/api/v1/auth/change-password",
                json={"current_password": "OldPass123", "new_password": "NewPass456"},
            )
        ).status_code == 401

    user = SimpleNamespace(id=uuid4(), email="user@example.com")
    monkeypatch.setattr(
        AuthService,
        "change_password",
        AsyncMock(
            return_value={
                "access_token": "acc_new",
                "refresh_token": "ref_new",
                "token_type": "bearer",
                "expires_in": 1800,
                "user": {"id": str(user.id), "email": user.email, "nickname": "u", "onboarding_completed": True},
            }
        ),
    )
    auth_app = _make_app(cfg, AsyncMock(), redis, user=user)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=auth_app), base_url="https://test"
    ) as client:
        res = await client.post(
            "/api/v1/auth/change-password",
            json={"current_password": "OldPass123", "new_password": "NewPass456"},
        )
        assert res.status_code == 200
        assert res.json()["access_token"] == "acc_new"
        assert "refresh_token" not in res.json()
        assert "refresh_token=ref_new" in res.headers.get("set-cookie", "")
