"""Run with RUN_POSTGRES_TESTS=1. Uses a disposable PostgreSQL 16 container only."""

import asyncio
import io
import os
import secrets
import subprocess
import sys
import time
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import Settings
from app.core.errors import AppError
from app.models import (
    ImageAsset,
    Item,
    Job,
    Outfit,
    OutfitRender,
    User,
    UserProfile,
    UserSettings,
    WeatherCache,
)
from app.providers.segmentation.base import SegmentationResult
from app.providers.storage.local_fs import LocalFsProvider
from app.providers.weather.base import CurrentWeather, DailyWeather
from app.services.image_service import ImageService
from app.services.item_service import ItemService
from app.services.job_service import JobService
from app.services.outfit_render_service import OutfitRenderService
from app.services.outfit_service import OutfitService
from app.services.weather_service import WeatherService
from app.workers.handlers.segmentation import run_attributes, run_segmentation

pytestmark = pytest.mark.skipif(os.getenv("RUN_POSTGRES_TESTS") != "1", reason="requires Docker")


@pytest.fixture(scope="module")
def postgres():
    password = secrets.token_hex(16)
    cid = subprocess.check_output(
        [
            "docker",
            "run",
            "-d",
            "--rm",
            "-e",
            f"POSTGRES_PASSWORD={password}",
            "-p",
            "127.0.0.1::5432",
            "postgres:16-alpine",
        ],
        text=True,
    ).strip()
    try:
        port = (
            subprocess.check_output(["docker", "port", cid, "5432/tcp"], text=True)
            .strip()
            .split(":")[-1]
        )
        url = f"postgresql+asyncpg://postgres:{password}@127.0.0.1:{port}/postgres"
        for _ in range(60):
            if not subprocess.call(
                ["docker", "exec", cid, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]
            ):
                break
            time.sleep(0.5)
        else:
            pytest.fail("PostgreSQL did not start")

        def migrate(*args):
            subprocess.run(
                [sys.executable, "-m", "alembic", *args],
                check=True,
                cwd=Path(__file__).resolve().parents[1],
                env={**os.environ, "DATABASE_URL": url, "APP_SECRET_KEY": "test"},
            )

        migrate("upgrade", "head")
        migrate("downgrade", "0001_initial")
        migrate("upgrade", "head")
        yield url
    finally:
        subprocess.run(["docker", "stop", "-t", "1", cid], check=True)


@pytest.fixture
async def db(postgres):
    engine = create_async_engine(postgres)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    settings = Settings(
        _env_file=None,
        APP_SECRET_KEY="test",
        DATABASE_URL=postgres,
        IMAGE_GEN_API_KEY="test",
        STYLING_VISION_API_KEY="test",
    )
    uid, iid, aid = uuid4(), uuid4(), uuid4()
    try:
        async with sessions() as session:
            session.add(User(id=uid, email=f"{uid}@example.com", password_hash="test"))
            await session.flush()
            session.add(
                ImageAsset(
                    id=aid,
                    user_id=uid,
                    kind="original",
                    storage_key="test.jpg",
                    mime_type="image/jpeg",
                    width=64,
                    height=64,
                    file_size=128,
                )
            )
            await session.flush()
            session.add(UserSettings(user_id=uid, ai_enabled=True))
            session.add(UserProfile(user_id=uid, nickname="test", portrait_image_id=aid))
            session.add(
                Item(
                    id=iid,
                    user_id=uid,
                    category_id=111,
                    status="active",
                    original_image_id=aid,
                    name="白色单品",
                )
            )
            await session.commit()
        yield sessions, settings, uid, iid
    finally:
        await engine.dispose()


def outfit_body(iid, x=200):
    return {
        "name": "test",
        "layers": [
            {"item_id": str(iid), "pos_x": x, "pos_y": 100, "width": 60, "height": 90},
        ],
    }


async def test_quota_failure_preserves_saved_outfit_and_put_returns_new_layers(db):
    sessions, cfg, uid, iid = db

    class OverQuota:
        async def eval(self, *args):
            return 0

    async with sessions() as session:
        svc = OutfitService(session, cfg, JobService(session, cfg), uid, redis=OverQuota())
        result = await svc.create({**outfit_body(iid), "auto_ai_render": True})
        assert result["cover_job_id"] and "ai_render_job_id" not in result
        assert (
            await session.scalar(
                select(func.count()).select_from(Outfit).where(Outfit.user_id == uid)
            )
            == 1
        )
        updated = await svc.replace(UUID(result["id"]), outfit_body(iid, 420))
        assert [layer["pos_x"] for layer in updated["layers"]] == [420]


async def test_concurrent_renders_deduplicate_per_mode_and_portrait(db):
    sessions, cfg, uid, iid = db
    async with sessions() as session:
        result = await OutfitService(session, cfg, JobService(session, cfg), uid).create(
            outfit_body(iid)
        )
        assert "ai_render_job_id" not in result
        oid = UUID(result["id"])

    async def render(mode, **params):
        async with sessions() as session:
            svc = OutfitRenderService(session, cfg, JobService(session, cfg), uid)
            return await svc.create_render(oid, dict(mode=mode, **params))

    flat, model, duplicate = await asyncio.gather(
        render("flatlay"), render("model"), render("model")
    )
    assert model["job_id"] == duplicate["job_id"] != flat["job_id"]
    assert not model["used_portrait"]
    assert (await render("model", use_portrait="false"))["job_id"] == model["job_id"]
    personal = await render("model", use_portrait=True)
    assert personal["used_portrait"] and personal["job_id"] != model["job_id"]
    async with sessions() as session:
        job = await session.get(Job, UUID(personal["job_id"]))
        assert job.payload["portrait_image_id"] == str(
            (await session.get(UserProfile, uid)).portrait_image_id
        )
        assert (
            await session.scalar(
                select(func.count()).select_from(OutfitRender).where(OutfitRender.user_id == uid)
            )
            == 3
        )
        (await session.get(UserSettings, uid)).ai_enabled = False
        await session.commit()
    with pytest.raises(AppError, match="已关闭"):
        await render("model", use_portrait=True)


def sample_photo(accent="blue"):
    buf = io.BytesIO()
    photo = Image.new("RGB", (64, 64), accent)
    photo.paste("white", (0, 0, 32, 64))
    photo.paste("black", (32, 0, 64, 32))
    photo.save(buf, format="JPEG")
    return buf.getvalue()


@pytest.mark.parametrize("trigger", ["manual", "post_segmentation"])
async def test_manual_edits_during_recognition_win(db, tmp_path, trigger):
    sessions, cfg, uid, iid = db
    storage = LocalFsProvider(str(tmp_path))
    await storage.put("test.jpg", sample_photo(), "image/jpeg")

    class Vision:
        async def recognize_attributes(self, *args, **kwargs):
            async with sessions() as manual:
                await ItemService(manual, cfg, None, JobService(manual, cfg), uid).patch(
                    iid, {"category_id": 200, "name": "custom", "warmth_level": 5}
                )
            return {
                "category_code": "shirt_formal",
                "warmth_level": 2,
                "material": "cotton",
                "confidence": 0.98,
            }

    async with sessions() as session:
        job = await JobService(session, cfg).enqueue(
            user_id=uid,
            job_type="attribute_recognition",
            target_type="item",
            target_id=iid,
            payload={"trigger": trigger},
        )
        await run_attributes(
            session, cfg, job, {"storage_provider": storage, "styling_provider": Vision()}
        )
        await session.commit()
    async with sessions() as session:
        item = await session.get(Item, iid)
        assert (item.category_id, item.name, item.warmth_level) == (200, "custom", 5)
        assert item.material == "cotton" and "warmth_level" not in item.ai_filled_fields


@pytest.mark.parametrize(
    "category_id,seasons,ai_fields,patches,expected",
    [
        (721, ["winter"], ["seasons", "warmth_level"], [{"warmth_level": 1}], ["spring", "summer"]),
        # An empty value keeps following after the first automatic fill.
        (721, [], [], [{"warmth_level": 1}, {"warmth_level": 5}], ["winter"]),
        (721, ["winter"], ["seasons"], [{"seasons": ["summer"]}, {"warmth_level": 1}], ["summer"]),
        (721, ["autumn"], [], [{"warmth_level": 1}], ["autumn"]),
        (721, ["winter"], ["seasons"], [{"warmth_level": 1, "seasons": ["autumn"]}], ["autumn"]),
        # Saving the same level is not a change.
        (721, ["autumn"], ["seasons"], [{"warmth_level": 4}], ["autumn"]),
        (611, ["spring", "summer", "autumn", "winter"], ["seasons"], [{"warmth_level": 5}],
         ["spring", "summer", "autumn", "winter"]),
        # Seasons filled from category defaults are still automatic.
        (997, [], [], [{"category_id": 721}, {"warmth_level": 2}], ["spring", "autumn"]),
    ],
)
async def test_seasons_follow_warmth_until_the_user_sets_them(
    db, category_id, seasons, ai_fields, patches, expected
):
    sessions, cfg, uid, iid = db
    async with sessions() as session:
        item = await session.get(Item, iid)
        item.category_id, item.warmth_level = category_id, 4
        item.seasons, item.ai_filled_fields = seasons, ai_fields
        await session.commit()
    for body in patches:
        async with sessions() as session:
            await ItemService(session, cfg, None, JobService(session, cfg), uid).patch(iid, body)
    async with sessions() as session:
        assert (await session.get(Item, iid)).seasons == expected


@pytest.mark.parametrize(
    "allow_cloud,enabled,expected",
    [(False, True, "local"), (True, False, "local"), (True, True, "cloud")],
)
async def test_upload_routes_cutout_and_attributes_by_current_consent(
    db, tmp_path, allow_cloud, enabled, expected
):
    sessions, cfg, uid, _ = db
    storage = LocalFsProvider(str(tmp_path))
    calls = []

    class Cutout:
        def __init__(self, name):
            self.name = name

        async def remove_background(self, original):
            calls.append(self.name)
            image = Image.open(io.BytesIO(original)).convert("RGBA")
            image.putpixel((0, 0), (0, 0, 0, 0))
            output = io.BytesIO()
            image.save(output, "PNG")
            return SegmentationResult(output.getvalue(), *image.size, 0.99, self.name, 1)

    async with sessions() as session:
        svc = ItemService(session, cfg, ImageService(cfg, storage), JobService(session, cfg), uid)
        (result,) = await svc.upload(
            [(sample_photo(), "item.jpg")], allow_cloud=allow_cloud,
            category_ids=None if allow_cloud else [100],
        )
        # Consent can be withdrawn while the job waits in the queue.
        (await session.get(UserSettings, uid)).ai_enabled = enabled
        await session.commit()
    async with sessions() as session:
        job = await session.get(Job, UUID(result["job_id"]))
        followup = await run_segmentation(session, cfg, job, {
            "storage_provider": storage,
            "local_segmentation_provider": Cutout("local"),
            "segmentation_provider": Cutout("cloud"),
        })
        assert calls == [expected]
        assert job.result["model_name"] == expected
        if expected == "cloud":
            assert followup.job_type == "attribute_recognition"
            assert job.result["attribute_job_id"] == str(followup.id)
        else:
            assert followup is None and not job.result["attribute_job_id"]


