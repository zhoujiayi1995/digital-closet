from __future__ import annotations

import json
from collections.abc import AsyncIterator
from datetime import date
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from app.config import Settings
from app.domain.categories import CATEGORY_BY_CODE
from app.providers.styling.base import StylingProvider, StylingRequest, ToolsUnsupportedError
from app.providers.styling.openai_compatible import OpenAICompatibleProvider
from app.services.assistant_service import (
    AliasRegistry,
    AssistantService,
    ClosetActionsStreamSplitter,
    _derive_session_title,
    _format_session_preview,
    _strip_markdown_plain,
)
from app.services.styling_service import StylingService
from app.services.wardrobe_note_service import WardrobeNoteService


def _make_settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "STYLING_ENABLED": True,
        "STYLING_API_KEY": "sk-test-key",
        "STYLING_MODEL": "deepseek-flash",
        "ASSISTANT_ENABLED": True,
    }
    base.update(overrides)
    return Settings(**base)


def _item(
    name: str,
    cat_code: str,
    *,
    color: str = "navy",
    material: str = "wool",
    warmth: int = 3,
    status: str = "active",
    wear_count: int = 2,
    note: str | None = None,
):
    return SimpleNamespace(
        id=uuid4(),
        user_id=uuid4(),
        name=name,
        status=status,
        category_id=CATEGORY_BY_CODE[cat_code].id,
        primary_color=color,
        secondary_color=None,
        material=material,
        warmth_level=warmth,
        seasons=["spring", "autumn"],
        occasions=["commute"],
        brand="Uniqlo",
        purchase_price=None,
        purchase_currency="CNY",
        purchase_date=None,
        wear_count=wear_count,
        last_worn_at=date(2026, 12, 10) if wear_count else None,
        tags=[SimpleNamespace(id=uuid4(), name="简约")],
        note=note,
        cutout_image=None,
        original_image=None,
        segmentation_status="succeeded",
        created_at=None,
        deleted_at=None,
    )


def test_stream_splitter_handles_char_by_char_fence_without_leaking_json():
    full = (
        "今天 14°C 偏凉，建议用藏青西装[[i01]]配黑色西裤[[i02]]。\n\n"
        "```closet-actions\n"
        '{"outfits":[{"title":"利落通勤","item_ids":["i01","i02"],"occasions":["commute"],"reason":"配色克制"}],"note_proposals":[]}\n'
        "```"
    )
    splitter = ClosetActionsStreamSplitter()
    streamed = []
    for ch in full:
        out = splitter.feed(ch)
        if out:
            streamed.append(out)
    visible, actions = splitter.finish()
    emitted = "".join(streamed)

    assert "closet-actions" not in emitted
    assert '"outfits"' not in emitted
    assert "藏青西装[[i01]]" in visible
    assert actions is not None
    assert len(actions["outfits"]) == 1
    assert actions["outfits"][0]["item_ids"] == ["i01", "i02"]


def test_stream_splitter_preserves_inline_code_and_regular_code_fences():
    text = "这件是 `羊毛` 材质，洗护建议：\n```text\n冷水手洗\n```\n记得平铺晾干。"
    splitter = ClosetActionsStreamSplitter()
    chunks = [text[i : i + 3] for i in range(0, len(text), 3)]
    out = "".join(splitter.feed(c) for c in chunks)
    visible, actions = splitter.finish()
    assert actions is None
    assert "`羊毛`" in out
    assert "冷水手洗" in visible
    assert visible == text


def test_alias_registry_stable_and_case_insensitive():
    reg = AliasRegistry()
    a = _item("白衬衫", "shirt_casual", color="white")
    b = _item("黑裤子", "trousers_suit", color="black")
    assert reg.register(a) == "i01"
    assert reg.register(a) == "i01"
    assert reg.register(b) == "i02"
    assert reg.resolve("I01") is a
    assert reg.resolve("i02") is b
    assert reg.resolve("i99") is None


