from datetime import UTC, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def resolve_local_now(
    tz_name: str | None,
    default_tz: str = "Asia/Shanghai",
    *,
    now_utc: datetime | None = None,
) -> datetime:
    base = now_utc or datetime.now(UTC)
    if base.tzinfo is None:
        base = base.replace(tzinfo=UTC)
    for candidate in (tz_name, default_tz):
        cleaned = (candidate or "").strip()
        if not cleaned:
            continue
        try:
            return base.astimezone(ZoneInfo(cleaned))
        except (ZoneInfoNotFoundError, KeyError, ValueError):
            continue
    return base.astimezone(timezone(timedelta(hours=8)))
