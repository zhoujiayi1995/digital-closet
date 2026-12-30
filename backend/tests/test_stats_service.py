from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from app.api.v1.users import SettingsPatch
from app.config import Settings
from app.models.user import UserProfile, UserSettings
from app.services.stats_service import (
    UTILIZATION_WINDOW_DAYS,
    StatsService,
    dormant_cutoff_date,
)


class _Result:
    def __init__(self, *, rows=None, scalars=None, scalar_one=None) -> None:
        self._rows = rows if rows is not None else []
        self._scalars = scalars if scalars is not None else []
        self._scalar_one = scalar_one

    def all(self):
        return list(self._rows)

    def scalars(self):
        return SimpleNamespace(all=lambda: list(self._scalars))

    def scalar_one(self):
        return self._scalar_one


class _FakeStatsSession:
    def __init__(
        self,
        *,
        items: list,
        wear_logs: list,
        profile=None,
        user_settings=None,
        outfit_count: int = 0,
    ) -> None:
        self.items = items
        self.wear_logs = wear_logs
        self.profile = profile
        self.user_settings = user_settings
        self.outfit_count = outfit_count
        self.wear_date_bounds: list[tuple[date, date]] = []

    async def get(self, model, _pk):
        if model is UserProfile:
            return self.profile
        if model is UserSettings:
            return self.user_settings
        return None

    async def execute(self, stmt):
        sql = str(stmt)
        if "FROM wear_log_items" in sql:
            params = stmt.compile().params
            dates = sorted(v for v in params.values() if isinstance(v, date))
            assert len(dates) == 2, f"Expected between(start, end) dates, got {dates}"
            start, end = dates
            self.wear_date_bounds.append((start, end))
            rows = [
                (wl.item_id,)
                for wl in self.wear_logs
                if wl.log_type == "actual"
                and wl.deleted_at is None
                and start <= wl.worn_date <= end
            ]
            return _Result(rows=rows)
        if "FROM outfits" in sql:
            return _Result(scalar_one=self.outfit_count)
        if "FROM items" in sql:
            params = stmt.compile().params
            active_only = any(v == "active" for v in params.values())
            picked = [
                it
                for it in self.items
                if it.deleted_at is None and (not active_only or it.status == "active")
            ]
            return _Result(scalars=picked)
        raise AssertionError(f"Unexpected SQL in fake stats session: {sql}")


def _make_item(
    *,
    name: str,
    status: str = "active",
    wear_count: int = 0,
    last_worn_at: date | None = None,
    price: str | None = None,
):
    return SimpleNamespace(
        id=uuid4(),
        name=name,
        status=status,
        wear_count=wear_count,
        last_worn_at=last_worn_at,
        purchase_price=Decimal(price) if price is not None else None,
        cutout_image_id=None,
        original_image_id=None,
        deleted_at=None,
    )


def _make_wear(item_id: UUID, worn_date: date, log_type: str = "actual", deleted_at=None):
    return SimpleNamespace(
        item_id=item_id,
        worn_date=worn_date,
        log_type=log_type,
        deleted_at=deleted_at,
    )


def _make_settings() -> Settings:
    return Settings(
        APP_ENV="test",
        APP_SECRET_KEY="test-secret-key",
        DATABASE_URL="postgresql+asyncpg://u:p@localhost/db",
        REDIS_URL="redis://localhost:6379/0",
    )


