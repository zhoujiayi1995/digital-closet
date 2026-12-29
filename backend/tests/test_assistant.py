from __future__ import annotations

import json
from collections.abc import AsyncIterator
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.config import Settings
from app.core.markdown_plain import format_session_preview, markdown_to_plain_text
from app.domain.categories import CATEGORY_BY_CODE
from app.providers.styling.base import StylingProvider, StylingRequest, ToolsUnsupportedError
from app.providers.styling.openai_compatible import SYSTEM_PROMPT as STYLING_SYSTEM_PROMPT
from app.providers.styling.openai_compatible import OpenAICompatibleProvider
from app.services.assistant_service import (
    ASSISTANT_SYSTEM_PROMPT,
    ASSISTANT_TOOLS,
    AliasRegistry,
    AssistantService,
    _derive_session_title,
    _parse_tool_args,
    sanitize_advisor_visible,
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


def test_parse_advisor_document_reads_json_and_fenced_json():
    from app.services.assistant_body import parse_advisor_document

    raw = {
        "blocks": [
            {
                "type": "paragraph",
                "spans": [
                    {"type": "text", "text": "建议穿"},
                    {"type": "item", "alias": "i01"},
                ],
            }
        ],
        "outfits": [],
        "note_proposals": [],
    }
    parsed = parse_advisor_document(json.dumps(raw, ensure_ascii=False))
    assert parsed is not None
    assert parsed["blocks"][0]["spans"][1]["alias"] == "i01"

    fenced = "```json\n" + json.dumps(raw, ensure_ascii=False) + "\n```"
    assert parse_advisor_document(fenced)["blocks"][0]["type"] == "paragraph"
    assert parse_advisor_document("这不是结构化正文") is None


def test_ground_advisor_document_resolves_aliases_and_keeps_ids_out_of_plain_text():
    from app.services.assistant_body import ground_advisor_document

    reg = AliasRegistry()
    old_shirt = _item("浅灰雪纺衬衫", "shirt_casual", color="gray")
    new_shirt = _item("浅灰雪纺衬衫", "shirt_casual", color="gray")
    reg.register_many([old_shirt, new_shirt])

    document = {
        "blocks": [
            {
                "type": "paragraph",
                "spans": [
                    {"type": "text", "text": "你衣柜里有两件同名衬衫："},
                    {"type": "item", "alias": "i01"},
                    {"type": "text", "text": "和"},
                    {"type": "item", "alias": "I02"},
                    {"type": "text", "text": "。不要引用"},
                    {"type": "item", "alias": "i99"},
                    {"type": "text", "text": "。"},
                ],
            },
            {
                "type": "ordered_list",
                "items": [
                    {
                        "spans": [
                            {"type": "text", "text": "通勤用", "marks": ["strong"]},
                            {"type": "item", "alias": "i02"},
                        ]
                    }
                ],
            },
        ]
    }

    body, referenced_ids, plain = ground_advisor_document(document, reg)

    assert body["blocks"][0]["spans"] == [
        {"type": "text", "text": "你衣柜里有两件同名衬衫："},
        {"type": "item", "item_id": str(old_shirt.id)},
        {"type": "text", "text": "和"},
        {"type": "item", "item_id": str(new_shirt.id)},
        {"type": "text", "text": "。不要引用。"},
    ]
    assert body["blocks"][1]["items"][0]["spans"][1] == {"type": "item", "item_id": str(new_shirt.id)}
    assert referenced_ids == [str(old_shirt.id), str(new_shirt.id)]
    assert "浅灰雪纺衬衫" in plain
    assert "i01" not in plain
    assert "i02" not in plain
    assert str(old_shirt.id) not in plain
    assert "[[item:" not in plain
    assert "[[i" not in plain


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

    raw_visible = json.dumps(
        {
            "blocks": [
                {
                    "type": "paragraph",
                    "spans": [
                        {"type": "text", "text": "建议"},
                        {"type": "item", "alias": "i01"},
                        {"type": "text", "text": "搭"},
                        {"type": "item", "alias": "i02"},
                        {"type": "text", "text": "，不要穿不存在的外套"},
                        {"type": "item", "alias": "i99"},
                        {"type": "text", "text": "。"},
                    ],
                }
            ],
            "outfits": [
                {"title": "极简通勤", "item_ids": ["i01", "i02"], "occasions": ["commute"], "reason": "简洁"},
                {"title": "幻觉组合", "item_ids": ["i01", "i99"], "occasions": ["commute"], "reason": "坏"},
                {"title": "两条裤子", "item_ids": ["i01", "i02", "i03"], "occasions": ["commute"], "reason": "冲突"},
            ],
            "note_proposals": [
                {"content": "工作日通勤避免露肩"},
                {"content": "九分直筒裤最显腿长"},
            ],
        },
        ensure_ascii=False,
    )
    existing_notes = [{"content": "工作日通勤避免露肩装"}]

    clean, payload = await svc._validate_and_ground(
        raw_visible=raw_visible,
        registry=reg,
        existing_notes=existing_notes,
    )

    assert "i99" not in clean
    assert str(top.id) not in clean
    assert str(bottom1.id) not in clean
    assert "白衬衫" in clean
    assert "藏青西裤" in clean
    assert payload["body"]["blocks"][0]["spans"][1] == {"type": "item", "item_id": str(top.id)}
    assert payload["referenced_item_ids"] == [str(top.id), str(bottom1.id)]
    assert len(payload["suggested_outfits"]) == 1
    assert payload["suggested_outfits"][0]["title"] == "极简通勤"
    assert payload["suggested_outfits"][0]["item_ids"] == [str(top.id), str(bottom1.id)]
    assert len(payload["note_proposals"]) == 1
    assert payload["note_proposals"][0]["content"] == "九分直筒裤最显腿长"
    assert payload["note_proposals"][0]["status"] == "pending"


def test_assistant_prompt_requires_structured_item_spans():
    assert '{"type":"item","alias":"i01"}' in ASSISTANT_SYSTEM_PROMPT
    assert "[[i01]]" not in ASSISTANT_SYSTEM_PROMPT
    assert "closet-actions" not in ASSISTANT_SYSTEM_PROMPT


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
    assert _derive_session_title("请问下周去上海出差3天怎么打包？", [], False) == "请问下周去上海出差3天怎么打包？"
    assert _derive_session_title("", ["藏青西装"], False) == "关于藏青西装的搭配"
    assert _derive_session_title("", [], True) == "参考图穿搭参谋"
    assert _derive_session_title("### **北京今天**零下十四度穿什么？", [], False) == "北京今天零下十四度穿什么？"


def test_format_session_preview_strips_markdown_without_corrupting_plain_text():
    raw = "**先看今晚实际情况**：北京今天阴，-9.5℃～-0.9℃，体感最低 -14.7℃，阵风 22.7km/h。"
    assert format_session_preview(raw) == "先看今晚实际情况：北京今天阴，-9.5℃～-0.9℃，体感最低 -14.7℃，阵风 22.7km/h。"

    # CJK punctuation inside bold/strikethrough (strict CommonMark fails on these)
    assert markdown_to_plain_text("**先看今晚实际情况：**北京今天阴") == "先看今晚实际情况：北京今天阴"
    assert markdown_to_plain_text("推荐**「黑色皮夹克」**作为外层，避免~~「厚棉服」~~闷热") == (
        "推荐「黑色皮夹克」作为外层，避免「厚棉服」闷热"
    )
    assert markdown_to_plain_text("###一、建议") == "一、建议"

    rich = (
        "### 一、今晚穿搭方案\n\n"
        "> 注意防风，室内外温差大\n\n"
        "- **外套**：`黑色皮夹克`\n"
        "- *围巾*：[蓝色羊毛围巾](https://example.com)（~~旧款~~）\n"
        "---\n"
        "| 部位 | 保暖 |\n"
        "| --- | --- |\n"
        "| 外套 | 暖3 |\n"
    )
    assert (
        markdown_to_plain_text(rich)
        == "一、今晚穿搭方案 注意防风，室内外温差大 外套：黑色皮夹克 围巾：蓝色羊毛围巾（旧款） 部位 保暖 外套 暖3"
    )
    assert len(format_session_preview(rich, max_len=30)) <= 30

    # Preserves math asterisks, snake_case identifiers, temperature ranges, and hashtags
    assert markdown_to_plain_text("温差 10~15℃，3 * 4 次，款式 my_coat_01，#OOTD") == "温差 10~15℃，3 * 4 次，款式 my_coat_01，#OOTD"
    # Strips unclosed bold/code/strike markers cleanly (e.g. interrupted streams)
    assert markdown_to_plain_text("**先看今晚实际情况**：北京今天阴，**注意保暖") == "先看今晚实际情况：北京今天阴，注意保暖"
    assert markdown_to_plain_text("建议穿 `羊绒衫 和 ~~旧款") == "建议穿 羊绒衫 和 旧款"


@pytest.mark.asyncio
async def test_list_sessions_reads_denormalized_preview_in_single_query():
    sid = uuid4()
    session_row = SimpleNamespace(
        id=sid,
        title="今天北京体感零下十四度",
        preview="先看今晚实际情况：北京今天阴，-9.5℃～-0.9℃。",
        message_count=2,
        last_message_at=None,
        created_at=None,
    )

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
            return _FakeScalarResult([session_row])

    fake_db = _FakeListSession()
    svc = AssistantService(
        session=fake_db,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=None,  # type: ignore[arg-type]
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=uuid4(),
    )
    res = await svc.list_sessions()
    assert fake_db.calls == 1
    assert len(res["items"]) == 1
    assert res["items"][0]["preview"] == "先看今晚实际情况：北京今天阴，-9.5℃～-0.9℃。"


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
        thinking: bool = False,
        thinking_depth: str | None = None,
    ) -> AsyncIterator[dict]:
        self.calls.append({
            "messages": list(messages),
            "has_tools": bool(tools),
            "use_vision": use_vision,
            "thinking": thinking,
            "thinking_depth": thinking_depth,
        })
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
                    },
                    *[
                        {"id": f"call_{i}", "type": "function", "function": {
                            "name": "get_weather", "arguments": args,
                        }}
                        for i, args in enumerate(['{"days":"3天"}', '{', '[]', '{"days":1}'], 2)
                    ],
                ],
            }
            yield {"type": "usage", "model_name": "fake-model", "prompt_tokens": 50, "completion_tokens": 10}
            return
        reply = json.dumps(
            {
                "blocks": [
                    {
                        "type": "paragraph",
                        "spans": [
                            {"type": "text", "text": "上海未来三天偏凉，建议穿"},
                            {"type": "item", "alias": "i01"},
                            {"type": "text", "text": "配"},
                            {"type": "item", "alias": "i02"},
                            {"type": "text", "text": "。"},
                        ],
                    }
                ],
                "outfits": [
                    {
                        "title": "上海出差套",
                        "item_ids": ["i01", "i02"],
                        "occasions": ["commute"],
                        "reason": "轻便保暖",
                    }
                ],
                "note_proposals": [],
            },
            ensure_ascii=False,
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

    assert "aliases" not in event_names
    replies = [m for m in provider.calls[1]["messages"] if m["role"] == "tool"]
    assert [m["tool_call_id"] for m in replies] == [f"call_{i}" for i in range(1, 6)]
    assert all(json.loads(m["content"])["error"] for m in replies[1:])
    assert "tool" in event_names
    assert "delta" in event_names
    assert "cards" in event_names
    assert event_names[-1] == "done"

    cards_ev = next(d for e, d in parsed if e == "cards")
    assert len(cards_ev["referenced_items"]) == 2
    assert len(cards_ev["suggested_outfits"]) == 1
    assert cards_ev["suggested_outfits"][0]["title"] == "上海出差套"
    assert len(cards_ev["suggested_outfits"][0]["suggested_layers"]) == 2
    assert cards_ev["clean_content"] == "上海未来三天偏凉，建议穿白衬衫配藏青西裤。"
    assert cards_ev["body"]["blocks"][0]["spans"][1]["item_id"] == str(top.id)
    assert str(top.id) not in cards_ev["clean_content"]
    assert chat_session.preview == "上海未来三天偏凉，建议穿白衬衫配藏青西裤。"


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


def _reply(text: str) -> str:
    return json.dumps(
        {"blocks": [{"type": "paragraph", "spans": [{"type": "text", "text": text}]}]},
        ensure_ascii=False,
    )


async def _run_advisor(monkeypatch, answers, *, history=(), catalog=()):
    from unittest.mock import AsyncMock

    calls = []

    class Provider:
        async def chat_stream(self, messages, **kwargs):
            calls.append(list(messages))
            yield {"type": "delta", "text": answers[len(calls) - 1]}

    db = _FakeSession()
    svc = AssistantService(
        session=db, settings=_make_settings(), provider=Provider(), images=None,
        weather=None, jobs=None, user_id=uuid4(),
    )
    monkeypatch.setattr(svc, "_load_catalog_items", AsyncMock(return_value=list(catalog)))
    monkeypatch.setattr(svc, "_load_recent_history", AsyncMock(return_value=history))
    monkeypatch.setattr(svc, "_load_display_items", AsyncMock(return_value={it.id: it for it in catalog}))
    monkeypatch.setattr(WardrobeNoteService, "notes_for_prompt", AsyncMock(return_value=[]))
    chat = SimpleNamespace(id=uuid4(), title="新对话", message_count=0, last_message_at=None)
    prepared = {"session": chat, "content": "今天穿什么", "focused_ids": [], "attachment_asset": None}
    events = _parse_sse([part async for part in svc.stream_reply(prepared)])
    return svc, calls, events, db.added, chat


@pytest.mark.parametrize("bad", [
    _reply("今天通勤推荐选择这件白衬衫")[:-3],
    '{"outfits": [], "text": "今天天气晴朗适合穿衬衫"}',
    '{"blocks": []}',
    '{"blocks":[{"type":"paragraph","spans":[{"type":"item","alias":"i99"}]}]}',
    _reply("Let me check the wardrobe first."),
    _reply("<think>先看用户的衣橱再决定给他推荐什么</think>"),
    _reply("<think>检查今天的天气和衣橱"),
    _reply("今天上班建议穿白衬衫[[i01]]。"),
    _reply("今天上班建议穿白衬衫，搭配 i01。"),
    _reply("今天上班穿这件衬衫 11111111-1111-1111-1111-111111111111。"),
])
async def test_invalid_replies_fail_closed_after_one_retry(monkeypatch, bad):
    _, calls, events, saved, chat = await _run_advisor(monkeypatch, [bad, bad])
    assert len(calls) == 2
    assert [name for name, _ in events] == ["status", "error"]
    assert events[-1][1]["code"] == "INVALID_ADVISOR_REPLY"
    assert [m.role for m in saved] == ["user"]
    assert chat.message_count == 1
    assert chat.preview == "今天穿什么"


async def test_retry_persists_only_valid_answer_and_preserves_valid_spans(monkeypatch):
    raw = _reply("今天通勤推荐选择这件白衬衫")[:-3]
    doc = {"blocks": [
        {"type": []},
        {"type": "bullet_list", "items": {"unexpected": True}},
        {"type": "paragraph", "spans": [
            {"type": "text", "text": {"alias": "i01"}},
            {"type": "text", "text": "今天穿", "marks": [{"type": "strong"}, "em"]},
            {"type": "text", "text": "白衬衫。", "marks": 42},
        ]},
    ]}
    _, calls, events, saved, chat = await _run_advisor(monkeypatch, [raw, json.dumps(doc)])
    assert len(calls) == 2
    assert [name for name, _ in events] == ["status", "delta", "cards", "done"]
    assert events[1][1]["text"] == saved[-1].content == chat.preview == "今天穿白衬衫。"
    assert events[2][1]["body"]["blocks"] == [{
        "type": "paragraph", "spans": [
            {"type": "text", "text": "今天穿", "marks": ["em"]},
            {"type": "text", "text": "白衬衫。"},
        ],
    }]


async def test_history_resolves_only_message_uuids_and_never_rebinds_aliases(monkeypatch):
    from app.models.assistant import AssistantMessage

    old = _item("白衬衫", "shirt_casual")
    new = _item("牛仔裤", "jeans")
    content = (
        f"推荐穿`白衬衫[[item:{old.id}]]`，可轮换`i01`。"
        f"未知[[i02]]和[[item:{new.id}]]。"
    )
    msg = AssistantMessage(
        id=uuid4(), role="assistant", content=content,
        structured_payload={"referenced_item_ids": [str(old.id)]},
    )
    svc, calls, *_ = await _run_advisor(
        monkeypatch, [_reply("好的。")], history=[msg], catalog=[new],
    )
    rendered = svc._serialize_message(msg, {old.id: old, new.id: new})
    assert rendered["content"] == "推荐穿白衬衫，可轮换该单品。未知和。"
    assert rendered["body"]["blocks"][0]["spans"] == [
        {"type": "text", "text": "推荐穿"},
        {"type": "item", "item_id": str(old.id)},
        {"type": "text", "text": "，可轮换该单品。未知和。"},
    ]
    assert calls[0][1] == {"role": "assistant", "content": rendered["content"]}
    assert format_session_preview(content) == rendered["content"]
    deleted = svc._serialize_message(msg, {})
    assert deleted["content"] == rendered["content"]
    assert deleted["body"] is None
    assert msg.content == content


async def test_removed_item_becomes_snapshot_text_in_history(monkeypatch):
    top = _item("白衬衫", "shirt_casual")
    raw = json.dumps({"blocks": [{"type": "ordered_list", "items": [{"spans": [
        {"type": "text", "text": "今天上班穿"},
        {"type": "item", "alias": "i01"},
        {"type": "text", "text": "就好。"},
    ]}]}]})
    svc, _, events, saved, _ = await _run_advisor(monkeypatch, [raw], catalog=[top])
    assert events[-1][0] == "done"
    msg = saved[-1]
    top.name = "改名的衬衫"
    top.deleted_at = date.today()
    for items in ({top.id: top}, {}):
        rendered = svc._serialize_message(msg, items)
        assert rendered["referenced_items"] == []
        spans = rendered["body"]["blocks"][0]["items"][0]["spans"]
        assert all(span["type"] == "text" for span in spans)
        assert "".join(s["text"] for s in spans) == "今天上班穿白衬衫就好。"
    del msg.structured_payload["item_names"]
    before_snapshot = svc._serialize_message(msg, {})
    assert before_snapshot["body"] is None
    assert before_snapshot["content"] == "今天上班穿白衬衫就好。"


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


def test_assistant_prompt_and_tools_hide_internal_warmth_and_zero_wear_copy():
    assert "保暖等级" in ASSISTANT_SYSTEM_PROMPT
    assert "暖1" in ASSISTANT_SYSTEM_PROMPT
    assert "穿0次" in ASSISTANT_SYSTEM_PROMPT
    assert "保暖等级" in STYLING_SYSTEM_PROMPT

    tools_by_name = {t["function"]["name"]: t["function"] for t in ASSISTANT_TOOLS}
    search_fn = tools_by_name["search_items"]
    assert "保暖等级" not in search_fn["description"]
    assert "厚薄" in search_fn["description"]
    search_props = search_fn["parameters"]["properties"]
    assert "warmth_min" not in search_props
    assert "warmth_max" not in search_props
    assert search_props["thickness"]["enum"] == ["thin", "mid", "thick"]

    stats_fn = tools_by_name["get_wardrobe_stats"]
    dim_enum = stats_fn["parameters"]["properties"]["dimension"]["enum"]
    assert "warmth" not in dim_enum
    assert "thickness" in dim_enum


def test_assistant_context_uses_natural_thickness_and_omits_warmth_numbers_and_wear_counts():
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
    samples = [
        (_item("白短袖", "tshirt_short", color="white", warmth=1, wear_count=0), "很薄"),
        (_item("藏青长袖T恤", "tshirt_long", color="navy", warmth=2, wear_count=0), "轻薄"),
        (_item("黑色皮夹克", "shirt_casual", color="black", warmth=3, wear_count=4), "中等厚度"),
        (_item("蓝色羊毛围巾", "scarf_wool", color="blue", warmth=4, wear_count=1), "厚实"),
        (_item("厚手套", "gloves", color="black", warmth=5, wear_count=0), "加厚防寒"),
    ]
    belt = _item("黑色皮带", "belt_leather", color="black", warmth=4, wear_count=0)
    belt.brand = None
    belt.tags = []
    belt.note = None

    for item, expected_thickness in samples:
        line = svc._format_compact_item_line(item, reg.register(item))
        assert expected_thickness in line
        assert "穿0次" not in line
        assert "穿4次" not in line
        assert "近穿:" not in line
        for level in range(1, 6):
            assert f"暖{level}" not in line
        detail = svc._format_detailed_item(item, reg.register(item))
        assert detail["thickness"] == expected_thickness
        assert "warmth_level" not in detail

    belt_line = svc._format_compact_item_line(belt, reg.register(belt))
    assert not belt_line.endswith("|")
    assert "厚实" not in belt_line
    assert "穿0次" not in belt_line
    belt_detail = svc._format_detailed_item(belt, reg.register(belt))
    assert "warmth_level" not in belt_detail
    assert "thickness" not in belt_detail

    ctx = svc._build_system_context(
        profile=None,
        personal_notes=[],
        focused_items=[samples[1][0], belt],
        inline_items=[it for it, _ in samples] + [belt],
        total_catalog_count=len(samples) + 1,
        truncated=False,
        registry=reg,
    )
    assert "warmth_level" not in ctx
    assert "近穿:" not in ctx
    for level in range(1, 6):
        assert f"暖{level} " not in ctx
        assert f"| 暖{level} |" not in ctx


def test_parse_tool_args_accepts_thickness_and_rejects_legacy_warmth():
    assert _parse_tool_args("search_items", '{"thickness":"thick"}') == {"thickness": "thick"}
    assert _parse_tool_args(
        "get_wardrobe_stats", '{"section":"distribution","dimension":"thickness"}'
    ) == {"section": "distribution", "dimension": "thickness"}

    with pytest.raises(ValueError):
        _parse_tool_args("search_items", '{"warmth_min":2}')
    with pytest.raises(ValueError):
        _parse_tool_args("search_items", '{"thickness":"heavy"}')
    with pytest.raises(ValueError):
        _parse_tool_args("get_wardrobe_stats", '{"section":"distribution","dimension":"warmth"}')


@pytest.mark.asyncio
async def test_tool_search_and_stats_use_thickness_and_exclude_non_thermal(monkeypatch):
    thin_tee = _item("白短袖", "tshirt_short", color="white", warmth=1)
    mid_shirt = _item("酒红衬衫", "shirt_casual", color="burgundy", warmth=3)
    thick_scarf = _item("羊毛围巾", "scarf_wool", color="blue", warmth=4)
    heavy_gloves = _item("保暖手套", "gloves", color="black", warmth=5)
    belt = _item("装饰皮带", "belt_leather", color="black", warmth=5)
    all_items = [thin_tee, mid_shirt, thick_scarf, heavy_gloves, belt]

    class _FakeScalarResult:
        def __init__(self, rows):
            self._rows = rows

        def scalars(self):
            return self

        def all(self):
            return self._rows

    class _FakeSearchSession:
        async def execute(self, stmt):
            return _FakeScalarResult(all_items)

    svc = AssistantService(
        session=_FakeSearchSession(),  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=None,  # type: ignore[arg-type]
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=uuid4(),
    )
    reg = AliasRegistry()
    search_res = await svc._tool_search_items({"thickness": "thick"}, reg)
    assert search_res["total_matched"] == 2
    assert {it["name"] for it in search_res["items"]} == {"羊毛围巾", "保暖手套"}
    for entry in search_res["items"]:
        assert "warmth_level" not in entry
        assert entry["thickness"] in {"厚实", "加厚防寒"}

    async def _fake_catalog():
        return all_items

    monkeypatch.setattr(svc, "_load_catalog_items", _fake_catalog)
    dist = await svc._tool_wardrobe_stats({"section": "distribution", "dimension": "thickness"}, reg)
    assert dist["dimension"] == "thickness"
    assert dist["total"] == 4
    by_key = {b["key"]: b for b in dist["buckets"]}
    assert by_key["thick"]["label"] == "厚实"
    assert by_key["thick"]["count"] == 2
    assert by_key["mid"]["label"] == "中等厚度"
    assert by_key["mid"]["count"] == 1
    assert by_key["thin"]["label"] == "薄"
    assert by_key["thin"]["count"] == 1
    assert all("级" not in b["label"] for b in dist["buckets"])


@pytest.mark.asyncio
async def test_prefetch_fallback_includes_idle_lists_for_unworn_queries(monkeypatch):
    svc = AssistantService(
        session=None,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=None,  # type: ignore[arg-type]
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=uuid4(),
    )
    calls: list[dict] = []

    async def _fake_stats(args, registry):
        calls.append(dict(args))
        if args.get("section") == "temperature_gaps":
            return {"sufficient": False}
        return {"ok": True, "section": args.get("section"), "kind": args.get("kind")}

    monkeypatch.setattr(svc, "_tool_wardrobe_stats", _fake_stats)
    text, traces = await svc._prefetch_fallback_context("帮我盘点还没穿过的衣服", None, AliasRegistry())
    assert {"section": "items_rank", "kind": "never_worn"} in calls
    assert {"section": "items_rank", "kind": "dormant"} in calls
    assert "尚未记录穿着的单品" in text
    assert "长期未穿单品" in text
    assert any(t["name"] == "get_wardrobe_stats" for t in traces)


LEAKED_ADVISOR_REPLY = """搭配二｜约会·短途外出、室内为主（不用厚重羽绒）
米色厚毛衣 + 藏青直筒牛仔裤 → 换成 version:
粉色束脚裤
Wait — need consistent. Let me write outfit 2:
米色厚毛衣 + 粉色束脚裤 + 黑色机车夹克
Colors: 米 + 粉 + 黑. Good, 3 colors. 柔和.
Note: 机车夹克 中等厚度 皮革, 防风, with thick sweater + scarf. Add caveat: 若在户外停留超 20 分钟建议换回羽绒服.
Write it out.
Also mention 不建议 today: 藏青粗跟高跟鞋
Then closet-actions with both outfits.北京今天（12/28，周一）大部晴朗，气温零下。今天的关键是厚实内搭，进室内再脱掉外套。
搭配一｜通勤保暖
短款羽绒服配高腰直筒牛仔裤，比例更利落。
"""


def test_sanitize_advisor_visible_drops_mixed_scratchpad_and_keeps_chinese_answer():
    cleaned = sanitize_advisor_visible(LEAKED_ADVISOR_REPLY)
    assert cleaned.startswith("北京今天")
    assert "搭配一｜通勤保暖" in cleaned
    assert "Wait" not in cleaned
    assert "Let me" not in cleaned
    assert "Write it out" not in cleaned
    assert "closet-actions" not in cleaned
    assert "换成 version" not in cleaned


def test_sanitize_advisor_visible_keeps_normal_chinese_with_brand_and_tshirt():
    text = "今天适合穿白色T恤[[i01]]，外面加一件 Uniqlo 外套[[i02]]，风大时再戴围巾。"
    assert sanitize_advisor_visible(text) == text


def test_sanitize_advisor_visible_keeps_chinese_around_a_mid_reply_scratch_line():
    text = "北京今天风大，建议穿羽绒服[[i01]]。\nWait — the scarf is optional.\n围巾可以备着，进室内再摘下来。"
    cleaned = sanitize_advisor_visible(text)
    assert "北京今天风大" in cleaned
    assert "围巾可以备着" in cleaned
    assert "Wait" not in cleaned


class _ScratchThenAnswerProvider(StylingProvider):
    name = "fake"

    def __init__(self) -> None:
        self.calls: list[dict] = []

    async def chat_stream(
        self,
        messages: list[dict],
        *,
        tools: list[dict] | None = None,
        use_vision: bool = False,
        temperature: float = 0.6,
        timeout_seconds: float | None = None,
        thinking: bool = False,
        thinking_depth: str | None = None,
    ) -> AsyncIterator[dict]:
        self.calls.append({
            "messages": [dict(m) for m in messages],
            "has_tools": bool(tools),
            "thinking": thinking,
            "thinking_depth": thinking_depth,
        })
        if tools and len(self.calls) == 1:
            yield {"type": "reasoning", "text": "Need Beijing weather before answering."}
            yield {"type": "delta", "text": "Let me check the weather first."}
            yield {
                "type": "tool_calls",
                "tool_calls": [
                    {
                        "id": "call_weather",
                        "type": "function",
                        "function": {"name": "get_weather", "arguments": '{"city":"北京","days":1}'},
                    }
                ],
            }
            yield {"type": "usage", "model_name": "fake-model", "prompt_tokens": 20, "completion_tokens": 8}
            return
        reply = LEAKED_ADVISOR_REPLY + "\n" + json.dumps(
            {
                "blocks": [
                    {
                        "type": "paragraph",
                        "spans": [
                            {
                                "type": "text",
                                "text": "北京今天（12/28，周一）大部晴朗，气温零下。今天的关键是厚实内搭，进室内再脱掉外套。",
                            }
                        ],
                    }
                ],
                "outfits": [
                    {
                        "title": "通勤保暖",
                        "item_ids": ["i01", "i02"],
                        "occasions": ["commute"],
                        "reason": "厚实保暖",
                    }
                ],
                "note_proposals": [],
            },
            ensure_ascii=False,
        )
        for i in range(0, len(reply), 11):
            yield {"type": "delta", "text": reply[i : i + 11]}
        yield {"type": "usage", "model_name": "fake-model", "prompt_tokens": 40, "completion_tokens": 30}


@pytest.mark.asyncio
async def test_stream_reply_hides_tool_round_scratch_and_persists_chinese_answer(monkeypatch):
    top = _item("米色厚毛衣", "shirt_casual", color="beige")
    bottom = _item("黑色直筒裤", "trousers_suit", color="black")
    fake_db = _FakeSession()
    provider = _ScratchThenAnswerProvider()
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

    async def _fake_tool(name, args, profile, registry):
        return {"城市": "北京", "日期": [{"天气": "晴", "最低温": -4}]}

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
            {"session": chat_session, "content": "结合北京今天的天气怎么穿", "focused_ids": [], "attachment_asset": None}
        )
    ]
    parsed = _parse_sse(raw_events)
    deltas = "".join(d.get("text") or "" for e, d in parsed if e == "delta")
    cards_ev = next(d for e, d in parsed if e == "cards")

    assert provider.calls[0]["thinking_depth"] == "high"
    assert "请只用中文内容输出约定的 JSON 对象" in provider.calls[0]["messages"][-1]["content"]
    assert "Wait、Let me" not in ASSISTANT_SYSTEM_PROMPT
    followup = provider.calls[1]["messages"]
    assistant_tool_turn = next(m for m in followup if m.get("role") == "assistant" and m.get("tool_calls"))
    assert assistant_tool_turn.get("reasoning_content") == "Need Beijing weather before answering."
    assert "Let me check the weather" not in deltas
    assert "Wait" not in deltas
    assert "Write it out" not in deltas
    assert deltas.startswith("北京今天")
    assert cards_ev["clean_content"].startswith("北京今天")
    assert cards_ev["body"]["blocks"][0]["type"] == "paragraph"
    saved = [m for m in fake_db.added if getattr(m, "role", None) == "assistant"]
    assert saved and saved[-1].content.startswith("北京今天")


