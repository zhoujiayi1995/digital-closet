from __future__ import annotations

from datetime import date
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from app.config import Settings
from app.core.errors import AppError
from app.models.wear_log import WearLog, WearLogItem
from app.services.wear_log_service import WearLogService

USER_ID = UUID("00000000-0000-0000-0000-000000000001")


def _make_settings() -> Settings:
    return Settings(
        DATABASE_URL="postgresql+asyncpg://x:x@localhost/x",
        APP_SECRET_KEY="test-secret",
    )


class _FakeSession:
    def __init__(self) -> None:
        self.flushed = 0
        self.committed = 0

    async def flush(self) -> None:
        self.flushed += 1

    async def commit(self) -> None:
        self.committed += 1


def _fake_item(name: str, category_id: int = 111) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid4(),
        user_id=USER_ID,
        name=name,
        category_id=category_id,
        wear_count=0,
        last_worn_at=None,
        purchase_price=None,
        cutout_image_id=None,
        original_image_id=None,
    )


def _build_service(log: WearLog, items_by_id: dict[UUID, SimpleNamespace], other_logs: list[WearLog] | None = None):
    session = _FakeSession()
    svc = WearLogService(session, _make_settings(), None, USER_ID)
    synced: list[tuple[list[UUID], UUID | None]] = []
    checked: list[dict] = []

    async def lock_history():
        return None

    async def get_log(log_id: UUID):
        if log_id != log.id:
            raise AppError("WEAR_LOG_NOT_FOUND", "穿着记录不存在", 404)
        return log

    async def resolve_items(_outfit_id, item_ids):
        out = []
        for iid in dict.fromkeys(item_ids):
            it = items_by_id.get(iid)
            if not it:
                raise AppError("VALIDATION_FAILED", "单品不存在，请重新选择", 422)
            slot = "bottom" if it.category_id == 211 else "shoes" if it.category_id == 511 else "top"
            out.append((it, slot))
        return out

    async def items_of(target_log):
        return [(items_by_id[r.item_id], r.slot) for r in target_log.items if r.item_id in items_by_id]

    async def check_duplicate(day, kind, items, outfit_id, *, exclude_log_id=None):
        checked.append({"day": day, "kind": kind, "ids": {i.id for i, _ in items}, "exclude": exclude_log_id})
        new_ids = {i.id for i, _ in items}
        for other in [log, *(other_logs or [])]:
            if exclude_log_id and other.id == exclude_log_id:
                continue
            if other.worn_date == day and other.log_type == kind and {r.item_id for r in other.items} == new_ids:
                raise AppError("DUPLICATE_WEAR_LOG", "这天已记录过该组合", 409)

    async def sync_counts(items, outfit_id):
        synced.append(([i.id for i, _ in items], outfit_id))
        return [{"item_id": str(i.id), "wear_count": 1} for i, _ in items]

    svc._lock_history = lock_history
    svc._get = get_log
    svc._resolve_items = resolve_items
    svc._items_of = items_of
    svc._check_duplicate = check_duplicate
    svc._sync_counts = sync_counts
    return svc, session, synced, checked


@pytest.mark.asyncio
async def test_update_actual_log_replaces_items_detaches_outfit_and_syncs_union():
    top = _fake_item("白衬衫", 111)
    pants = _fake_item("牛仔裤", 211)
    shoes = _fake_item("德训鞋", 511)
    outfit_id = uuid4()
    log = WearLog(
        id=uuid4(),
        user_id=USER_ID,
        worn_date=date(2026, 12, 29),
        log_type="actual",
        outfit_id=outfit_id,
        occasions=["commute"],
        items=[
            WearLogItem(wear_log_id=uuid4(), item_id=top.id, slot="top"),
            WearLogItem(wear_log_id=uuid4(), item_id=pants.id, slot="bottom"),
        ],
    )
    svc, session, synced, checked = _build_service(log, {top.id: top, pants.id: pants, shoes.id: shoes})

    res = await svc.update(log.id, {"item_ids": [str(top.id), str(shoes.id)]})

    assert res["outfit_id"] is None
    assert log.outfit_id is None
    assert {r.item_id for r in log.items} == {top.id, shoes.id}
    assert session.flushed == 1
    assert session.committed == 1
    assert checked[0]["exclude"] == log.id
    assert len(synced) == 1
    synced_ids, synced_outfit = synced[0]
    assert set(synced_ids) == {top.id, pants.id, shoes.id}
    assert synced_outfit == outfit_id