@pytest.mark.asyncio
async def test_overview_uses_365_day_window_and_includes_stored_items(monkeypatch):
    today = date(2026, 12, 30)
    monkeypatch.setattr(
        "app.services.stats_service.resolve_local_now",
        lambda *_args, **_kwargs: datetime(2026, 12, 30, 9, 0, tzinfo=ZoneInfo("Asia/Shanghai")),
    )

    # Active items spanning exact 365-day boundary and cross-season wear
    active_recent = _make_item(
        name="羽绒服", status="active", wear_count=4, last_worn_at=today - timedelta(days=5)
    )
    active_cross_season = _make_item(
        name="夏款白T", status="active", wear_count=3, last_worn_at=today - timedelta(days=180)
    )
    active_edge_in = _make_item(
        name="边界第365天大衣", status="active", wear_count=1, last_worn_at=today - timedelta(days=364)
    )
    active_edge_out = _make_item(
        name="超一年夹克", status="active", wear_count=2, last_worn_at=today - timedelta(days=365)
    )
    active_never = _make_item(name="全新卫衣", status="active", wear_count=0, last_worn_at=None)

    # Stored items: counted in 1-year utilization pool, excluded from idle/dormant reminders
    stored_summer_worn = _make_item(
        name="已收纳亚麻衬衫", status="stored", wear_count=5, last_worn_at=today - timedelta(days=160)
    )
    stored_never = _make_item(name="已收纳新短裤", status="stored", wear_count=0, last_worn_at=None)
    stored_old = _make_item(
        name="已收纳旧凉鞋", status="stored", wear_count=1, last_worn_at=today - timedelta(days=400)
    )

    # Non-eligible statuses: excluded from utilization denominator and numerator
    pending_worn = _make_item(
        name="待断舍离毛衣",
        status="pending_disposal",
        wear_count=2,
        last_worn_at=today - timedelta(days=20),
    )
    disposed_worn = _make_item(
        name="已出清牛仔裤",
        status="disposed",
        wear_count=10,
        last_worn_at=today - timedelta(days=10),
    )

    wear_logs = [
        _make_wear(active_recent.id, today - timedelta(days=5)),
        _make_wear(active_cross_season.id, today - timedelta(days=180)),
        _make_wear(active_edge_in.id, today - timedelta(days=364)),
        _make_wear(active_edge_out.id, today - timedelta(days=365)),
        _make_wear(active_never.id, today, log_type="planned"),  # planned must not count
        _make_wear(stored_summer_worn.id, today - timedelta(days=160)),
        _make_wear(stored_old.id, today - timedelta(days=400)),
        _make_wear(pending_worn.id, today - timedelta(days=20)),
        _make_wear(disposed_worn.id, today - timedelta(days=10)),
    ]

    session = _FakeStatsSession(
        items=[
            active_recent,
            active_cross_season,
            active_edge_in,
            active_edge_out,
            active_never,
            stored_summer_worn,
            stored_never,
            stored_old,
            pending_worn,
            disposed_worn,
        ],
        wear_logs=wear_logs,
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=None,  # fallback to DORMANT_DEFAULT_DAYS = 365
        outfit_count=3,
    )

    overview = await StatsService(session, _make_settings(), uuid4()).overview()

    # Window is inclusive 365 calendar days: [today - 364, today]
    assert session.wear_date_bounds == [(today - timedelta(days=364), today)]

    # Eligible = 5 active + 3 stored = 8 (pending_disposal & disposed excluded)
    # Worn in 365d among eligible = active_recent, active_cross_season, active_edge_in, stored_summer_worn = 4
    util = overview["utilization"]
    assert util["window_days"] == UTILIZATION_WINDOW_DAYS == 365
    assert util["eligible_items"] == 8
    assert util["worn_items_365d"] == 4
    assert util["rate_365d"] == pytest.approx(0.5)

    # Idle metrics stay active-only and partition cleanly at 365 days:
    # active_edge_out (365 days ago) is dormant; active_edge_in (364 days ago) is NOT dormant;
    # stored items are excluded from dormant/never_worn.
    assert util["dormant_threshold_days"] == 365
    assert util["dormant_count"] == 1
    assert util["never_worn_count"] == 1

    # Verify items("dormant") and items("never_worn") match overview counts
    dormant_list = await StatsService(session, _make_settings(), uuid4()).items("dormant")
    assert [entry["id"] for entry in dormant_list["items"]] == [str(active_edge_out.id)]

    never_list = await StatsService(session, _make_settings(), uuid4()).items("never_worn")
    assert [entry["id"] for entry in never_list["items"]] == [str(active_never.id)]


@pytest.mark.asyncio
async def test_custom_dormant_threshold_overrides_365_default(monkeypatch):
    today = date(2026, 12, 30)
    monkeypatch.setattr(
        "app.services.stats_service.resolve_local_now",
        lambda *_args, **_kwargs: datetime(2026, 12, 30, 9, 0, tzinfo=ZoneInfo("Asia/Shanghai")),
    )

    within_60 = _make_item(name="毛衣", status="active", wear_count=2, last_worn_at=today - timedelta(days=59))
    at_60 = _make_item(name="卫衣", status="active", wear_count=2, last_worn_at=today - timedelta(days=60))
    session = _FakeStatsSession(
        items=[within_60, at_60],
        wear_logs=[
            _make_wear(within_60.id, today - timedelta(days=59)),
            _make_wear(at_60.id, today - timedelta(days=60)),
        ],
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(dormant_threshold_days=60),
    )

    overview = await StatsService(session, _make_settings(), uuid4()).overview()
    assert overview["utilization"]["worn_items_365d"] == 2
    assert overview["utilization"]["rate_365d"] == 1.0
    assert overview["utilization"]["dormant_threshold_days"] == 60
    assert overview["utilization"]["dormant_count"] == 1


def test_dormant_cutoff_date_and_settings_patch_validation():
    today = date(2026, 12, 30)
    assert dormant_cutoff_date(today, 365) == date(2025, 12, 31)
    assert dormant_cutoff_date(today, 60) == today - timedelta(days=59)

    for valid in (30, 60, 90, 180, 365):
        assert SettingsPatch(dormant_threshold_days=valid).dormant_threshold_days == valid

    with pytest.raises(ValidationError):
        SettingsPatch(dormant_threshold_days=45)
