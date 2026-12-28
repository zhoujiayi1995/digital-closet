from __future__ import annotations

import fnmatch
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.api.v1.users import clear_data
from app.core.errors import AppError
from app.services.user_data_service import UserDataService, _collect_asset_keys


class _FakeRedis:
    def __init__(self, initial_keys: list[str] | None = None):
        self.keys: set[str] = set(initial_keys or [])
        self.counts: dict[str, int] = {}

    async def incr(self, key: str) -> int:
        self.counts[key] = self.counts.get(key, 0) + 1
        return self.counts[key]

    async def expire(self, key: str, ttl: int) -> bool:
        return True

    async def scan_iter(self, match: str = "*", count: int = 100):
        for key in list(self.keys):
            if fnmatch.fnmatch(key, match):
                yield key

    async def delete(self, *keys: str) -> int:
        removed = 0
        for key in keys:
            if key in self.keys:
                self.keys.remove(key)
                removed += 1
        return removed


class _FakeStorage:
    def __init__(self, fail_keys: set[str] | None = None):
        self.deleted: list[str] = []
        self.fail_keys = set(fail_keys or set())

    async def delete(self, key: str) -> None:
        if key in self.fail_keys:
            raise OSError("disk error")
        self.deleted.append(key)


def test_collect_asset_keys_deduplicates_original_and_variants():
    assets = [
        SimpleNamespace(
            storage_key="u/a_orig.jpg",
            variants={
                "200": {"key": "u/a_200.webp"},
                "200_dark": {"key": "u/a_200.webp"},
                "600": {"key": "u/a_600.webp"},
                "broken": "not-a-dict",
            },
        ),
        SimpleNamespace(storage_key="u/b_orig.jpg", variants=None),
    ]
    assert _collect_asset_keys(assets) == [
        "u/a_orig.jpg",
        "u/a_200.webp",
        "u/a_600.webp",
        "u/b_orig.jpg",
    ]


@pytest.mark.asyncio
async def test_clear_redis_caches_preserves_quotas_and_other_users():
    uid = uuid4()
    other_uid = uuid4()
    redis = _FakeRedis(
        [
            f"styling_cache:{uid}:abc123",
            f"assistant_daily_warmed:{uid}:2026-12-28",
            f"assistant_daily_backoff:{uid}:2026-12-28",
            f"chat_day:{uid}:12345",
            f"imggen_day:{uid}:12345",
            f"styling_cache:{other_uid}:xyz789",
            f"assistant_daily_warmed:{other_uid}:2026-12-28",
        ]
    )
    svc = UserDataService(session=None, images=SimpleNamespace(storage=_FakeStorage()), user_id=uid, redis=redis)
    await svc._clear_redis_caches()

    assert redis.keys == {
        f"chat_day:{uid}:12345",
        f"imggen_day:{uid}:12345",
        f"styling_cache:{other_uid}:xyz789",
        f"assistant_daily_warmed:{other_uid}:2026-12-28",
    }


@pytest.mark.asyncio
async def test_delete_storage_keys_tolerates_individual_failures():
    storage = _FakeStorage(fail_keys={"u/bad.jpg"})
    svc = UserDataService(session=None, images=SimpleNamespace(storage=storage), user_id=uuid4())

    failed = await svc._delete_storage_keys(["u/ok1.jpg", "u/bad.jpg", "u/ok2.jpg"])
    assert failed == 1
    assert set(storage.deleted) == {"u/ok1.jpg", "u/ok2.jpg"}


@pytest.mark.asyncio
async def test_clear_data_endpoint_enforces_rate_limit(monkeypatch):
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    redis = _FakeRedis()
    calls = 0

    async def _fake_clear(self):
        nonlocal calls
        calls += 1
        return {
            "ok": True,
            "deleted": {
                "items": 0,
                "outfits": 0,
                "wear_logs": 0,
                "notes": 0,
                "assistant_sessions": 0,
                "images": 0,
            },
        }

    monkeypatch.setattr(UserDataService, "clear_user_data", _fake_clear)

    for _ in range(5):
        res = await clear_data(user=user, session=None, images=None, redis=redis)
        assert res["ok"] is True
    assert calls == 5

    with pytest.raises(AppError) as exc_info:
        await clear_data(user=user, session=None, images=None, redis=redis)
    assert exc_info.value.http_status == 429
    assert exc_info.value.code == "RATE_LIMITED"
    assert calls == 5
