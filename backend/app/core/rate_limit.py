from __future__ import annotations

import time

from redis.asyncio import Redis

# A rejected batch must leave the entire balance and the existing expiry intact.
_RESERVE = """
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local amount = tonumber(ARGV[1])
if used + amount > tonumber(ARGV[2]) then return 0 end
redis.call('INCRBY', KEYS[1], amount)
if used == 0 then redis.call('EXPIRE', KEYS[1], ARGV[3]) end
return 1
"""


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

    async def reserve(self, key: str, amount: int, limit: int, window_seconds: int) -> bool:
        if amount <= 0:
            raise ValueError("amount must be positive")
        window_key = f"rl:{key}:{int(time.time()) // window_seconds}"
        return bool(await self.redis.eval(_RESERVE, 1, window_key, amount, limit, window_seconds))

    async def peek_many(
        self,
        entries: list[tuple[str, int]],
        window_seconds: int,
        *,
        now: int | None = None,
    ) -> tuple[list[tuple[int, int]], int]:
        """Read current usage without incrementing. Returns ([(used, remaining), ...], reset_epoch)."""
        ts = int(time.time()) if now is None else int(now)
        bucket = ts // window_seconds
        reset_epoch = (bucket + 1) * window_seconds
        if not entries:
            return [], reset_epoch
        redis_keys = [f"rl:{key}:{bucket}" for key, _ in entries]
        raw_values = await self.redis.mget(redis_keys)
        results: list[tuple[int, int]] = []
        for (_, limit), raw in zip(entries, raw_values, strict=True):
            try:
                raw_count = max(0, int(raw)) if raw is not None else 0
            except (TypeError, ValueError):
                raw_count = 0
            used = min(raw_count, limit)
            remaining = max(0, limit - used)
            results.append((used, remaining))
        return results, reset_epoch
