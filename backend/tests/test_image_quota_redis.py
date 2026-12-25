"""Opt in with RUN_REDIS_TESTS=1. Only uses a fresh loopback-bound Redis."""

import asyncio
import os
import subprocess
from uuid import uuid4

import pytest
from redis.asyncio import Redis
from redis.exceptions import ConnectionError as RedisConnectionError

from app.config import Settings
from app.core.errors import AppError
from app.core.rate_limit import RateLimiter
from app.services.item_service import ItemService

pytestmark = pytest.mark.skipif(os.getenv("RUN_REDIS_TESTS") != "1", reason="requires Docker")


@pytest.fixture
def redis_port():
    cid = subprocess.check_output(
        ["docker", "run", "-d", "--rm", "-p", "127.0.0.1::6379", "redis:7-alpine"], text=True
    ).strip()
    try:
        port = (
            subprocess.check_output(["docker", "port", cid, "6379/tcp"], text=True)
            .strip()
            .split(":")[-1]
        )
        yield int(port)
    finally:
        subprocess.run(["docker", "stop", "-t", "1", cid], check=True)


async def test_batch_quota_reservations_are_all_or_nothing(redis_port):
    async with Redis(host="127.0.0.1", port=redis_port) as redis:
        for _ in range(60):
            try:
                if await redis.ping():
                    break
            except RedisConnectionError:
                await asyncio.sleep(0.25)
        cfg = Settings(
            _env_file=None,
            APP_SECRET_KEY="test",
            DATABASE_URL="unused",
            IMAGE_GEN_API_KEY="test",
            IMAGE_GEN_DAILY_LIMIT_PER_USER=100,
        )
        uid = uuid4()
        svc = ItemService(None, cfg, None, None, uid, redis=redis)
        key = f"imggen_day:{uid}"
        limiter = RateLimiter(redis)
        await svc._check_image_gen_quota(98)
        with pytest.raises(AppError) as err:
            await svc._check_image_gen_quota(3)
        assert err.value.http_status == 429
        assert (await limiter.peek_many([(key, 100)], 86400))[0] == [(98, 2)]
        results = await asyncio.gather(*(limiter.reserve(key, 2, 100, 86400) for _ in range(5)))
        assert sum(results) == 1
        assert (await limiter.peek_many([(key, 100)], 86400))[0] == [(100, 0)]
        assert 0 < await redis.ttl((await redis.keys("rl:*"))[0]) <= 86400