@pytest.mark.asyncio
async def test_validate_and_ground_strips_hallucinations_and_validates_slots():
    svc = AssistantService(
        session=None,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=None,  # type: ignore[arg-type]
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=uuid4(),
    )
    reg = AliasRegistry()
    top = _item("白衬衫", "shirt_casual", color="white")
    bottom1 = _item("藏青西裤", "trousers_suit", color="navy")
    bottom2 = _item("灰牛仔裤", "jeans", color="gray")
    reg.register_many([top, bottom1, bottom2])

    raw_visible = "建议白衬衫[[i01]]搭藏青西裤[[i02]]，不要穿不存在的外套[[i99]]。"
    actions_data = {
        "outfits": [
            # Valid outfit
            {"title": "极简通勤", "item_ids": ["i01", "i02"], "occasions": ["commute"], "reason": "简洁"},
            # Invalid: hallucinated alias
            {"title": "幻觉组合", "item_ids": ["i01", "i99"], "occasions": ["commute"], "reason": "坏"},
            # Invalid: slot conflict (two bottoms)
            {"title": "两条裤子", "item_ids": ["i01", "i02", "i03"], "occasions": ["commute"], "reason": "冲突"},
        ],
        "note_proposals": [
            # Duplicate of existing note
            {"content": "工作日通勤避免露肩"},
            # Fresh proposal
            {"content": "九分直筒裤最显腿长"},
        ],
    }
    existing_notes = [{"content": "工作日通勤避免露肩装"}]

    clean, payload = await svc._validate_and_ground(
        raw_visible=raw_visible,
        actions_data=actions_data,
        registry=reg,
        existing_notes=existing_notes,
    )

    assert "i99" not in clean
    assert f"[[item:{top.id}]]" in clean
    assert f"[[item:{bottom1.id}]]" in clean
    assert payload["referenced_item_ids"] == [str(top.id), str(bottom1.id)]
    assert len(payload["suggested_outfits"]) == 1
    assert payload["suggested_outfits"][0]["title"] == "极简通勤"
    assert payload["suggested_outfits"][0]["item_ids"] == [str(top.id), str(bottom1.id)]
    assert len(payload["note_proposals"]) == 1
    assert payload["note_proposals"][0]["content"] == "九分直筒裤最显腿长"
    assert payload["note_proposals"][0]["status"] == "pending"


def test_styling_prompt_includes_personal_notes_and_invalidates_cache_key():
    settings = _make_settings()
    provider = OpenAICompatibleProvider(settings)
    req = StylingRequest(
        candidates=[
            {
                "alias": "i01",
                "name": "白衬衫",
                "slot": "top",
                "category_name": "衬衫",
                "primary_color": "白",
            }
        ],
        weather={},
        occasion="通勤",
        must_include_ids=[],
        style_hints=["简约"],
        count=2,
        personal_notes=[
            {"content": "上班避免吊带和露肩"}
        ],
    )
    prompt = provider._build_user_prompt(req)
    assert "用户个人穿搭笔记" in prompt
    assert "- 上班避免吊带和露肩" in prompt

    svc = StylingService(
        session=None,  # type: ignore[arg-type]
        settings=settings,
        provider=provider,
        weather=None,  # type: ignore[arg-type]
        jobs=None,  # type: ignore[arg-type]
        user_id=uuid4(),
    )
    fp1 = WardrobeNoteService.fingerprint(req.personal_notes)
    fp2 = WardrobeNoteService.fingerprint([])
    assert fp1 != fp2
    k1 = svc._cache_key(date(2026, 12, 24), "commute", [], set(), None, None, 3, notes_fp=fp1)
    k2 = svc._cache_key(date(2026, 12, 24), "commute", [], set(), None, None, 3, notes_fp=fp2)
    assert k1 != k2


def test_derive_session_title():
    assert _derive_session_title("请问下周去上海出差3天怎么打包？", [], False) == "下周去上海出差3天怎么打包"
    assert _derive_session_title("", ["藏青西装"], False) == "关于藏青西装的搭配"
    assert _derive_session_title("", [], True) == "参考图穿搭参谋"
    assert _derive_session_title("### **北京今天**零下十四度穿什么？", [], False) == "北京今天零下十四度穿什么"