@pytest.mark.asyncio
async def test_chat_stream_keeps_reasoning_out_of_visible_deltas(monkeypatch):
    import httpx

    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["payload"] = json.loads(request.content.decode())
        body = (
            'data: {"choices":[{"delta":{"reasoning_content":"Think in English first."}}]}\n'
            'data: {"choices":[{"delta":{"content":"北京今天适合穿厚毛衣。"}}]}\n'
            "data: [DONE]\n"
        )
        return httpx.Response(200, content=body.encode(), headers={"content-type": "text/event-stream"})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw),
    )
    provider = OpenAICompatibleProvider(_make_settings())
    events = [
        evt
        async for evt in provider.chat_stream(
            [{"role": "user", "content": "今天穿什么"}],
            thinking=True,
        )
    ]
    assert captured["payload"]["thinking"] == {"type": "enabled"}
    assert captured["payload"]["reasoning_effort"] == "low"
    assert [e["type"] for e in events if e["type"] in {"delta", "reasoning"}] == ["reasoning", "delta"]
    assert events[0]["text"] == "Think in English first."
    assert events[1]["text"] == "北京今天适合穿厚毛衣。"


@pytest.mark.asyncio
@pytest.mark.parametrize("depth", ["off", "low", "high", "max"])
async def test_chat_stream_thinking_depth_payloads(monkeypatch, depth):
    import httpx

    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["payload"] = json.loads(request.content.decode())
        body = 'data: {"choices":[{"delta":{"content":"好的。"}}]}\ndata: [DONE]\n'
        return httpx.Response(200, content=body.encode(), headers={"content-type": "text/event-stream"})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw),
    )
    provider = OpenAICompatibleProvider(_make_settings())
    events = [
        evt
        async for evt in provider.chat_stream(
            [{"role": "user", "content": "今天穿什么"}],
            thinking_depth=depth,
        )
    ]
    assert any(e["type"] == "delta" and e["text"] == "好的。" for e in events)
    if depth == "off":
        assert captured["payload"]["thinking"] == {"type": "disabled"}
        assert "reasoning_effort" not in captured["payload"]
    else:
        assert captured["payload"]["thinking"] == {"type": "enabled"}
        assert captured["payload"]["reasoning_effort"] == depth