@pytest.mark.parametrize("allow_cloud,enabled", [(False, True), (True, False), (False, False)])
async def test_local_resegment_does_not_reserve_cloud_quota(db, allow_cloud, enabled):
    sessions, cfg, uid, iid = db
    async with sessions() as session:
        (await session.get(UserSettings, uid)).ai_enabled = enabled
        await session.commit()
        svc = ItemService(session, cfg, None, JobService(session, cfg), uid, redis=object())
        result = await svc.resegment(iid, allow_cloud=allow_cloud)
        job = await session.get(Job, UUID(result["job_id"]))
        assert job.payload["allow_cloud"] is False


async def test_upload_rejection_saves_none_of_the_batch(db, tmp_path):
    sessions, cfg, uid, _ = db
    storage = LocalFsProvider(str(tmp_path))
    count = select(func.count()).select_from(Item).where(Item.user_id == uid)
    async with sessions() as session:
        before = await session.scalar(count)
        svc = ItemService(session, cfg, ImageService(cfg, storage), JobService(session, cfg), uid)
        with pytest.raises(AppError):
            await svc.upload(
                [(sample_photo(), "good.jpg"), (b"not an image", "bad.jpg")],
                category_ids=[100, 200],
            )
    async with sessions() as session:
        assert await session.scalar(count) == before
    assert not [p for p in tmp_path.rglob("*") if p.is_file()]


class Weather:
    name = "test"

    def daily(self, day):
        return DailyWeather(day, 25, 18, 26, 18, 0, 0, 12, 1, 1, None, None)

    async def get_current(self, lat, lon):
        return CurrentWeather(22, 23, 31, 0, 12, 1, True, datetime.now(UTC)), self.daily(
            date.today()
        )

    async def get_forecast(self, lat, lon, days):
        return [self.daily(date.today())]

    async def get_archive(self, lat, lon, start, end):
        return [self.daily(start + timedelta(days=i)) for i in range((end - start).days + 1)]


async def test_weather_cache_location_and_ranges(db):
    sessions, cfg, uid, _ = db
    for lat, cached in [(31.123456, False), (31.121111, True)]:
        async with sessions() as session:
            svc = WeatherService(session, cfg, Weather())
            res = await svc.current(lat, 121.12, uid)
            assert res["location"]["latitude"] == lat and res["is_cached"] is cached
            await svc.forecast(lat, 121.12, uid)
            assert all(
                "location" not in row.payload for row in await session.scalars(select(WeatherCache))
            )
    for first, last in [(1, 1), (1, 5), (1, 2), (2, 4)]:
        async with sessions() as session:
            svc = WeatherService(session, cfg, Weather())
            res = await svc.archive(31, 120, date(2026, 1, first), date(2026, 1, last))
            assert [day["date"] for day in res["daily"]] == [
                date(2026, 1, i).isoformat() for i in range(first, last + 1)
            ]


async def test_manual_job_skips_an_edit_while_queued(db):
    sessions, cfg, uid, iid = db
    async with sessions() as session:
        svc = ItemService(session, cfg, None, JobService(session, cfg), uid)
        result = await svc.recognize_attributes(iid)
        await svc.patch(iid, {"name": "my edit"})
    async with sessions() as session:
        job = await session.get(Job, UUID(result["job_id"]))
        await run_attributes(session, cfg, job, {"styling_provider": object()})
        assert job.result == {"skipped": True, "reason": "item_changed"}


async def test_disabled_ai_uses_rules_and_adoption_is_local(db):
    from app.services.styling_service import StylingService

    sessions, cfg, uid, _ = db
    cfg.STYLING_API_KEY = "test"
    cfg.AI_STYLING_MIN_ITEMS = 2

    class ExhaustedRedis:
        async def incr(self, key):
            assert "styling_min:" in key, "local suggestions cannot spend model quota"
            return 2

    class NoCloud:
        name = "mock"

        async def generate_outfits(self, request):
            pytest.fail("User disabled cloud AI")

    async with sessions() as session:
        (await session.get(UserSettings, uid)).ai_enabled = False
        session.add(Item(id=uuid4(), user_id=uid, category_id=200, status="active", name="pants"))
        await session.commit()
        svc = StylingService(
            session, cfg, NoCloud(), None, JobService(session, cfg), uid, redis=ExhaustedRedis()
        )
        result = await svc.suggest({})
        sid = UUID(result["suggestion_id"])
    async with sessions() as session:
        svc = StylingService(session, cfg, NoCloud(), None, JobService(session, cfg), uid)
        suggestion = await svc.get(sid)
        assert suggestion["generation_mode"] == "rule"
        # Even with AI re-enabled, plain save must not submit a paid render.
        (await session.get(UserSettings, uid)).ai_enabled = True
        await session.commit()
        oid = UUID(suggestion["outfits"][0]["id"])

    async def adopt():
        async with sessions() as session:
            svc = StylingService(session, cfg, NoCloud(), None, JobService(session, cfg), uid)
            return await svc.adopt(sid, oid, {"action": "save"})

    saved, duplicate = await asyncio.gather(adopt(), adopt())
    assert saved["id"] == duplicate["id"]
    async with sessions() as session:
        assert await session.scalar(select(func.count(Outfit.id)).where(Outfit.user_id == uid)) == 1
        assert await session.scalar(select(func.count(Job.id)).where(Job.target_id == UUID(saved["id"]))) == 1
        assert "ai_render_job_id" not in saved
        assert await session.scalar(select(OutfitRender).where(OutfitRender.user_id == uid)) is None


async def test_insights_similarity_and_client_date(db):
    from app.models.wear_log import WearLog, WearLogItem
    from app.services.stats_service import StatsService
    from app.services.wear_log_service import WearLogService

    sessions, cfg, uid, iid = db
    async with sessions() as session:
        item = await session.get(Item, iid)
        item.primary_color, item.warmth_level = "white", 1
        for name, category, status, color in [
            ("stored twin", 111, "stored", "off_white"),
            ("disposed twin", 111, "disposed", "white"),
            ("black tee", 112, "active", "black"),
            ("white shirt", 121, "active", "white"),
        ]:
            session.add(
                Item(id=uuid4(), user_id=uid, category_id=category, status=status, name=name, primary_color=color)
            )

        def log(day, kind="actual", **extra):
            row = WearLog(
                id=uuid4(),
                user_id=uid,
                worn_date=date(2026, 6, day),
                log_type=kind,
                weather_snapshot={
                    "apparent_temp_min": 22, "apparent_temp_max": 28, "temperature_band": "warm",
                },
                **extra,
            )
            session.add(row)
            return row

        rows = [log(day) for day in range(1, 11)]
        ignored = [log(11, "planned"), log(12, deleted_at=datetime.now(UTC))]
        await session.flush()
        session.add_all(WearLogItem(wear_log_id=r.id, item_id=iid, slot="top") for r in [*rows, *ignored])
        await session.commit()

    async with sessions() as session:
        items = ItemService(session, cfg, None, JobService(session, cfg), uid)
        insight = (await items.get(iid))["temperature_insight"]
        assert insight["sample_size"] == 10
        assert insight["comfortable_range"] == {"min": 22.0, "max": 28.0}

        found = await items.similar(111, color="white")
        assert [(i["name"], i["match"]) for i in found["items"]] == [
            ("白色单品", "duplicate"), ("stored twin", "duplicate"), ("black tee", "related"),
        ]
        with pytest.raises(AppError):
            await items.similar(997)

        temperature = await StatsService(session, cfg, uid).temperature()
        assert temperature["sample_size"] == 10
        (band,) = temperature["bands"]
        assert (band["band"], band["wear_count"], band["gap_warning"]) == ("warm", 10, True)
        assert band["top_items"][0]["count"] == 10 and band["top_items"][0]["thumb_url"]

        logs = WearLogService(session, cfg, WeatherService(session, cfg, Weather()), uid)
        assert len((await logs.suggestions(date(2026, 6, 1)))["today_actual"]) == 1
        assert (await logs.suggestions(date(2026, 6, 20)))["today_actual"] == []


async def test_today_uses_real_rows_and_forecast(db):
    from app.services.styling_service import StylingService

    sessions, cfg, uid, _ = db
    async with sessions() as session:
        profile = await session.get(UserProfile, uid)
        profile.latitude, profile.longitude, profile.city_name = 31.2, 121.5, "上海"
        session.add(Item(id=uuid4(), user_id=uid, category_id=212, status="active", name="pants"))
        await session.commit()
    async with sessions() as session:
        svc = StylingService(
            session, cfg, None, WeatherService(session, cfg, Weather()), JobService(session, cfg), uid
        )
        res = await svc.today(date.today())
        assert res["status"] == "ok"
        assert {i["name"] for i in res["outfits"][0]["items"]} == {"白色单品", "pants"}
        assert len(res["outfits"][0]["suggested_layers"]) == 2


async def test_upload_cloud_mode_defaults_to_ask_and_rejects_unknown_values(db):
    from pydantic import ValidationError

    from app.api.v1.users import SettingsPatch, patch_settings

    sessions, _, uid, _ = db
    async with sessions() as session:
        row = await session.get(UserSettings, uid)
        assert row.upload_cloud_mode == "ask"
        user = await session.get(User, uid)
        await patch_settings(SettingsPatch(upload_cloud_mode="never"), user, session)
        await patch_settings(SettingsPatch(upload_cloud_mode=None, week_start=0), user, session)
    async with sessions() as session:
        row = await session.get(UserSettings, uid)
        assert (row.upload_cloud_mode, row.week_start) == ("never", 0)
    with pytest.raises(ValidationError):
        SettingsPatch(upload_cloud_mode="sometimes")