def test_format_session_preview_strips_markdown_without_corrupting_plain_text():
    raw = "**先看今晚实际情况**：北京今天阴，-9.5℃～-0.9℃，体感最低 -14.7℃，阵风 22.7km/h。"
    assert _format_session_preview(raw) == "先看今晚实际情况：北京今天阴，-9.5℃～-0.9℃，体感最低 -14.7℃，阵风 22.7km/h。"

    rich = (
        "### 一、今晚穿搭方案\n\n"
        "> 注意防风，室内外温差大\n\n"
        "- **外套**：`黑色皮夹克`[[item:11111111-1111-1111-1111-111111111111]]\n"
        "- *围巾*：[蓝色羊毛围巾](https://example.com)[[i02]]（~~旧款~~）\n"
        "---\n"
        "| 部位 | 保暖 |\n"
        "| --- | --- |\n"
        "| 外套 | 暖3 |\n"
    )
    assert (
        _strip_markdown_plain(rich)
        == "一、今晚穿搭方案 注意防风，室内外温差大 外套：黑色皮夹克 围巾：蓝色羊毛围巾（旧款） 部位 保暖 外套 暖3"
    )
    assert len(_format_session_preview(rich, max_len=30)) <= 30

    # Preserves math asterisks, snake_case identifiers, temperature ranges, and hashtags
    assert _strip_markdown_plain("温差 10~15℃，3 * 4 次，款式 my_coat_01，#OOTD") == "温差 10~15℃，3 * 4 次，款式 my_coat_01，#OOTD"
    # Strips unclosed bold/code/strike markers cleanly (e.g. truncated text)
    assert _strip_markdown_plain("**先看今晚实际情况**：北京今天阴，**注意保暖") == "先看今晚实际情况：北京今天阴，注意保暖"
    assert _strip_markdown_plain("建议穿 `羊绒衫 和 ~~旧款") == "建议穿 羊绒衫 和 旧款"


@pytest.mark.asyncio
async def test_list_sessions_returns_plain_text_preview():
    sid = uuid4()
    session_row = SimpleNamespace(
        id=sid,
        title="今天北京体感零下十四度",
        message_count=2,
        last_message_at=None,
        created_at=None,
    )
    msg_rows = [
        SimpleNamespace(session_id=sid, content="---"),
        SimpleNamespace(
            session_id=sid,
            content="**先看今晚实际情况**：北京今天阴，-9.5℃～-0.9℃，建议穿黑色皮夹克[[item:11111111-1111-1111-1111-111111111111]]。",
        ),
    ]

    class _FakeScalarResult:
        def __init__(self, items):
            self._items = items

        def scalars(self):
            return self

        def all(self):
            return self._items

    class _FakeListSession:
        def __init__(self):
            self.calls = 0

        async def execute(self, stmt):
            self.calls += 1
            return _FakeScalarResult([session_row] if self.calls == 1 else msg_rows)

    svc = AssistantService(
        session=_FakeListSession(),  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=None,  # type: ignore[arg-type]
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=uuid4(),
    )
    res = await svc.list_sessions()
    assert len(res["items"]) == 1
    assert res["items"][0]["preview"] == "先看今晚实际情况：北京今天阴，-9.5℃～-0.9℃，建议穿黑色皮夹克。"


class _FakeSession:
    def __init__(self) -> None:
        self.added: list = []

    def add(self, obj) -> None:
        self.added.append(obj)

    async def commit(self) -> None:
        pass

    async def get(self, model, pk):
        return None


