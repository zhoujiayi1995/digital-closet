from __future__ import annotations

import time
from collections.abc import Awaitable, Callable
from typing import Any

from redis.asyncio import Redis


class RateLimiter:
    def __init__(self, redis: Redis) -> None:
        self.redis = redis

    async def hit(self, key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        now = int(time.time())
        window_key = f"rl:{key}:{now // window_seconds}"
        count = await self.redis.incr(window_key)
        if count == 1:
            await self.redis.expire(window_key, window_seconds)
        remaining = max(0, limit - int(count))
        return int(count) <= limit, remaining