async def test_wardrobe_notes_and_assistant_session_cascade_cleanup(db, tmp_path):
    from app.models.assistant import AssistantMessage, AssistantSession, WardrobeNote
    from app.services.assistant_service import AssistantService
    from app.services.wardrobe_note_service import WardrobeNoteService

    sessions, base_cfg, uid, iid = db
    cfg = Settings(
        _env_file=None,
        APP_SECRET_KEY=base_cfg.APP_SECRET_KEY,
        DATABASE_URL=base_cfg.DATABASE_URL,
        STORAGE_LOCAL_ROOT=str(tmp_path),
        STYLING_API_KEY="sk-test",
        STYLING_VISION_API_KEY="sk-test",
        ASSISTANT_ENABLED=True,
    )
    storage = LocalFsProvider(str(tmp_path))
    images = ImageService(cfg, storage)

    buf = io.BytesIO()
    Image.new("RGB", (120, 160), (40, 60, 120)).save(buf, format="JPEG")
    jpg_bytes = buf.getvalue()

    async with sessions() as session:
        notes_svc = WardrobeNoteService(session, cfg, uid)
        created = await notes_svc.create({"content": "上班不穿拖鞋"})
        listed = await notes_svc.list_notes()
        assert listed["total"] == 1 and listed["max_total"] == 30
        updated = await notes_svc.update(UUID(created["id"]), {"content": "工作日上班不穿拖鞋"})
        assert updated["content"] == "工作日上班不穿拖鞋"
        with pytest.raises(AppError):
            await notes_svc.create({"content": "超" * 201})
        await notes_svc.delete(UUID(created["id"]))
        assert (await notes_svc.list_notes())["items"] == []

        assist = AssistantService(session, cfg, None, images, None, None, uid)
        sess = await assist.create_session({"title": "买前参谋"})
        att = await assist.upload_attachment(jpg_bytes)
        att_id = UUID(att["image_id"])

        asset = await session.get(ImageAsset, att_id)
        assert asset is not None and asset.kind == "assistant_ref"
        orig_path = tmp_path / asset.storage_key
        assert orig_path.exists()

        sid = UUID(sess["id"])
        u_msg = AssistantMessage(
            id=uuid4(),
            session_id=sid,
            user_id=uid,
            role="user",
            content="这件值得买吗",
            attachment_image_id=att_id,
        )
        # Also verify backward-compatible hydration/acceptance of legacy title+content proposals
        a_msg = AssistantMessage(
            id=uuid4(),
            session_id=sid,
            user_id=uid,
            role="assistant",
            content=f"可以搭配你现有的`白色单品[[item:{iid}]]`",
            structured_payload={
                "referenced_item_ids": [str(iid)],
                "suggested_outfits": [],
                "note_proposals": [
                    {
                        "category": "style",
                        "title": "偏好极简",
                        "content": "日常通勤偏爱低饱和度极简风格",
                        "status": "pending",
                        "accepted_note_id": None,
                    }
                ],
            },
        )
        session.add_all([u_msg, a_msg])
        await session.commit()

        accepted = await assist.accept_note_proposal(a_msg.id, 0)
        assert accepted["note"]["source"] == "assistant"
        assert accepted["note"]["content"] == "偏好极简：日常通勤偏爱低饱和度极简风格"
        assert accepted["proposal"]["status"] == "accepted"

    # Verify JSONB update persisted across sessions and delete_session cascades cleanly
    async with sessions() as session:
        assist = AssistantService(session, cfg, None, images, None, None, uid)
        detail = await assist.get_session_detail(sid)
        assert len(detail["messages"]) == 2
        reply = next(m for m in detail["messages"] if m["role"] == "assistant")
        assert reply["content"] == "可以搭配你现有的白色单品"
        assert reply["body"]["blocks"][0]["spans"] == [
            {"type": "text", "text": "可以搭配你现有的"},
            {"type": "item", "item_id": str(iid)},
        ]
        assert reply["note_proposals"][0]["status"] == "accepted"
        assert reply["note_proposals"][0]["content"] == "偏好极简：日常通勤偏爱低饱和度极简风格"

        await assist.delete_session(sid)

    async with sessions() as session:
        assert await session.get(AssistantSession, sid) is None
        assert await session.get(ImageAsset, att_id) is None
        assert not orig_path.exists()
        saved_notes = (
            await session.execute(
                select(WardrobeNote).where(
                    WardrobeNote.user_id == uid,
                    WardrobeNote.deleted_at.is_(None),
                )
            )
        ).scalars().all()
        assert len(saved_notes) == 1 and saved_notes[0].content == "偏好极简：日常通勤偏爱低饱和度极简风格"



async def test_concurrent_recognition_upserts_shared_tags(db, tmp_path, monkeypatch):
    from app.models.item import ItemTag, Tag
    from app.workers.handlers import segmentation

    sessions, cfg, uid, iid = db
    monkeypatch.setattr(segmentation, "get_settings", lambda: cfg)
    storage = LocalFsProvider(str(tmp_path))
    await storage.put("test.jpg", sample_photo(), "image/jpeg")
    barrier = asyncio.Barrier(2)

    class Vision:
        async def recognize_attributes(self, *args, **kwargs):
            index = await asyncio.wait_for(barrier.wait(), 10)
            tags = ["minimal", "commute", "minimal"] if index else ["commute", "minimal"]
            return {"style_tags": tags, "confidence": 0.95}

    async with sessions() as session:
        other = uuid4()
        original_id = (await session.get(Item, iid)).original_image_id
        session.add(Item(id=other, user_id=uid, category_id=111, status="active", original_image_id=original_id))
        jobs = [
            await JobService(session, cfg).enqueue(
                user_id=uid, job_type="attribute_recognition", target_type="item", target_id=target
            )
            for target in (iid, other)
        ]

    ctx = {"session_factory": sessions, "storage_provider": storage, "styling_provider": Vision()}
    await asyncio.gather(*(segmentation.process_job(ctx, str(job.id)) for job in jobs))
    async with sessions() as session:
        assert [(await session.get(Job, job.id)).status for job in jobs] == ["succeeded"] * 2
        tags = (await session.scalars(select(Tag).where(Tag.user_id == uid))).all()
        assert {t.name: t.usage_count for t in tags} == {"简约": 2, "通勤": 2}
        assert await session.scalar(
            select(func.count()).select_from(ItemTag).where(ItemTag.item_id.in_([iid, other]))
        ) == 4


@pytest.mark.parametrize("fail_at_flush", [True, False])
async def test_worker_rolls_back_database_error_and_marks_failed(db, monkeypatch, fail_at_flush):
    from app.workers.handlers import segmentation

    sessions, cfg, uid, iid = db

    async def invalid_update(session, *args):
        item = await session.get(Item, iid)
        item.warmth_level = 99  # PostgreSQL check constraint
        if fail_at_flush:
            await session.flush()

    monkeypatch.setattr(segmentation, "get_settings", lambda: cfg)
    monkeypatch.setattr(segmentation, "run_attributes", invalid_update)
    async with sessions() as session:
        job = await JobService(session, cfg).enqueue(
            user_id=uid, job_type="attribute_recognition", target_type="item", target_id=iid
        )
    await segmentation.process_job({"session_factory": sessions}, str(job.id))
    async with sessions() as session:
        failed = await session.get(Job, job.id)
        assert failed.status == "failed" and failed.finished_at and failed.error_code
        assert (await session.get(Item, iid)).warmth_level is None


@pytest.mark.parametrize("change", ["layers", "photo", "delete", "disable", "legacy", "during", "unchanged"])
async def test_render_only_sends_approved_images(db, tmp_path, monkeypatch, change):
    from app.providers.image_gen.base import ImageGenResult
    from app.workers.handlers import segmentation

    sessions, cfg, uid, iid = db
    monkeypatch.setattr(segmentation, "get_settings", lambda: cfg)
    storage = LocalFsProvider(str(tmp_path))
    await storage.put("test.jpg", sample_photo(), "image/jpeg")
    async with sessions() as session:
        jobs = JobService(session, cfg)
        result = await OutfitService(session, cfg, jobs, uid).create(outfit_body(iid))
        oid = UUID(result["id"])
        render = await OutfitRenderService(session, cfg, jobs, uid).create_render(
            oid, {"mode": "flatlay", "set_as_cover": True}
        )
        jid = UUID(render["job_id"])
        rid = UUID(render["render_id"])

    async def replace():
        async with sessions() as session:
            replacement = uuid4()
            session.add(Item(
                id=replacement, user_id=uid, category_id=111, status="active", name="替换单品",
                original_image_id=(await session.get(Item, iid)).original_image_id,
            ))
            await session.flush()
            await OutfitService(session, cfg, JobService(session, cfg), uid).replace(oid, outfit_body(replacement))

    if change == "layers":
        await replace()
    async with sessions() as session:
        if change == "photo":
            item = await session.get(Item, iid)
            asset = ImageAsset(
                id=uuid4(), user_id=uid, storage_key="test.jpg", kind="cutout",
                mime_type="image/jpeg", width=64, height=64, file_size=128,
            )
            session.add(asset)
            await session.flush()
            item.cutout_image_id = asset.id
        elif change == "delete":
            (await session.get(Outfit, oid)).deleted_at = datetime.now(UTC)
        elif change == "disable":
            (await session.get(UserSettings, uid)).ai_enabled = False
        elif change == "legacy":
            job = await session.get(Job, jid)
            job.payload = {k: v for k, v in job.payload.items() if k != "snapshot"}
        await session.commit()

    calls = []

    class Provider:
        async def edit_images(self, images, prompt, **kwargs):
            calls.append(prompt)
            if change == "during":
                await replace()
            return ImageGenResult(sample_photo(), 64, 64, "mock", 1)

    await segmentation.process_job(
        {"session_factory": sessions, "storage_provider": storage, "image_gen_provider": Provider()},
        str(jid),
    )
    async with sessions() as session:
        job = await session.get(Job, jid)
        record = await session.get(OutfitRender, rid)
        if change in ("during", "unchanged"):
            assert len(calls) == 1 and "白色单品" in calls[0]
            assert job.status == record.status == "succeeded"
            assert job.result["set_as_cover"] == (change == "unchanged")
        else:
            assert not calls
            assert job.status == record.status == "failed"
            assert job.error_code == ("AI_DISABLED" if change == "disable" else "OUTFIT_CHANGED")
        assert (await session.get(Outfit, oid)).featured_render_id == (rid if change == "unchanged" else None)


async def test_draft_cleanup_preserves_attached_recent_and_other_users_photos(db, tmp_path, monkeypatch):
    from app.models.assistant import AssistantMessage
    from app.services.assistant_service import AssistantService, purge_unused_attachments
    from app.workers import main

    sessions, cfg, uid, iid = db
    cfg.STYLING_API_KEY = "test"
    storage = LocalFsProvider(str(tmp_path))
    images = ImageService(cfg, storage)
    monkeypatch.setattr(main, "get_settings", lambda: cfg)
    async with sessions() as session:
        svc = AssistantService(session, cfg, None, images, None, None, uid)
        sid = UUID((await svc.create_session())["id"])
        ids = [UUID((await svc.upload_attachment(sample_photo()))["image_id"]) for _ in range(4)]
        old, linked, fresh, removed = ids
        keys = {}
        for aid in ids:
            asset = await session.get(ImageAsset, aid)
            keys[aid] = [asset.storage_key, *(v["key"] for v in asset.variants.values())]
            if aid in (old, linked):
                asset.created_at = datetime.now(UTC) - timedelta(days=2)
        session.add(AssistantMessage(
            id=uuid4(), session_id=sid, user_id=uid, role="user", content="test", attachment_image_id=linked
        ))
        await session.commit()
        original = (await session.get(Item, iid)).original_image_id
        assert await purge_unused_attachments(session, images, user_id=uuid4(), image_ids=[fresh]) == 0
        assert await purge_unused_attachments(session, images, user_id=uid, image_ids=[removed, linked, original]) == 1
        assert await session.get(ImageAsset, original)
    await main.cleanup_attachments({"session_factory": sessions, "storage_provider": storage})
    async with sessions() as session:
        for aid, paths in keys.items():
            keep = aid in (linked, fresh)
            assert (await session.get(ImageAsset, aid) is not None) == keep
            for key in paths:
                assert await storage.exists(key) == keep