@pytest.mark.asyncio
@pytest.mark.parametrize("depth", ["off", "max"])
async def test_chat_stream_retries_without_thinking_when_upstream_rejects(monkeypatch, depth):
    import httpx

    payloads: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode())
        payloads.append(payload)
        if len(payloads) == 1:
            return httpx.Response(400, json={"error": {"message": "unsupported parameter: thinking"}})
        body = 'data: {"choices":[{"delta":{"content":"降级成功。"}}]}\ndata: [DONE]\n'
        return httpx.Response(200, content=body.encode(), headers={"content-type": "text/event-stream"})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw),
    )
    provider = OpenAICompatibleProvider(_make_settings())
    events = [
        evt
        async for evt in provider.chat_stream(
            [{"role": "user", "content": "今天穿什么"}],
            thinking_depth=depth,
        )
    ]
    assert len(payloads) == 2
    assert "thinking" in payloads[0]
    assert "thinking" not in payloads[1]
    assert "reasoning_effort" not in payloads[1]
    assert any(e["type"] == "delta" and e["text"] == "降级成功。" for e in events)


@pytest.mark.asyncio
async def test_prepare_message_resolves_and_validates_thinking_depth():
    from app.core.errors import ValidationFailed

    user_id = uuid4()
    session_id = uuid4()
    chat_session = SimpleNamespace(id=session_id, user_id=user_id, title="新对话")

    class _PrepSession:
        def __init__(self, saved_depth: str | None) -> None:
            self.saved_depth = saved_depth

        async def get(self, model, pk):
            if model.__name__ == "AssistantSession" and pk == session_id:
                return chat_session
            if model.__name__ == "UserSettings":
                if self.saved_depth is None:
                    return SimpleNamespace(ai_enabled=True)
                return SimpleNamespace(ai_enabled=True, assistant_thinking_depth=self.saved_depth)
            return None

    # Falls back to high when user_settings has no explicit value
    svc_default = AssistantService(
        session=_PrepSession(None),  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=_ToolThenAnswerProvider(),
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=user_id,
    )
    prepared_default = await svc_default.prepare_message(session_id, {"content": "今天穿什么"})
    assert prepared_default["thinking_depth"] == "high"

    # Uses saved preference when body omits thinking_depth
    svc_saved = AssistantService(
        session=_PrepSession("low"),  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=_ToolThenAnswerProvider(),
        images=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,
        user_id=user_id,
    )
    prepared_saved = await svc_saved.prepare_message(session_id, {"content": "今天穿什么"})
    assert prepared_saved["thinking_depth"] == "low"

    # Explicit request overrides saved preference
    prepared_override = await svc_saved.prepare_message(
        session_id, {"content": "今天穿什么", "thinking_depth": "max"}
    )
    assert prepared_override["thinking_depth"] == "max"

    # Rejects unknown or non-string depth
    for bad_depth in ("medium", "ultra", "", 123):
        with pytest.raises(ValidationFailed):
            await svc_saved.prepare_message(
                session_id, {"content": "今天穿什么", "thinking_depth": bad_depth}
            )