@pytest.mark.asyncio
async def test_update_noop_keeps_outfit_id_and_skips_recount():
    top = _fake_item("白衬衫", 111)
    pants = _fake_item("牛仔裤", 211)
    outfit_id = uuid4()
    log = WearLog(
        id=uuid4(),
        user_id=USER_ID,
        worn_date=date(2026, 12, 29),
        log_type="actual",
        outfit_id=outfit_id,
        occasions=[],
        items=[
            WearLogItem(wear_log_id=uuid4(), item_id=top.id, slot="top"),
            WearLogItem(wear_log_id=uuid4(), item_id=pants.id, slot="bottom"),
        ],
    )
    svc, session, synced, checked = _build_service(log, {top.id: top, pants.id: pants})

    res = await svc.update(log.id, {"item_ids": [str(pants.id), str(top.id)]})

    assert res["outfit_id"] == str(outfit_id)
    assert log.outfit_id == outfit_id
    assert synced == []
    assert checked == []
    assert session.committed == 1


@pytest.mark.asyncio
async def test_update_planned_log_never_syncs_actual_counts():
    top = _fake_item("卫衣", 111)
    pants = _fake_item("工装裤", 211)
    log = WearLog(
        id=uuid4(),
        user_id=USER_ID,
        worn_date=date(2026, 12, 31),
        log_type="planned",
        outfit_id=None,
        occasions=[],
        items=[WearLogItem(wear_log_id=uuid4(), item_id=top.id, slot="top")],
    )
    svc, session, synced, _ = _build_service(log, {top.id: top, pants.id: pants})

    res = await svc.update(log.id, {"item_ids": [str(top.id), str(pants.id)]})

    assert {i["id"] for i in res["items"]} == {str(top.id), str(pants.id)}
    assert synced == []
    assert session.committed == 1


@pytest.mark.asyncio
async def test_update_rejects_empty_items_and_detects_other_duplicate_log():
    top = _fake_item("白衬衫", 111)
    pants = _fake_item("牛仔裤", 211)
    log = WearLog(
        id=uuid4(),
        user_id=USER_ID,
        worn_date=date(2026, 12, 29),
        log_type="actual",
        outfit_id=None,
        occasions=[],
        items=[WearLogItem(wear_log_id=uuid4(), item_id=top.id, slot="top")],
    )
    other = WearLog(
        id=uuid4(),
        user_id=USER_ID,
        worn_date=date(2026, 12, 29),
        log_type="actual",
        outfit_id=None,
        occasions=[],
        items=[WearLogItem(wear_log_id=uuid4(), item_id=pants.id, slot="bottom")],
    )
    svc, _, _, _ = _build_service(log, {top.id: top, pants.id: pants}, other_logs=[other])

    with pytest.raises(AppError) as empty_exc:
        await svc.update(log.id, {"item_ids": []})
    assert empty_exc.value.http_status == 422

    with pytest.raises(AppError) as dup_exc:
        await svc.update(log.id, {"item_ids": [str(pants.id)]})
    assert dup_exc.value.code == "DUPLICATE_WEAR_LOG"

    forced = await svc.update(log.id, {"item_ids": [str(pants.id)]}, force=True)
    assert [i["id"] for i in forced["items"]] == [str(pants.id)]


def test_log_brief_includes_item_slot():
    top = _fake_item("灰卫衣", 111)
    row = SimpleNamespace(item=top, slot="top")
    log = SimpleNamespace(
        id=uuid4(),
        log_type="actual",
        outfit=None,
        outfit_id=None,
        items=[row],
        occasions=[],
        note=None,
        location=None,
    )
    svc = WearLogService(None, _make_settings(), None, USER_ID)
    brief = svc._log_brief(log)
    assert brief["items"] == [{"id": str(top.id), "name": "灰卫衣", "slot": "top", "thumb_url": None}]