async def test_note_proposal_is_atomic_and_serialized(db, monkeypatch):
    from app.models.assistant import AssistantMessage, WardrobeNote
    from app.services.assistant_service import AssistantService
    from app.services.wardrobe_note_service import WardrobeNoteService

    sessions, cfg, uid, _ = db
    async with sessions() as session:
        svc = AssistantService(session, cfg, None, None, None, None, uid)
        sid = UUID((await svc.create_session())["id"])
        mid = uuid4()
        session.add(AssistantMessage(
            id=mid, session_id=sid, user_id=uid, role="assistant", content="建议",
            structured_payload={"note_proposals": [{"content": "偏好极简通勤风格", "status": "pending"}]},
        ))
        await session.commit()

    async def accept():
        async with sessions() as session:
            return await AssistantService(session, cfg, None, None, None, None, uid).accept_note_proposal(mid, 0)

    original = WardrobeNoteService.stage_create

    async def interrupt(*args, **kwargs):
        await original(*args, **kwargs)
        raise RuntimeError("interrupted")

    with monkeypatch.context() as patch:
        patch.setattr(WardrobeNoteService, "stage_create", interrupt)
        with pytest.raises(RuntimeError, match="interrupted"):
            await accept()
    async with sessions() as session:
        assert await session.scalar(select(WardrobeNote).where(WardrobeNote.user_id == uid)) is None

    results = await asyncio.gather(accept(), accept(), return_exceptions=True)
    assert sum(isinstance(r, AppError) and "已经记入" in str(r) for r in results) == 1
    async with sessions() as session:
        note = (await session.scalars(select(WardrobeNote).where(WardrobeNote.user_id == uid))).one()
        prop = (await session.get(AssistantMessage, mid)).structured_payload["note_proposals"][0]
        assert prop["status"] == "accepted" and prop["accepted_note_id"] == str(note.id)


async def test_concurrent_note_limits(db):
    from app.services.wardrobe_note_service import WardrobeNoteService

    sessions, cfg, uid, _ = db
    cfg.WARDROBE_NOTES_MAX_COUNT = 1
    body = {"content": "通勤偏爱简约低饱和度"}

    async def add():
        async with sessions() as session:
            svc = WardrobeNoteService(session, cfg, uid)
            return await svc.create(body)

    results = await asyncio.gather(add(), add(), return_exceptions=True)
    assert sum(isinstance(r, dict) for r in results) == 1
    assert sum(isinstance(r, AppError) and r.code == "NOTES_LIMIT_REACHED" for r in results) == 1


async def test_cleanup_skips_sending_draft_and_retries_file_errors(db, tmp_path, monkeypatch):
    from app.services.assistant_service import AssistantService, purge_unused_attachments

    sessions, cfg, uid, _ = db
    cfg.STYLING_API_KEY = "test"
    storage = LocalFsProvider(str(tmp_path))
    images = ImageService(cfg, storage)
    async with sessions() as session:
        svc = AssistantService(session, cfg, None, images, None, None, uid)
        sid = UUID((await svc.create_session())["id"])
        aid = UUID((await svc.upload_attachment(sample_photo()))["image_id"])
        await svc.prepare_message(sid, {"attachment_image_id": str(aid)})
        async with sessions() as cleanup:
            assert await purge_unused_attachments(cleanup, images, user_id=uid, image_ids=[aid]) == 0
        # Simulate an interrupted send before the message is persisted.
        await session.rollback()

    async def unavailable(key):
        raise OSError("temporary storage error")

    async with sessions() as session:
        with monkeypatch.context() as patch:
            patch.setattr(storage, "delete", unavailable)
            assert await purge_unused_attachments(session, images, user_id=uid, image_ids=[aid]) == 0
        asset = await session.get(ImageAsset, aid)
        assert asset.deleted_at is not None and await storage.exists(asset.storage_key)
        assert await purge_unused_attachments(session, images) == 1
        assert not await storage.exists(asset.storage_key)


async def test_weather_feed_keeps_accessories_and_preserves_manual_filters(db):
    sessions, cfg, uid, _ = db
    async with sessions() as session:
        for name, category, warmth, material in [
            ("tote", 611, 1, None), ("suede", 612, 1, "suede"), ("ring", 744, None, None),
            ("belt", 751, 1, None), ("scarf", 721, None, None), ("hoodie", 144, 4, None),
            ("thermal", 814, None, None), ("pending", 997, None, None),
        ]:
            session.add(Item(
                id=uuid4(), user_id=uid, name=name, category_id=category, status="active",
                warmth_level=warmth, material=material,
            ))
        await session.commit()
        service = ItemService(session, cfg, None, JobService(session, cfg), uid)

        async def names(**filters):
            result = await service.list_items({"warmth_min": 4, "warmth_max": 5, **filters})
            return {i["name"] for i in result["items"]}

        assert await names() == {"hoodie"}
        assert await names(weather_suitable=True) == {
            "hoodie", "scarf", "tote", "suede", "belt", "ring",
        }
        assert await names(weather_suitable=True, avoid_suede=True, slots=["bag"]) == {"tote"}
        assert await names(weather_suitable=True, warmth_min=1, warmth_max=2) == {
            "白色单品", "tote", "suede", "belt", "ring",
        }


async def test_styling_fallback_and_temperature_feedback_with_real_items(db):
    from app.providers.styling.base import StylingResult
    from app.services.styling_service import StylingService

    sessions, cfg, uid, top_id = db
    cfg.STYLING_ENABLED = True
    cfg.STYLING_API_KEY = "test"
    cfg.STYLING_MAX_RETRIES = 0
    cfg.AI_STYLING_MIN_ITEMS = 4
    bag_id, necklace_id, pants_id = uuid4(), uuid4(), uuid4()

    class InvalidModel:
        name = "test"
        calls = 0

        async def generate_outfits(self, request):
            self.calls += 1
            return StylingResult([{"item_ids": ["i01", "i02"]}], "{}", "test", 0, 0, 1)

    class ColdForecast:
        async def forecast(self, *_):
            return {"daily": [{
                "date": date.today().isoformat(), "apparent_temp_min": 1, "apparent_temp_max": 5,
                "weather_code": 0, "temperature_band": "cold",
            }]}

    provider = InvalidModel()
    async with sessions() as session:
        (await session.get(Item, top_id)).category_id = 144
        profile = await session.get(UserProfile, uid)
        profile.latitude, profile.longitude = 31.2, 121.5
        for iid, cid in [(bag_id, 611), (necklace_id, 741), (pants_id, 216)]:
            session.add(Item(id=iid, category_id=cid, user_id=uid, status="active", name=str(cid)))
        await session.commit()
        svc = StylingService(session, cfg, provider, ColdForecast(), None, uid)
        with pytest.raises(AppError, match="不能同时排除"):
            await svc.suggest({
                "must_include_item_ids": [str(bag_id)], "exclude_item_ids": [str(bag_id)]
            })
        assert provider.calls == 0
        result = await svc.suggest({
            "must_include_item_ids": [str(bag_id), str(necklace_id)], "user_note": "以蓝色为主"
        })
        assert provider.calls == 1
    async with sessions() as session:
        svc = StylingService(session, cfg, provider, None, None, uid)
        suggestion = await svc.get(UUID(result["suggestion_id"]))
        assert suggestion["generation_mode"] == "rule"
        assert any(w["code"] == "note_not_applied" for w in suggestion["warnings"])
        outfit = suggestion["outfits"][0]
        assert {i["slot"] for i in outfit["items"]} == {"top", "bottom", "bag", "accessory"}
        await svc.feedback({
            "sentiment": "dislike", "reason_code": "temperature_mismatch",
            "suggestion_outfit_id": outfit["id"],
        })
        penalties = (await svc._load_feedback_signals())["temp_penalty"]
        assert set(penalties) == {(top_id, "cold"), (pants_id, "cold")}


async def test_wear_history_dates_and_confirmation(db):
    from app.core.local_time import resolve_local_now
    from app.services.wear_log_service import WearLogService
    from app.services.stats_service import StatsService

    sessions, cfg, uid, iid = db
    async with sessions() as session:
        profile = await session.get(UserProfile, uid)
        profile.timezone = "Pacific/Kiritimati"
        today = resolve_local_now(profile.timezone).date()
        tomorrow = today + timedelta(days=1)
        svc = WearLogService(session, cfg, None, uid)
        body = {"item_ids": [str(iid)], "worn_date": tomorrow.isoformat(), "log_type": "planned"}
        plan = await svc.create(body)
        with pytest.raises(AppError, match="未来日期"):
            await svc.confirm(UUID(plan["id"]), force=True)
        with pytest.raises(AppError, match="未来日期"):
            await svc.create({**body, "log_type": "actual"}, force=True)
        assert (await StatsService(session, cfg, uid).overview())["utilization"]["worn_items_365d"] == 0
        due = await svc.create({**body, "worn_date": today.isoformat()})
        await svc.confirm(UUID(due["id"]))
        yesterday = today - timedelta(days=1)
        backfill = await svc.create({**body, "log_type": "actual", "worn_date": yesterday.isoformat()})
        item = await session.get(Item, iid)
        assert (item.wear_count, item.last_worn_at) == (2, today)
        await svc.delete(UUID(due["id"]))
        assert (item.wear_count, item.last_worn_at) == (1, yesterday)
        await svc.delete(UUID(backfill["id"]))
        assert (item.wear_count, item.last_worn_at) == (0, None)


async def test_annual_utilization_includes_stored_and_defaults_dormant_to_365d(db):
    from app.core.local_time import resolve_local_now
    from app.services.stats_service import StatsService
    from app.services.wear_log_service import WearLogService

    sessions, cfg, uid, iid = db
    stored_summer = uuid4()
    old_active = uuid4()
    pending_item = uuid4()
    async with sessions() as session:
        profile = await session.get(UserProfile, uid)
        today = resolve_local_now(profile.timezone if profile else None).date()
        session.add_all(
            [
                Item(id=stored_summer, user_id=uid, category_id=111, status="active", name="夏款短袖"),
                Item(id=old_active, user_id=uid, category_id=321, status="active", name="去年大衣"),
                Item(
                    id=pending_item,
                    user_id=uid,
                    category_id=211,
                    status="pending_disposal",
                    name="待出清长裤",
                ),
            ]
        )
        await session.flush()

        wear_svc = WearLogService(session, cfg, None, uid)
        # Worn 180 days ago while active, then packed away into stored
        await wear_svc.create(
            {
                "item_ids": [str(stored_summer)],
                "worn_date": (today - timedelta(days=180)).isoformat(),
                "log_type": "actual",
            }
        )
        # Worn exactly 365 days ago -> outside rolling 365-day window & counts as dormant
        await wear_svc.create(
            {
                "item_ids": [str(old_active)],
                "worn_date": (today - timedelta(days=365)).isoformat(),
                "log_type": "actual",
            }
        )
        summer_row = await session.get(Item, stored_summer)
        summer_row.status = "stored"
        await session.commit()

        user_settings = await session.get(UserSettings, uid)
        assert user_settings is not None
        assert user_settings.dormant_threshold_days == 365

        overview = await StatsService(session, cfg, uid).overview()
        util = overview["utilization"]
        # Eligible = iid (active, never worn) + old_active (active, 365d ago) + stored_summer (stored, 180d ago) = 3
        # pending_item is excluded from utilization
        assert util["window_days"] == 365
        assert util["eligible_items"] == 3
        assert util["worn_items_365d"] == 1
        assert util["rate_365d"] == pytest.approx(round(1 / 3, 4))
        assert util["dormant_threshold_days"] == 365
        assert util["dormant_count"] == 1
        assert util["never_worn_count"] == 1

        dormant_items = await StatsService(session, cfg, uid).items("dormant")
        assert [row["id"] for row in dormant_items["items"]] == [str(old_active)]


