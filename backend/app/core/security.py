from __future__ import annotations

import hashlib
import hmac
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from app.config import Settings

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def create_access_token(settings: Settings, user_id: UUID, email: str) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "email": email,
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)).timestamp()),
    }
    return jwt.encode(payload, settings.APP_SECRET_KEY, algorithm="HS256")


def create_refresh_token(settings: Settings, user_id: UUID, token_id: UUID) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "jti": str(token_id),
        "typ": "refresh",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)).timestamp()),
    }
    return jwt.encode(payload, settings.APP_SECRET_KEY, algorithm="HS256")


def decode_token(settings: Settings, token: str) -> dict[str, Any]:
    return jwt.decode(token, settings.APP_SECRET_KEY, algorithms=["HS256"])


def sign_image_url(
    settings: Settings,
    image_id: UUID,
    size: str,
    user_id: UUID,
    expires_in: int | None = None,
) -> str:
    exp = int(time.time()) + (expires_in or settings.IMAGE_URL_EXPIRE_SECONDS)
    message = f"{image_id}:{size}:{user_id}:{exp}".encode()
    sig = hmac.new(settings.APP_SECRET_KEY.encode(), message, hashlib.sha256).hexdigest()[:32]
    suffix = "original" if size == "original" else f"{size}.webp"
    return f"/api/v1/images/{image_id}/{suffix}?sig={sig}&exp={exp}"


def verify_image_signature(
    settings: Settings,
    image_id: UUID,
    size: str,
    user_id: UUID,
    sig: str,
    exp: int,
) -> bool:
    if exp <= int(time.time()) or not sig.isascii():
        return False
    message = f"{image_id}:{size}:{user_id}:{exp}".encode()
    expected = hmac.new(settings.APP_SECRET_KEY.encode(), message, hashlib.sha256).hexdigest()[:32]
    return hmac.compare_digest(expected, sig)