class _ToolThenAnswerProvider(StylingProvider):
    name = "fake"

    def __init__(self, *, reject_tools: bool = False) -> None:
        self.reject_tools = reject_tools
        self.calls: list[dict] = []

    async def chat_stream(
        self,
        messages: list[dict],
        *,
        tools: list[dict] | None = None,
        use_vision: bool = False,
        temperature: float = 0.6,
        timeout_seconds: float | None = None,
    ) -> AsyncIterator[dict]:
        self.calls.append({"messages": list(messages), "has_tools": bool(tools), "use_vision": use_vision})
        if self.reject_tools and tools:
            raise ToolsUnsupportedError("tools not supported")
        if tools and len(self.calls) == 1:
            yield {
                "type": "tool_calls",
                "tool_calls": [
                    {
                        "id": "call_1",
                        "type": "function",
                        "function": {"name": "get_weather", "arguments": '{"city":"上海","days":3}'},
                    }
                ],
            }
            yield {"type": "usage", "model_name": "fake-model", "prompt_tokens": 50, "completion_tokens": 10}
            return
        reply = (
            "上海未来三天偏凉，建议穿白衬衫[[i01]]配藏青西裤[[i02]]。\n"
            '```closet-actions\n{"outfits":[{"title":"上海出差套","item_ids":["i01","i02"],"occasions":["commute"],"reason":"轻便保暖"}],"note_proposals":[]}\n```'
        )
        for i in range(0, len(reply), 7):
            yield {"type": "delta", "text": reply[i : i + 7]}
        yield {"type": "usage", "model_name": "fake-model", "prompt_tokens": 100, "completion_tokens": 40}


def _parse_sse(events: list[str]) -> list[tuple[str, dict]]:
    out = []
    for raw in events:
        ev = ""
        data = ""
        for line in raw.strip().splitlines():
            if line.startswith("event:"):
                ev = line[6:].strip()
            elif line.startswith("data:"):
                data = line[5:].strip()
        if ev and data:
            out.append((ev, json.loads(data)))
    return out


@pytest.mark.asyncio
async def test_stream_reply_executes_tool_and_emits_grounded_cards(monkeypatch):
    top = _item("白衬衫", "shirt_casual", color="white")
    bottom = _item("藏青西裤", "trousers_suit", color="navy")
    fake_db = _FakeSession()
    provider = _ToolThenAnswerProvider(reject_tools=False)
    user_id = uuid4()
    svc = AssistantService(
        session=fake_db,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=provider,
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=user_id,
    )

    async def _fake_catalog():
        return [top, bottom]

    async def _fake_history(sid, *, exclude_id):
        return []

    async def _fake_display(ids):
        return {it.id: it for it in (top, bottom) if it.id in ids}

    async def _fake_tool(name, args, profile, registry):
        assert name == "get_weather"
        assert args["city"] == "上海"
        return {"city": "上海", "days": [{"date": "2026-12-25", "apparent_min": 8, "apparent_max": 14}]}

    async def _fake_notes(self, limit=None):
        return []

    monkeypatch.setattr(svc, "_load_catalog_items", _fake_catalog)
    monkeypatch.setattr(svc, "_load_recent_history", _fake_history)
    monkeypatch.setattr(svc, "_load_display_items", _fake_display)
    monkeypatch.setattr(svc, "_execute_tool", _fake_tool)
    monkeypatch.setattr(WardrobeNoteService, "notes_for_prompt", _fake_notes)

    chat_session = SimpleNamespace(id=uuid4(), title="新对话", message_count=0, last_message_at=None)
    raw_events = [
        chunk
        async for chunk in svc.stream_reply(
            {"session": chat_session, "content": "去上海出差3天穿什么？", "focused_ids": [], "attachment_asset": None}
        )
    ]
    parsed = _parse_sse(raw_events)
    event_names = [e for e, _ in parsed]

    assert "aliases" in event_names
    assert "tool" in event_names
    assert "delta" in event_names
    assert "cards" in event_names
    assert event_names[-1] == "done"

    cards_ev = next(d for e, d in parsed if e == "cards")
    assert len(cards_ev["referenced_items"]) == 2
    assert len(cards_ev["suggested_outfits"]) == 1
    assert cards_ev["suggested_outfits"][0]["title"] == "上海出差套"
    assert len(cards_ev["suggested_outfits"][0]["suggested_layers"]) == 2
    assert "closet-actions" not in cards_ev["clean_content"]