async def test_duplicate_wear_set_is_order_independent_and_serialized(db):
    from app.services.wear_log_service import WearLogService

    sessions, cfg, uid, iid = db
    second = uuid4()
    async with sessions() as session:
        session.add(Item(id=second, user_id=uid, category_id=211, status="active", name="西装裤"))
        await session.commit()

    async def record(ids, force=False):
        async with sessions() as session:
            return await WearLogService(session, cfg, None, uid).create({
                "worn_date": "2020-06-13", "log_type": "actual", "item_ids": list(map(str, ids)),
            }, force=force)

    results = await asyncio.gather(record([iid, second]), record([second, iid]), return_exceptions=True)
    assert sum(isinstance(r, dict) for r in results) == 1
    assert sum(isinstance(r, AppError) and r.code == "DUPLICATE_WEAR_LOG" for r in results) == 1
    await record([iid])
    await record([iid, second], force=True)
    async with sessions() as session:
        assert (await session.get(Item, iid)).wear_count == 3
        assert (await session.get(Item, second)).wear_count == 2


async def test_buy_check_uses_full_set_and_distinguishes_sleeves(db):
    sessions, cfg, uid, iid = db
    async with sessions() as session:
        shirt = await session.get(Item, iid)
        shirt.primary_color = "white"
        shirt.material = "cotton"
        shirt.warmth_level = 1
        for index in range(34):
            session.add(Item(user_id=uid, name="长袖", category_id=112, primary_color="white",
                             status="active", wear_count=int(index < 2)))
        await session.commit()
        svc = ItemService(session, cfg, None, None, uid)
        result = await svc.similar(110, color="white")
        assert len(result["items"]) == 12
        assert result["counts"]["similar"] == 35
        assert result["unworn_counts"]["similar"] == 33
        assert (await svc.similar(111, color="white"))["counts"]["duplicate"] == 1
        assert (await svc.similar(111, color="white", warmth=4))["counts"]["duplicate"] == 0
        assert (await svc.similar(111, color="white", material="silk"))["counts"]["duplicate"] == 0


async def test_cloud_defaults_and_disabled_background_cannot_resume_silently(db):
    from app.api.v1.users import patch_settings, SettingsPatch
    from app.services.ai_preferences import ai_enabled

    sessions, cfg, uid, _ = db
    async with sessions() as session:
        new_uid = uuid4()
        session.add(User(id=new_uid, email=f"{new_uid}@example.com", password_hash="test"))
        await session.flush()
        assert not await ai_enabled(session, new_uid)
        settings = UserSettings(user_id=new_uid)
        session.add(settings)
        await session.commit()
        assert not settings.ai_enabled and not settings.daily_ai_enabled
        user = await session.get(User, new_uid)
        async def patch(**kw):
            await patch_settings(SettingsPatch(**kw), user=user, session=session, settings=cfg, redis=None, arq=None)
        await patch(ai_enabled=True)
        assert settings.ai_enabled and not settings.daily_ai_enabled
        await patch(daily_ai_enabled=True)
        assert settings.daily_ai_enabled
        await patch(ai_enabled=False)
        await patch(ai_enabled=True)
        assert not settings.daily_ai_enabled


@pytest.mark.parametrize("state", ["unsaved", "matching", "edited", "deleted", "missing"])
async def test_advisor_wear_records_card_items_and_only_links_matching_outfit(db, state):
    from app.models.outfit import OutfitLayer
    from app.models.wear_log import WearLog
    from app.services.wear_log_service import WearLogService

    sessions, cfg, uid, shirt = db
    pants, replacement = uuid4(), uuid4()
    async with sessions() as session:
        session.add_all([
            Item(id=pants, user_id=uid, category_id=211, status="active", name="长裤"),
            Item(id=replacement, user_id=uid, category_id=111, status="active", name="黑衬衫"),
        ])
        await session.flush()
        outfit = Outfit(
            user_id=uid, name="画册搭配",
            layers=[
                OutfitLayer(item_id=iid, z_index=z, pos_x=0, pos_y=0, width=100, height=100)
                for z, iid in enumerate([shirt, pants])
            ],
        )
        session.add(outfit)
        await session.commit()
        body = {
            "worn_date": "2020-06-12", "log_type": "actual",
            "item_ids": [str(pants), str(shirt)], "occasions": ["commute"],
        }
        if state != "unsaved":
            body["matching_outfit_id"] = str(uuid4() if state == "missing" else outfit.id)
        if state == "edited":
            outfit.layers[0].item_id = replacement
        if state == "deleted":
            outfit.deleted_at = datetime.now(UTC)
        await session.commit()

        svc = WearLogService(session, cfg, None, uid)
        result = await svc.create(body)
        log = await session.get(WearLog, UUID(result["id"]))
        assert {row.item_id for row in log.items} == {shirt, pants}
        assert log.occasions == ["commute"]
        assert log.outfit_id == (outfit.id if state == "matching" else None)
        expected = (1, date(2020, 6, 12)) if state == "matching" else (0, None)
        assert (outfit.wear_count, outfit.last_worn_at) == expected
        for iid in (shirt, pants):
            item = await session.get(Item, iid)
            assert (item.wear_count, item.last_worn_at) == (1, date(2020, 6, 12))
        assert (await session.get(Item, replacement)).wear_count == 0
        with pytest.raises(AppError) as dup:
            await svc.create(body)
        assert dup.value.code == "DUPLICATE_WEAR_LOG"


async def test_outfit_last_worn_reverts_on_deletion(db):
    from app.models.outfit import OutfitLayer
    from app.services.wear_log_service import WearLogService

    sessions, cfg, uid, iid = db
    async with sessions() as session:
        outfit = Outfit(user_id=uid, name="通勤", layers=[
            OutfitLayer(item_id=iid, z_index=0, pos_x=0, pos_y=0, width=100, height=100),
        ])
        session.add(outfit)
        await session.commit()
        svc = WearLogService(session, cfg, None, uid)
        body = {"log_type": "actual", "outfit_id": str(outfit.id)}
        recent = await svc.create({**body, "worn_date": "2020-06-12"})
        earlier = await svc.create({**body, "worn_date": "2020-06-10"})
        assert (outfit.wear_count, outfit.last_worn_at) == (2, date(2020, 6, 12))
        await svc.delete(UUID(recent["id"]))
        assert (outfit.wear_count, outfit.last_worn_at) == (1, date(2020, 6, 10))
        await svc.delete(UUID(earlier["id"]))
        assert (outfit.wear_count, outfit.last_worn_at) == (0, None)


async def test_facets_pending_count_tracks_active_uncategorized_items(db):
    from app.domain.categories import PENDING_CATEGORY_ID

    sessions, cfg, uid, _ = db
    async with sessions() as session:
        session.add_all(
            [
                Item(user_id=uid, name="未归类在柜", category_id=PENDING_CATEGORY_ID, status="active"),
                Item(user_id=uid, name="待确认", category_id=PENDING_CATEGORY_ID, status="pending_review"),
                Item(user_id=uid, name="处理中", category_id=PENDING_CATEGORY_ID, status="processing"),
                Item(user_id=uid, name="已收纳未归类", category_id=PENDING_CATEGORY_ID, status="stored"),
            ]
        )
        await session.commit()
        res = await ItemService(session, cfg, None, None, uid).facets()
        assert res["pending_count"] == 2
        assert all(c["id"] < 900 for c in res["categories"])


async def test_deleted_item_hidden_from_outfit_and_cover_refreshed(db, tmp_path):
    from app.domain.enums import CoverStatus, JobStatus, JobType
    from app.models.outfit import OutfitLayer
    from app.workers.handlers.segmentation import run_cover

    class RecordingStorage(LocalFsProvider):
        def __init__(self, root: str):
            super().__init__(root)
            self.read_keys: list[str] = []

        async def get(self, key: str) -> bytes:
            self.read_keys.append(key)
            return await super().get(key)

    sessions, cfg, uid, iid = db
    storage = RecordingStorage(str(tmp_path))
    await storage.put("test.jpg", sample_photo(), "image/jpeg")
    await storage.put("second.jpg", sample_photo(), "image/jpeg")

    aid2, iid2 = uuid4(), uuid4()
    async with sessions() as session:
        session.add(
            ImageAsset(
                id=aid2,
                user_id=uid,
                kind="original",
                storage_key="second.jpg",
                mime_type="image/jpeg",
                width=64,
                height=64,
                file_size=128,
            )
        )
        await session.flush()
        session.add(
            Item(
                id=iid2,
                user_id=uid,
                category_id=211,
                status="active",
                original_image_id=aid2,
                name="黑色下装",
            )
        )
        deleted_outfit = Outfit(
            user_id=uid,
            name="已删穿搭",
            deleted_at=datetime.now(UTC),
            layers=[
                OutfitLayer(item_id=iid2, z_index=1, pos_x=200, pos_y=200, width=100, height=100),
            ],
        )
        session.add(deleted_outfit)
        await session.commit()

        jobs = JobService(session, cfg)
        outfit_svc = OutfitService(session, cfg, jobs, uid)
        created = await outfit_svc.create(
            {
                "name": "日常搭配",
                "layers": [
                    {"item_id": str(iid), "pos_x": 300, "pos_y": 300, "width": 200, "height": 200},
                    {"item_id": str(iid2), "pos_x": 300, "pos_y": 700, "width": 200, "height": 200},
                ],
            }
        )
        oid = UUID(created["id"])

        # Mark initial cover job succeeded so subsequent refresh jobs are distinct.
        init_job = await session.get(Job, UUID(created["cover_job_id"]))
        init_job.status = JobStatus.SUCCEEDED
        outfit = await session.get(Outfit, oid)
        outfit.cover_status = CoverStatus.SUCCEEDED
        await session.commit()

        item_svc = ItemService(session, cfg, ImageService(cfg, storage), jobs, uid)
        deleted = await item_svc.soft_delete(iid2)
        assert deleted["affected_outfits"] == 1

        queued_jobs = (
            await session.execute(
                select(Job).where(
                    Job.user_id == uid,
                    Job.job_type == JobType.OUTFIT_COVER_RENDER,
                    Job.status == JobStatus.QUEUED,
                )
            )
        ).scalars().all()
        assert [j.target_id for j in queued_jobs] == [oid]

        await session.refresh(outfit)
        assert outfit.cover_status == CoverStatus.PENDING

        listed = await outfit_svc.list_outfits({})
        assert len(listed["items"]) == 1
        assert listed["items"][0]["item_count"] == 1

        detail = await outfit_svc.detail(oid)
        by_item = {layer["item_id"]: layer for layer in detail["layers"]}
        assert by_item[str(iid)]["missing"] is False
        assert by_item[str(iid2)]["missing"] is True
        assert by_item[str(iid2)]["item"] is None

        delete_job = queued_jobs[0]
        await run_cover(session, cfg, delete_job, {"storage_provider": storage})
        delete_job.status = JobStatus.SUCCEEDED
        await session.commit()
        assert storage.read_keys == ["test.jpg"]
        await session.refresh(outfit)
        assert outfit.cover_status == CoverStatus.SUCCEEDED

        await item_svc.restore(iid2, UUID(deleted["undo_token"]))
        restore_jobs = (
            await session.execute(
                select(Job).where(
                    Job.user_id == uid,
                    Job.job_type == JobType.OUTFIT_COVER_RENDER,
                    Job.status == JobStatus.QUEUED,
                )
            )
        ).scalars().all()
        assert [j.target_id for j in restore_jobs] == [oid]

        listed_after_restore = await outfit_svc.list_outfits({})
        assert listed_after_restore["items"][0]["item_count"] == 2

        storage.read_keys.clear()
        await run_cover(session, cfg, restore_jobs[0], {"storage_provider": storage})
        restore_jobs[0].status = JobStatus.SUCCEEDED
        await session.commit()
        assert set(storage.read_keys) == {"test.jpg", "second.jpg"}

        # Consecutive deletes coalesce into a single queued cover refresh job.
        await item_svc.soft_delete(iid)
        await item_svc.soft_delete(iid2)
        coalesced_jobs = (
            await session.execute(
                select(Job).where(
                    Job.user_id == uid,
                    Job.job_type == JobType.OUTFIT_COVER_RENDER,
                    Job.status == JobStatus.QUEUED,
                )
            )
        ).scalars().all()
        assert [j.target_id for j in coalesced_jobs] == [oid]
        assert (await outfit_svc.list_outfits({}))["items"][0]["item_count"] == 0