@pytest.mark.asyncio
async def test_stream_reply_forwards_explicit_thinking_depth(monkeypatch):
    top = _item("米色厚毛衣", "shirt_casual", color="beige")
    bottom = _item("黑色直筒裤", "trousers_suit", color="black")
    fake_db = _FakeSession()
    provider = _ScratchThenAnswerProvider()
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

    async def _fake_tool(name, args, profile, registry):
        return {"城市": "北京", "日期": [{"天气": "晴", "最低温": -4}]}

    async def _fake_notes(self, limit=None):
        return []

    monkeypatch.setattr(svc, "_load_catalog_items", _fake_catalog)
    monkeypatch.setattr(svc, "_load_recent_history", _fake_history)
    monkeypatch.setattr(svc, "_load_display_items", _fake_display)
    monkeypatch.setattr(svc, "_execute_tool", _fake_tool)
    monkeypatch.setattr(WardrobeNoteService, "notes_for_prompt", _fake_notes)

    chat_session = SimpleNamespace(id=uuid4(), title="新对话", message_count=0, last_message_at=None)
    _ = [
        chunk
        async for chunk in svc.stream_reply(
            {
                "session": chat_session,
                "content": "结合北京今天的天气怎么穿",
                "focused_ids": [],
                "attachment_asset": None,
                "thinking_depth": "off",
            }
        )
    ]
    assert provider.calls and all(call["thinking_depth"] == "off" for call in provider.calls)