@pytest.mark.asyncio
async def test_stream_reply_falls_back_cleanly_when_tools_unsupported(monkeypatch):
    top = _item("白衬衫", "shirt_casual", color="white")
    bottom = _item("藏青西裤", "trousers_suit", color="navy")
    fake_db = _FakeSession()
    provider = _ToolThenAnswerProvider(reject_tools=True)
    svc = AssistantService(
        session=fake_db,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=provider,
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=uuid4(),
    )

    async def _fake_catalog():
        return [top, bottom]

    async def _fake_history(sid, *, exclude_id):
        return []

    async def _fake_display(ids):
        return {it.id: it for it in (top, bottom) if it.id in ids}

    async def _fake_prefetch(content, profile, registry):
        return "## 自动预取上下文\n- 本地 15°C", [{"name": "get_weather", "label": "已获取常驻城市近期天气", "ok": True}]

    async def _fake_notes(self, limit=None):
        return []

    monkeypatch.setattr(svc, "_load_catalog_items", _fake_catalog)
    monkeypatch.setattr(svc, "_load_recent_history", _fake_history)
    monkeypatch.setattr(svc, "_load_display_items", _fake_display)
    monkeypatch.setattr(svc, "_prefetch_fallback_context", _fake_prefetch)
    monkeypatch.setattr(WardrobeNoteService, "notes_for_prompt", _fake_notes)

    chat_session = SimpleNamespace(id=uuid4(), title="新对话", message_count=0, last_message_at=None)
    raw_events = [
        chunk
        async for chunk in svc.stream_reply(
            {"session": chat_session, "content": "今天穿什么", "focused_ids": [], "attachment_asset": None}
        )
    ]
    parsed = _parse_sse(raw_events)
    assert len(provider.calls) == 2
    assert provider.calls[0]["has_tools"] is True
    assert provider.calls[1]["has_tools"] is False
    assert any(e == "done" for e, _ in parsed)
    assert not any(e == "error" for e, _ in parsed)


class _FakeRedis:
    def __init__(self, data: dict[str, str]) -> None:
        self.data = data

    async def mget(self, keys: list[str]) -> list[str | None]:
        return [self.data.get(k) for k in keys]


@pytest.mark.asyncio
async def test_ai_quota_endpoint_reads_redis_without_incrementing_and_clamps():
    from app.api.v1.users import ai_quota
    from app.core.rate_limit import RateLimiter

    uid = uuid4()
    now = 1_766_560_000
    bucket = now // 86400
    redis = _FakeRedis(
        {
            f"rl:imggen_day:{uid}:{bucket}": "12",
            f"rl:chat_day:{uid}:{bucket}": "205",  # exceeds limit 200 -> clamped to 200
        }
    )

    pairs, reset_epoch = await RateLimiter(redis).peek_many(  # type: ignore[arg-type]
        [(f"imggen_day:{uid}", 100), (f"chat_day:{uid}", 200)],
        86400,
        now=now,
    )
    assert pairs == [(12, 88), (200, 0)]
    assert reset_epoch == (bucket + 1) * 86400

    # Endpoint smoke test with current time bucket
    import time

    cur_bucket = int(time.time()) // 86400
    live_redis = _FakeRedis(
        {
            f"rl:imggen_day:{uid}:{cur_bucket}": "5",
            f"rl:chat_day:{uid}:{cur_bucket}": "17",
        }
    )
    settings = _make_settings(IMAGE_GEN_API_KEY="", STYLING_API_KEY="sk-live")
    fake_db = _FakeSession()
    user = SimpleNamespace(id=uid)
    res = await ai_quota(user=user, session=fake_db, settings=settings, redis=live_redis)  # type: ignore[arg-type]
    assert [q["key"] for q in res["quotas"]] == ["image_gen", "chat"]
    by_key = {q["key"]: q for q in res["quotas"]}
    assert by_key["image_gen"]["limit"] == 100
    assert by_key["image_gen"]["used"] == 5
    assert by_key["image_gen"]["remaining"] == 95
    assert by_key["image_gen"]["configured"] is False
    assert by_key["chat"]["limit"] == 200
    assert by_key["chat"]["used"] == 17
    assert by_key["chat"]["remaining"] == 183
    assert by_key["chat"]["configured"] is True
    assert res["reset_in_seconds"] > 0