async def test_refresh_rotation_is_atomic_and_replay_only_revokes_one_login(db):
    from sqlalchemy import update

    from app.core.security import hash_token
    from app.models.user import RefreshToken
    from app.services.auth_service import AuthService

    sessions, cfg, uid, _ = db
    cfg.APP_SECRET_KEY = secrets.token_hex(32)
    async with sessions() as session:
        svc = AuthService(session, cfg)
        user = await session.get(User, uid)
        first = (await svc._issue(user, "browser"))["refresh_token"]
        other = (await svc._issue(user, "phone"))["refresh_token"]
        await session.commit()

    async def rotate(token):
        async with sessions() as session:
            try:
                return (await AuthService(session, cfg).refresh(token, "browser"))["refresh_token"]
            except AppError as exc:
                return exc.code

    results = await asyncio.gather(rotate(first), rotate(first))
    assert results.count("REFRESH_IN_PROGRESS") == 1
    current = next(r for r in results if r != "REFRESH_IN_PROGRESS")
    assert current.count(".") == 2
    async with sessions() as session:
        assert await session.scalar(select(func.count()).select_from(RefreshToken).where(
            RefreshToken.user_id == uid, RefreshToken.revoked_at.is_(None)
        )) == 2
        await session.execute(update(RefreshToken).where(
            RefreshToken.token_hash == hash_token(first)
        ).values(revoked_at=datetime.now(UTC) - timedelta(minutes=1)))
        await session.commit()
    assert await rotate(first) == "REFRESH_TOKEN_INVALID"
    assert await rotate(current) == "REFRESH_TOKEN_INVALID"
    assert (await rotate(other)).count(".") == 2


@pytest.mark.parametrize("inactive", ["deleted", "disabled"])
async def test_disabled_users_cannot_rotate_refresh_token(db, inactive):
    from app.services.auth_service import AuthService

    sessions, cfg, uid, _ = db
    cfg.APP_SECRET_KEY = secrets.token_hex(32)
    async with sessions() as session:
        svc = AuthService(session, cfg)
        user = await session.get(User, uid)
        token = (await svc._issue(user, "browser"))["refresh_token"]
        if inactive == "disabled":
            user.is_active = False
        else:
            user.deleted_at = datetime.now(UTC)
        await session.commit()
        with pytest.raises(AppError) as err:
            await svc.refresh(token, "browser")
        assert err.value.http_status == 401


async def test_auth_http_cookie_only_and_logout(db):
    from unittest.mock import AsyncMock

    import httpx
    from fastapi import FastAPI

    from app.api.v1 import auth
    from app.core.errors import app_error_handler
    from app.db import get_session
    from app.deps import redis_dep, settings_dep

    sessions, cfg, _, _ = db
    cfg.APP_SECRET_KEY = secrets.token_hex(32)
    app = FastAPI()
    app.include_router(auth.router, prefix="/api/v1")
    app.add_exception_handler(AppError, app_error_handler)

    async def session_dep():
        async with sessions() as session:
            yield session

    redis = AsyncMock()
    redis.incr.return_value = 1
    app.dependency_overrides[get_session] = session_dep
    app.dependency_overrides[settings_dep] = lambda: cfg
    app.dependency_overrides[redis_dep] = lambda: redis
    credentials = {"email": f"{uuid4()}@example.com", "password": secrets.token_hex(12) + "a1"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        for action in ["register", "login", "refresh"]:
            result = await client.post(
                f"/api/v1/auth/{action}", json=credentials if action != "refresh" else None
            )
            assert result.is_success, result.text
            assert "refresh_token" not in result.json() and result.json()["access_token"]
            assert "HttpOnly" in result.headers["set-cookie"]
            assert "Path=/api" in result.headers["set-cookie"]
            assert result.headers["cache-control"] == "no-store"
        token = client.cookies["refresh_token"]
        redis.incr.return_value = 61
        assert (await client.post("/api/v1/auth/refresh")).status_code == 429
        redis.incr.return_value = 1
        logout = await client.post("/api/v1/auth/logout")
        assert logout.status_code == 204 and "Max-Age=0" in logout.headers["set-cookie"]
        assert "refresh_token" not in client.cookies
        replay = await client.post("/api/v1/auth/refresh", json={"refresh_token": token})
        assert replay.status_code == 401


async def test_feedback_ownership_membership_and_legacy_rows(db):
    from app.models.ai import AIFeedback, AISuggestion, AISuggestionItem, AISuggestionOutfit
    from app.services.styling_service import StylingService

    sessions, cfg, uid, iid = db
    other, foreign_item, unrelated = uuid4(), uuid4(), uuid4()
    async with sessions() as session:
        session.add(User(id=other, email=f"{other}@example.com", password_hash="test"))
        await session.flush()
        session.add_all([
            Item(id=foreign_item, user_id=other, category_id=111),
            Item(id=unrelated, user_id=uid, category_id=111),
        ])
        await session.flush()

        def outfit(owner, item):
            row = AISuggestionOutfit(
                id=uuid4(), title="test", reason="test", display_order=1,
                items=[AISuggestionItem(item_id=item, slot="top")],
            )
            session.add(AISuggestion(
                user_id=owner, target_date=date.today(), request_context={}, provider="test",
                model_name="test", generation_mode="rule", outfits=[row],
            ))
            return row.id

        mine, theirs = outfit(uid, iid), outfit(other, foreign_item)
        await session.commit()
        svc = StylingService(session, cfg, None, None, None, uid)
        for oid, item in [(theirs, None), (mine, unrelated), (mine, foreign_item)]:
            with pytest.raises(AppError) as err:
                await svc.feedback({"suggestion_outfit_id": oid, "sentiment": "dislike",
                                    "reason_code": "item_disliked", "disliked_item_id": item})
            assert err.value.http_status == 422
        session.add_all([
            AIFeedback(user_id=uid, suggestion_outfit_id=theirs, sentiment="like"),
            AIFeedback(user_id=uid, suggestion_outfit_id=mine, sentiment="dislike", disliked_item_id=unrelated),
        ])
        await session.commit()
        await svc.feedback({"sentiment": "dislike", "suggestion_outfit_id": mine,
                            "reason_code": "item_disliked", "disliked_item_id": iid})
        signals = await svc._load_feedback_signals()
        assert set(signals["item_mult"]) == {iid}
        assert signals["item_mult"][iid] < 1


async def test_image_link_respects_item_delete_and_restore(db, tmp_path):
    from urllib.parse import parse_qs, urlsplit

    from app.api.v1.images import _serve
    from app.core.security import sign_image_url

    sessions, cfg, uid, iid = db
    cfg.STORAGE_LOCAL_ROOT = str(tmp_path)
    (tmp_path / "test.jpg").write_bytes(b"original")
    async with sessions() as session:
        item = await session.get(Item, iid)
        aid = item.original_image_id
        params = parse_qs(urlsplit(sign_image_url(cfg, aid, "original", uid, expires_in=120)).query)

        async def read():
            return await _serve(aid, "original", params["sig"][0], int(params["exp"][0]), session, cfg)

        result = await read()
        assert result.body == b"original"
        assert "private" in result.headers["cache-control"]
        assert int(result.headers["cache-control"].split("max-age=")[1].split(",")[0]) <= 120
        svc = ItemService(session, cfg, None, None, uid)
        deleted = await svc.soft_delete(iid)
        with pytest.raises(AppError) as exc:
            await read()
        assert exc.value.http_status == 404
        await svc.restore(iid, UUID(deleted["undo_token"]))
        assert (await read()).body == b"original"


async def test_tag_counts_batch_atomicity_and_restore(db):
    from app.models.item import Tag

    sessions, cfg, uid, iid = db
    second = uuid4()
    long = "长" * 20
    async with sessions() as session:
        svc = ItemService(session, cfg, None, JobService(session, cfg), uid)
        session.add(Item(id=second, user_id=uid, category_id=200, status="active", name="pants"))
        await session.commit()

        async def counts():
            return dict((await session.execute(
                select(Tag.name, Tag.usage_count).where(Tag.user_id == uid)
            )).all())

        for _ in range(2):
            row = await svc.patch(iid, {"tags": ["  通勤", "通勤", " ", long + "1", long + "2"]})
            assert {t["name"] for t in row["tags"]} == {"通勤", long}
            assert await counts() == {"通勤": 1, long: 1}

        for action in ("add_tags", "remove_tags", "delete", "update_status"):
            with pytest.raises(AppError) as err:
                await svc.batch([iid, uuid4()], action, {"tags": ["通勤", "日常"], "status": "stored"})
            assert err.value.http_status == 404
            await session.rollback()
        assert await counts() == {"通勤": 1, long: 1}
        assert (await session.get(Item, iid)).status == "active"
        await svc.batch([iid, second, iid], "add_tags", {"tags": ["通勤", "通勤"]})
        assert await counts() == {"通勤": 2, long: 1}
        await svc.batch([iid, second], "remove_tags", {"tags": [long]})
        assert await counts() == {"通勤": 2, long: 0}
        deleted = await svc.soft_delete(iid)
        assert await counts() == {"通勤": 1, long: 0}
        await svc.restore(iid, UUID(deleted["undo_token"]))
        assert await counts() == {"通勤": 2, long: 0}
        await svc.patch(second, {"tags": []})
        assert await counts() == {"通勤": 1, long: 0}


async def test_deferred_publish_and_single_claim(db, monkeypatch):
    from app.workers.handlers import segmentation

    sessions, cfg, uid, iid = db
    deliveries = []
    executions = []

    class Queue:
        async def enqueue_job(self, fn, jid, *, _job_id):
            deliveries.append((fn, jid, _job_id))
            if len(deliveries) == 1:
                raise ConnectionError("offline")

    async def recognize(session, settings, job, ctx):
        executions.append(job.id)
        await asyncio.sleep(0.03)

    queue = Queue()
    monkeypatch.setattr(segmentation, "get_settings", lambda: cfg)
    monkeypatch.setattr(segmentation, "run_attributes", recognize)
    ctx = {"session_factory": sessions, "arq": queue}
    async with sessions() as session:
        job = await JobService(session, cfg, queue).enqueue(
            user_id=uid, job_type="attribute_recognition", target_type="item", target_id=iid
        )
        job.next_dispatch_at = datetime.now(UTC) - timedelta(seconds=1)
        await session.commit()
    await asyncio.gather(segmentation.recover_jobs(ctx), segmentation.recover_jobs(ctx))
    jid = str(job.id)
    assert [d for d in deliveries if d[1] == jid] == [("dispatch_job", jid, f"job:{jid}:0")] * 2
    claims = await asyncio.gather(*(segmentation.process_job(ctx, jid) for _ in range(2)))
    assert sorted(claims) == [False, True]
    assert not await segmentation.process_job(ctx, jid)
    assert executions == [job.id]
    async with sessions() as session:
        saved = await session.get(Job, job.id)
        assert saved.status == "succeeded" and saved.attempt == 1


@pytest.mark.parametrize("state", ["processing", "queued", "retry"])
async def test_expired_jobs_and_local_cover_retry(db, monkeypatch, state):
    from app.workers.handlers import segmentation

    sessions, cfg, uid, iid = db
    cfg.JOB_MAX_ATTEMPTS = 2
    monkeypatch.setattr(segmentation, "get_settings", lambda: cfg)

    async def fail(*args):
        raise OSError("temporary storage error")

    monkeypatch.setattr(segmentation, "run_cover", fail)
    ctx = {"session_factory": sessions, "arq": None}
    async with sessions() as session:
        created = await OutfitService(session, cfg, JobService(session, cfg), uid).create(outfit_body(iid))
        jid = created["cover_job_id"]
        job = await session.get(Job, UUID(jid))
        if state != "retry":
            job.status = state
            job.created_at = job.started_at = datetime.now(UTC) - timedelta(minutes=25)
            job.next_dispatch_at = None
            await session.commit()
    if state == "retry":
        assert await segmentation.process_job({**ctx, "job_id": f"job:{jid}:0"}, jid)
        assert not await segmentation.process_job({**ctx, "job_id": f"job:{jid}:0"}, jid)
        assert await segmentation.process_job({**ctx, "job_id": f"job:{jid}:1"}, jid)
    else:
        await segmentation.recover_jobs(ctx)
    async with sessions() as session:
        job = await session.get(Job, UUID(jid))
        assert job.status == ("failed" if state == "retry" else "timeout")
        assert job.finished_at and job.error_code
        assert (await session.get(Outfit, UUID(created["id"]))).cover_status == "failed"


async def test_upload_rolls_back_all_photos_and_jobs_before_publication(db, tmp_path, monkeypatch):
    sessions, cfg, uid, _ = db
    images = ImageService(cfg, LocalFsProvider(str(tmp_path)))
    delivered = []

    class Queue:
        async def enqueue_job(self, *args, **kwargs):
            delivered.append(args)

    async with sessions() as session:
        jobs = JobService(session, cfg, Queue())
        stage = jobs.stage
        calls = 0

        async def stage_one(**kwargs):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("staging failed")
            return await stage(**kwargs)

        monkeypatch.setattr(jobs, "stage", stage_one)
        service = ItemService(session, cfg, images, jobs, uid)
        with pytest.raises(RuntimeError, match="staging failed"):
            await service.upload(
                [(sample_photo("blue"), "a.jpg"), (sample_photo("red"), "b.jpg")],
                category_ids=[100, 200],
            )

    async with sessions() as session:
        assert await session.scalar(select(func.count(Item.id)).where(Item.user_id == uid)) == 1
        assert await session.scalar(select(func.count(Job.id)).where(Job.user_id == uid)) == 0
    assert not delivered
    assert not any(p.is_file() for p in tmp_path.rglob("*"))


async def test_partial_thumbnail_write_is_cleaned_up(db, tmp_path):
    sessions, cfg, uid, _ = db

    class Storage(LocalFsProvider):
        async def put(self, key, data, content_type):
            stored = await super().put(key, data, content_type)
            if content_type == "image/webp":
                raise OSError("interrupted")
            return stored

    async with sessions() as session:
        images = ImageService(cfg, Storage(str(tmp_path)))
        svc = ItemService(session, cfg, images, JobService(session, cfg), uid)
        with pytest.raises(OSError, match="interrupted"):
            await svc.upload([(sample_photo(), "a.jpg")], category_ids=[100])
        assert not any(p.is_file() for p in tmp_path.rglob("*"))


async def test_concurrent_resegment_reserves_quota_once(db):
    sessions, cfg, uid, iid = db
    cfg.SEGMENTATION_PROVIDER = "image_gen"
    cfg.IMAGE_GEN_ENABLED = True
    reservations = []

    class Quota:
        async def eval(self, script, numkeys, key, amount, limit, ttl):
            reservations.append((key, amount))
            return 1

    async def request():
        async with sessions() as session:
            svc = ItemService(session, cfg, None, JobService(session, cfg), uid, redis=Quota())
            return await svc.resegment(iid, allow_cloud=True)

    first, duplicate = await asyncio.gather(request(), request())
    assert first["job_id"] == duplicate["job_id"]
    assert len(reservations) == 1 and reservations[0][1] == 1


async def test_provider_timeout_finishes_segmentation_without_resubmission(db, monkeypatch):
    from app.providers.segmentation.base import SegmentationTimeout
    from app.workers.handlers import segmentation

    sessions, cfg, uid, iid = db

    async def timeout(*args):
        raise SegmentationTimeout()

    monkeypatch.setattr(segmentation, "get_settings", lambda: cfg)
    monkeypatch.setattr(segmentation, "run_segmentation", timeout)
    async with sessions() as session:
        item = await session.get(Item, iid)
        item.status = "processing"
        item.segmentation_status = "pending"
        job = await JobService(session, cfg).enqueue(
            user_id=uid, job_type="segmentation", target_type="item", target_id=iid
        )

    ctx = {"session_factory": sessions}
    assert await segmentation.process_job(ctx, str(job.id))
    assert not await segmentation.process_job(ctx, str(job.id))
    async with sessions() as session:
        saved = await session.get(Job, job.id)
        assert saved.status == "timeout" and saved.error_code == "SEGMENTATION_TIMEOUT"
        assert saved.attempt == 1
        item = await session.get(Item, iid)
        assert item.segmentation_status == "failed" and item.status == "review_failed"


async def test_clear_user_data_wipes_all_records_preserves_account_portrait_and_isolates_other_users(
    db, tmp_path
):
    from app.models.ai import AIFeedback, AISuggestion, AISuggestionItem, AISuggestionOutfit
    from app.models.assistant import (
        AssistantDailySuggestion,
        AssistantMessage,
        AssistantSession,
        WardrobeNote,
    )
    from app.models.item import ItemTag, Tag
    from app.models.outfit import OutfitLayer
    from app.models.user import RefreshToken
    from app.models.wear_log import WearLog, WearLogItem
    from app.services.user_data_service import UserDataService

    sessions, cfg, uid, iid = db
    other_uid = uuid4()
    storage = LocalFsProvider(str(tmp_path))
    images = ImageService(cfg, storage)

    async def put_asset(session, owner_id: UUID, kind: str, name: str) -> ImageAsset:
        asset_id = uuid4()
        orig_key = f"{owner_id}/{name}_orig.jpg"
        thumb_key = f"{owner_id}/{name}_200.webp"
        await storage.put(orig_key, b"orig-bytes", "image/jpeg")
        await storage.put(thumb_key, b"thumb-bytes", "image/webp")
        asset = ImageAsset(
            id=asset_id,
            user_id=owner_id,
            kind=kind,
            storage_key=orig_key,
            mime_type="image/jpeg",
            width=100,
            height=100,
            file_size=10,
            variants={"200": {"key": thumb_key, "w": 100, "h": 100, "size": 11}},
        )
        session.add(asset)
        await session.flush()
        return asset

    async with sessions() as session:
        # Update fixture User A profile + settings + active portrait + refresh token + every data table populated
        portrait = await put_asset(session, uid, "portrait", "portrait")
        old_portrait = await put_asset(session, uid, "portrait", "old_portrait")
        old_portrait.deleted_at = datetime.now(UTC)

        profile = await session.get(UserProfile, uid)
        profile.nickname = "阿明"
        profile.portrait_image_id = portrait.id
        profile.city_name = "上海"
        profile.onboarding_completed = True

        user_settings = await session.get(UserSettings, uid)
        user_settings.theme_mode = "light"
        user_settings.ai_enabled = True

        refresh_token = RefreshToken(
            id=uuid4(),
            user_id=uid,
            token_hash=f"hash-{uuid4()}",
            expires_at=datetime.now(UTC) + timedelta(days=7),
        )
        session.add(refresh_token)

        cutout = await put_asset(session, uid, "cutout", "item_cutout")
        cover = await put_asset(session, uid, "outfit_cover", "outfit_cover")
        render_img = await put_asset(session, uid, "outfit_ai_render", "render")
        attach_img = await put_asset(session, uid, "assistant_attachment", "attach")

        item = await session.get(Item, iid)
        item.cutout_image_id = cutout.id

        tag = Tag(id=uuid4(), user_id=uid, name="通勤", usage_count=1)
        session.add(tag)
        await session.flush()
        session.add(ItemTag(item_id=iid, tag_id=tag.id))

        outfit = Outfit(
            id=uuid4(),
            user_id=uid,
            name="周一穿搭",
            cover_image_id=cover.id,
            cover_status="succeeded",
        )
        session.add(outfit)
        await session.flush()
        session.add(
            OutfitLayer(
                id=uuid4(),
                outfit_id=outfit.id,
                item_id=iid,
                z_index=1,
                pos_x=100,
                pos_y=100,
                width=200,
                height=200,
            )
        )
        render = OutfitRender(
            id=uuid4(),
            user_id=uid,
            outfit_id=outfit.id,
            mode="flatlay",
            status="succeeded",
            image_asset_id=render_img.id,
        )
        session.add(render)
        await session.flush()
        outfit.featured_render_id = render.id

        wear_log = WearLog(
            id=uuid4(),
            user_id=uid,
            worn_date=date(2026, 12, 28),
            log_type="actual",
            outfit_id=outfit.id,
        )
        session.add(wear_log)
        await session.flush()
        session.add(WearLogItem(wear_log_id=wear_log.id, item_id=iid, slot="top"))

        suggestion = AISuggestion(
            id=uuid4(),
            user_id=uid,
            target_date=date(2026, 12, 28),
            request_context={"occasion": "commute"},
            candidate_item_ids=[iid],
            provider="rule",
            model_name="rule",
            generation_mode="rule",
            status="succeeded",
        )
        session.add(suggestion)
        await session.flush()
        sug_outfit = AISuggestionOutfit(
            id=uuid4(),
            suggestion_id=suggestion.id,
            title="推荐一",
            reason="清爽",
            display_order=1,
            adopted_outfit_id=outfit.id,
        )
        session.add(sug_outfit)
        await session.flush()
        session.add(AISuggestionItem(suggestion_outfit_id=sug_outfit.id, item_id=iid, slot="top"))
        session.add(
            AIFeedback(
                id=uuid4(),
                user_id=uid,
                suggestion_outfit_id=sug_outfit.id,
                sentiment="dislike",
                disliked_item_id=iid,
            )
        )

        note = WardrobeNote(id=uuid4(), user_id=uid, content="偏爱宽松剪裁", source="manual")
        chat = AssistantSession(id=uuid4(), user_id=uid, title="测试对话", message_count=1)
        session.add_all([note, chat])
        await session.flush()
        session.add(
            AssistantMessage(
                id=uuid4(),
                session_id=chat.id,
                user_id=uid,
                role="user",
                content="今天穿什么？",
                focused_item_ids=[iid],
                attachment_image_id=attach_img.id,
            )
        )
        session.add(
            AssistantDailySuggestion(
                id=uuid4(),
                user_id=uid,
                target_date=date(2026, 12, 28),
                generation_mode="ai",
                quick_prompts=[{"tag": "TODAY", "title": "今天穿什么", "text": "帮我推荐"}],
            )
        )
        session.add(
            Job(
                id=uuid4(),
                user_id=uid,
                job_type="segmentation",
                status="queued",
                target_type="item",
                target_id=iid,
            )
        )

        # Populate User B to verify strict cross-user isolation
        session.add(User(id=other_uid, email=f"{other_uid}@example.com", password_hash="test"))
        await session.flush()
        other_asset = await put_asset(session, other_uid, "original", "other_item")
        other_item = Item(
            id=uuid4(),
            user_id=other_uid,
            name="B 的外套",
            category_id=111,
            status="active",
            original_image_id=other_asset.id,
            segmentation_status="succeeded",
        )
        other_note = WardrobeNote(id=uuid4(), user_id=other_uid, content="B 的笔记", source="manual")
        other_tag = Tag(id=uuid4(), user_id=other_uid, name="休闲", usage_count=1)
        session.add_all([other_item, other_note, other_tag])
        await session.flush()
        session.add(ItemTag(item_id=other_item.id, tag_id=other_tag.id))
        await session.commit()

        portrait_key = portrait.storage_key
        portrait_thumb = portrait.variants["200"]["key"]
        wiped_keys = [
            old_portrait.storage_key,
            cutout.storage_key,
            cover.storage_key,
            render_img.storage_key,
            attach_img.storage_key,
            attach_img.variants["200"]["key"],
        ]
        other_key = other_asset.storage_key

    async with sessions() as session:
        result = await UserDataService(session, images, uid).clear_user_data()

    assert result["ok"] is True
    assert result["deleted"]["items"] == 1
    assert result["deleted"]["outfits"] == 1
    assert result["deleted"]["wear_logs"] == 1
    assert result["deleted"]["notes"] == 1
    assert result["deleted"]["assistant_sessions"] == 1
    # 1 fixture original + 1 old_portrait + cutout + cover + render + attach = 6 (active portrait kept!)
    assert result["deleted"]["images"] == 6

    # Verify storage cleanup & portrait/other-user preservation on disk
    assert await storage.exists(portrait_key)
    assert await storage.exists(portrait_thumb)
    assert await storage.exists(other_key)
    for key in wiped_keys:
        assert not await storage.exists(key)

    async with sessions() as session:
        # Every user data table for User A is empty
        for model in (
            Item,
            Tag,
            Outfit,
            OutfitRender,
            WearLog,
            AISuggestion,
            AIFeedback,
            WardrobeNote,
            AssistantSession,
            AssistantMessage,
            AssistantDailySuggestion,
            Job,
        ):
            cnt = await session.scalar(select(func.count()).select_from(model).where(model.user_id == uid))
            assert cnt == 0, f"{model.__name__} not empty"

        # The module shares a database. Check the actual parent IDs from this fixture.
        for model, condition in (
            (ItemTag, ItemTag.item_id == iid),
            (OutfitLayer, OutfitLayer.outfit_id == outfit.id),
            (WearLogItem, WearLogItem.wear_log_id == wear_log.id),
            (AISuggestionOutfit, AISuggestionOutfit.suggestion_id == suggestion.id),
            (AISuggestionItem, AISuggestionItem.suggestion_outfit_id == sug_outfit.id),
        ):
            assert await session.scalar(select(func.count()).select_from(model).where(condition)) == 0
        assert await session.scalar(
            select(ItemTag.tag_id).where(ItemTag.item_id == other_item.id)
        ) == other_tag.id

        # Active portrait ImageAsset, User, UserProfile, UserSettings, RefreshToken preserved for User A
        remaining_assets = list(
            (await session.execute(select(ImageAsset).where(ImageAsset.user_id == uid))).scalars().all()
        )
        assert [a.id for a in remaining_assets] == [portrait.id]
        saved_profile = await session.get(UserProfile, uid)
        assert saved_profile is not None
        assert saved_profile.nickname == "阿明"
        assert saved_profile.portrait_image_id == portrait.id
        assert saved_profile.city_name == "上海"
        saved_settings = await session.get(UserSettings, uid)
        assert saved_settings is not None and saved_settings.theme_mode == "light"
        assert (
            await session.scalar(
                select(func.count()).select_from(RefreshToken).where(RefreshToken.user_id == uid)
            )
            == 1
        )

        # User B is untouched
        assert (
            await session.scalar(select(func.count()).select_from(Item).where(Item.user_id == other_uid))
            == 1
        )
        assert (
            await session.scalar(
                select(func.count()).select_from(WardrobeNote).where(WardrobeNote.user_id == other_uid)
            )
            == 1
        )

        # Idempotent second call succeeds with zero deletions
        second = await UserDataService(session, images, uid).clear_user_data()
        assert second == {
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


async def test_wear_log_update_syncs_items_and_detaches_outfit(db):
    from app.models.outfit import OutfitLayer
    from app.services.wear_log_service import WearLogService

    sessions, cfg, uid, iid = db
    pants_id = uuid4()
    shoes_id = uuid4()
    async with sessions() as session:
        session.add_all(
            [
                Item(id=pants_id, user_id=uid, category_id=211, status="active", name="工装裤"),
                Item(id=shoes_id, user_id=uid, category_id=511, status="active", name="德训鞋"),
            ]
        )
        outfit = Outfit(
            user_id=uid,
            name="通勤基础",
            layers=[
                OutfitLayer(item_id=iid, z_index=0, pos_x=0, pos_y=0, width=100, height=100),
                OutfitLayer(item_id=pants_id, z_index=1, pos_x=0, pos_y=0, width=100, height=100),
            ],
        )
        session.add(outfit)
        await session.commit()

        svc = WearLogService(session, cfg, None, uid)
        earlier = await svc.create({"worn_date": "2020-06-10", "log_type": "actual", "outfit_id": str(outfit.id)})
        latest = await svc.create({"worn_date": "2020-06-12", "log_type": "actual", "outfit_id": str(outfit.id)})
        assert (outfit.wear_count, outfit.last_worn_at) == (2, date(2020, 6, 12))

        # No-op edit keeps outfit link intact and succeeds without duplicate error
        noop = await svc.update(UUID(latest["id"]), {"item_ids": [str(pants_id), str(iid)]})
        assert noop["outfit_id"] == str(outfit.id)

        # Replacing pants with shoes detaches outfit_id and updates every affected item + outfit
        edited = await svc.update(UUID(latest["id"]), {"item_ids": [str(iid), str(shoes_id)]})
        assert edited["outfit_id"] is None
        assert {it["id"] for it in edited["items"]} == {str(iid), str(shoes_id)}

        top_item = await session.get(Item, iid)
        pants_item = await session.get(Item, pants_id)
        shoes_item = await session.get(Item, shoes_id)
        assert (top_item.wear_count, top_item.last_worn_at) == (2, date(2020, 6, 12))
        assert (pants_item.wear_count, pants_item.last_worn_at) == (1, date(2020, 6, 10))
        assert (shoes_item.wear_count, shoes_item.last_worn_at) == (1, date(2020, 6, 12))
        assert (outfit.wear_count, outfit.last_worn_at) == (1, date(2020, 6, 10))
        assert len(outfit.layers) == 2

        # Duplicate check against another actual log on the same day still triggers unless forced
        second_same_day = await svc.create({"worn_date": "2020-06-12", "log_type": "actual", "item_ids": [str(pants_id)]})
        with pytest.raises(AppError) as dup:
            await svc.update(UUID(second_same_day["id"]), {"item_ids": [str(iid), str(shoes_id)]})
        assert dup.value.code == "DUPLICATE_WEAR_LOG"

        # Editing a planned log never changes actual counts
        assert (pants_item.wear_count, pants_item.last_worn_at) == (2, date(2020, 6, 12))
        plan = await svc.create({"worn_date": "2020-06-20", "log_type": "planned", "item_ids": [str(iid)]})
        await svc.update(UUID(plan["id"]), {"item_ids": [str(iid), str(pants_id)]})
        assert (pants_item.wear_count, pants_item.last_worn_at) == (2, date(2020, 6, 12))

        # Cleanup check: suggestions/calendar brief exposes slot
        cal = await svc.calendar(date(2020, 6, 12), date(2020, 6, 12))
        edited_brief = next(l for l in cal["days"][0]["logs"] if l["id"] == latest["id"])
        assert {it["slot"] for it in edited_brief["items"]} == {"top", "shoes"}
        assert earlier["id"] != latest["id"]
