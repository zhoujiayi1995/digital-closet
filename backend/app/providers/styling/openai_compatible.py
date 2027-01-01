from __future__ import annotations

import base64
from collections.abc import AsyncIterator
import json
import re
import time
from datetime import date

import httpx
import structlog

from app.config import Settings
from app.domain.enums import (
    DEFAULT_ASSISTANT_THINKING_DEPTH,
    MATERIAL_LABELS,
    OCCASION_LABELS,
    SEASON_LABELS,
    SLOT_LABELS,
    STYLE_LABELS,
    ThinkingDepth,
    resolve_thinking_depth,
)
from app.providers.styling.base import StylingProvider, StylingRequest, StylingResult, ToolsUnsupportedError

logger = structlog.get_logger(__name__)

PROMPT_VERSION = "v2.2"

WEEKDAY_ZH = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

SYSTEM_PROMPT = """你是一位专业的个人穿搭顾问。你的任务是从用户衣柜中真实拥有的单品里，挑选出适合指定天气、场合与用户补充需求的完整搭配方案。

工作原则：
1. 你只能使用「候选单品清单」中列出的单品，严禁推荐或编造清单之外的任何衣物。
2. 每套搭配必须引用单品的短 id（例如 i01），id 必须与清单中的完全一致。
3. 一套完整搭配需要包含上装和下装，或者包含一件连体装（连衣裙、连体裤）。连体装不能与下装同时出现。
4. 同一部位不要重复：不能同时选两条裤子、两双鞋、两件外套。上装允许最多两件（内搭加叠穿），配饰最多五件。
5. 优先保证配色协调：整套非无彩色（黑白灰米、牛仔蓝之外）不超过两种；有印花、条纹、格纹或多色的单品整套最多一件；暖色与冷色尽量不同时作为大面积主单品。
6. 参考单品的保暖等级与材质，确保整体厚度与当天体感温度、风速、降水情况匹配。保暖标为「不适用」的包袋和配饰按配色与场合选择，防晒单品参考紫外线。
7. 若用户填写了「额外需求」，在满足硬约束的前提下尽量贴合其偏好。
8. 每套方案给出一个不超过 12 字的中文名称，以及不超过 100 字的推荐理由。理由要具体说明配色、材质、厚薄或温差适配点，禁止空泛夸赞，也不要在理由中出现「保暖等级」「暖1~暖5」等内部数字分级。

输出要求：
- 只输出合法 JSON，不要有任何解释文字、markdown 代码块或前后缀。
- 严格遵循给定 JSON 结构：{"outfits":[{"title":"...","item_ids":["i01","i09"],"reason":"..."}]}
"""

OUTFITS_JSON_SCHEMA = {
    "type": "json_schema",
    "json_schema": {
        "name": "outfit_suggestions",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "outfits": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "title": {"type": "string", "maxLength": 24},
                            "item_ids": {
                                "type": "array",
                                "items": {"type": "string"},
                                "minItems": 1,
                                "maxItems": 8,
                            },
                            "reason": {"type": "string", "maxLength": 200},
                        },
                        "required": ["title", "item_ids", "reason"],
                        "additionalProperties": False,
                    },
                }
            },
            "required": ["outfits"],
            "additionalProperties": False,
        },
    },
}


class OpenAICompatibleProvider(StylingProvider):
    """OpenAI Chat Completions compatible provider (configured by default for DeepSeek official API)."""

    name = "openai_compatible"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    async def generate_outfits(self, request: StylingRequest) -> StylingResult:
        started = time.perf_counter()
        user_prompt = self._build_user_prompt(request)
        messages: list[dict] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ]
        if request.correction_feedback:
            bullet_lines = "\n".join(f"- {msg}" for msg in request.correction_feedback[:8])
            messages.append(
                {
                    "role": "user",
                    "content": (
                        "上一次生成的搭配方案存在以下约束违规，请修正并重新输出完整合法 JSON：\n"
                        f"{bullet_lines}\n"
                        "请严格只使用候选单品清单中存在的 id，并遵守部位完整性与数量限制。"
                    ),
                }
            )

        payload: dict = {
            "model": self.settings.STYLING_MODEL,
            "messages": messages,
            "temperature": 0.65 if not request.correction_feedback else 0.4,
            "response_format": OUTFITS_JSON_SCHEMA if self.settings.STYLING_USE_JSON_SCHEMA else {"type": "json_object"},
        }
        data = await self._chat(payload, use_vision=False)
        content = _extract_message_text(data)
        usage = data.get("usage") or {}
        outfits = self._parse_outfits(content)
        duration_ms = int((time.perf_counter() - started) * 1000)
        logger.info(
            "styling_llm_completed",
            model=self.settings.STYLING_MODEL,
            outfits_count=len(outfits),
            prompt_tokens=usage.get("prompt_tokens"),
            completion_tokens=usage.get("completion_tokens"),
            duration_ms=duration_ms,
        )
        return StylingResult(
            outfits=outfits,
            raw_response=content,
            model_name=self.settings.STYLING_MODEL,
            prompt_tokens=usage.get("prompt_tokens"),
            completion_tokens=usage.get("completion_tokens"),
            duration_ms=duration_ms,
            prompt_version=PROMPT_VERSION,
        )

    async def recognize_attributes(
        self,
        image_bytes: bytes,
        categories_hint: list[dict],
        dictionaries: dict | None = None,
    ) -> dict:
        started = time.perf_counter()
        b64 = base64.b64encode(image_bytes).decode()
        dicts = dictionaries or {}

        # Group L3 categories by slot so the vision model sees all ~130 categories concisely
        grouped: dict[str, list[str]] = {}
        for c in categories_hint:
            slot_zh = SLOT_LABELS.get(c.get("slot", ""), c.get("slot", "其他"))
            grouped.setdefault(slot_zh, []).append(f"{c['code']}:{c['name_zh']}")
        cats_text = "\n".join(f"[{slot}] " + ", ".join(entries) for slot, entries in grouped.items())

        materials = dicts.get("materials") or MATERIAL_LABELS
        seasons = dicts.get("seasons") or SEASON_LABELS
        occasions = dicts.get("occasions") or OCCASION_LABELS
        styles = dicts.get("styles") or STYLE_LABELS
        colors = dicts.get("colors") or {}

        mat_text = ", ".join(f"{k}:{v}" for k, v in materials.items())
        season_text = ", ".join(f"{k}:{v}" for k, v in seasons.items())
        occ_text = ", ".join(f"{k}:{v}" for k, v in occasions.items())
        style_text = ", ".join(f"{k}:{v}" for k, v in styles.items())
        color_text = ", ".join(f"{k}:{v}" for k, v in colors.items()) if colors else ""

        prompt_parts = [
            "请仔细观察图片中的这件服饰单品，严格从以下枚举中选取最准确的属性并以 JSON 返回（注意：所有字段都只填冒号前的英文 key/code，不要带上中文）：",
            f"\n1. category_code（必选其一，只输出英文 code 如 tshirt_short；可外穿或作为外套可见内搭的打底衫归入上装 base_layer，仅贴身穿着的内衣/打底内衣/保暖内衣/睡衣家居服/泳装归入内衣家居）：\n{cats_text}",
            f"\n2. material（单选英文 key，不确定则 null）：{mat_text}",
            "\n3. warmth_level（1~5 整数：1极薄/夏装，2轻薄/春秋内搭，3中等/卫衣风衣牛仔，4保暖/大衣棉服，5极暖/羽绒雪地靴）",
            f"\n4. seasons（多选英文 key 数组）：{season_text}",
            f"\n5. occasions（多选英文 key 数组，1~3个）：{occ_text}",
            f"\n6. style_tags（多选英文 key 数组，最多3个）：{style_text}",
        ]
        if color_text:
            prompt_parts.append(f"\n7. primary_color / secondary_color（英文 key 如 navy、white，副色没有则 null）：{color_text}")
        prompt_parts.append(
            '\n8. confidence（0.0~1.0 浮点数，表示识别把握度）\n'
            '只输出 JSON：{"category_code":"","primary_color":"","secondary_color":null,"material":null,"warmth_level":2,"seasons":[],"occasions":[],"style_tags":[],"confidence":0.9}'
        )

        payload = {
            "model": self.settings.effective_vision_model,
            "messages": [
                {
                    "role": "system",
                    "content": "你是专业服装属性识别助手。请严格按给定的英文枚举 key 输出标准 JSON，不要包含任何额外文字。",
                },
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": "auto"},
                        },
                        {"type": "text", "text": "".join(prompt_parts)},
                    ],
                },
            ],
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
        }
        data = await self._chat(payload, use_vision=True)
        content = _extract_message_text(data)
        parsed = _extract_json(content) or {}
        logger.info(
            "attribute_recognition_completed",
            model=self.settings.effective_vision_model,
            category_code=parsed.get("category_code"),
            confidence=parsed.get("confidence"),
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
        return parsed

    async def validate_portrait(self, image_bytes: bytes) -> dict:
        started = time.perf_counter()
        b64 = base64.b64encode(image_bytes).decode()
        prompt = (
            "请判断这张图片是否是一张适合用作「个人 AI 穿搭上身参考」的有效单人真实肖像照。\n"
            "判定标准：\n"
            "1. 有效（is_valid_portrait=true）：画面主体为 1 位真实人类（大头照、半身照、3/4 照、全身照、自然自拍或对镜自拍均可），"
            "正面或自然微侧面，面部五官清晰可辨（戴眼镜、淡妆、帽子不遮脸均可；背景远处极小或虚化的无关路人请忽略，不算多人）。\n"
            "2. 无效（is_valid_portrait=false），并按主因选择一个 reason_code：\n"
            "   - no_person：画面中没有真实人物（例如风景、美食、宠物/动物、纯衣物/鞋包平铺或挂拍、家具、文字截图、二维码、纯色/抽象图等）。\n"
            "   - not_real_person：二次元/动漫/卡通/插画/AI虚拟角色、服装假人模特、玩偶或雕塑，非真实人物照片。\n"
            "   - multiple_people：前景中存在 2 位或以上明显的人物主体（合照/双人照），无法唯一确定本人。\n"
            "   - no_clear_face：有人物但面部无法辨认（例如纯背影、只拍到脖子以下/腿/手/脚、面部被手机/贴纸/马赛克/物体完全遮挡、极度模糊或严重过暗过曝）。\n"
            "   - invalid_other：其他明显不适合作为个人肖像参考图的无效内容。\n"
            "严格只输出标准 JSON，不要有任何多余文字：\n"
            '{"is_valid_portrait":true,"has_real_person":true,"has_clear_face":true,"subject_count":1,"reason_code":"ok","reason_zh":"清晰的室内单人半身照","confidence":0.95}'
        )
        payload = {
            "model": self.settings.effective_vision_model,
            "messages": [
                {
                    "role": "system",
                    "content": "你是严谨的个人肖像图像质检助手。请根据图片真实内容准确判断并只输出标准 JSON。",
                },
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": "auto"},
                        },
                        {"type": "text", "text": prompt},
                    ],
                },
            ],
            "temperature": 0.0,
            "response_format": {"type": "json_object"},
        }
        data = await self._chat(
            payload,
            use_vision=True,
            timeout_seconds=float(self.settings.PORTRAIT_VALIDATION_TIMEOUT),
        )
        content = _extract_message_text(data)
        parsed = _extract_json(content) or {}
        logger.info(
            "portrait_validation_completed",
            model=self.settings.effective_vision_model,
            is_valid=parsed.get("is_valid_portrait"),
            reason_code=parsed.get("reason_code"),
            subject_count=parsed.get("subject_count"),
            confidence=parsed.get("confidence"),
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
        return parsed

    async def generate_daily_suggestions(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.75,
        timeout_seconds: float | None = None,
    ) -> dict:
        started = time.perf_counter()
        model_name = self.settings.effective_assistant_model
        payload = {
            "model": model_name,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": temperature,
            "response_format": {"type": "json_object"},
        }
        data = await self._chat(
            payload,
            use_vision=False,
            timeout_seconds=float(
                timeout_seconds
                if timeout_seconds is not None
                else self.settings.ASSISTANT_DAILY_SUGGESTIONS_TIMEOUT
            ),
        )
        content = _extract_message_text(data)
        usage = data.get("usage") or {}
        parsed = _extract_json(content) or {}
        duration_ms = int((time.perf_counter() - started) * 1000)
        logger.info(
            "daily_suggestions_llm_completed",
            model=model_name,
            prompt_tokens=usage.get("prompt_tokens"),
            completion_tokens=usage.get("completion_tokens"),
            duration_ms=duration_ms,
        )
        return {
            "data": parsed,
            "model_name": model_name,
            "prompt_tokens": usage.get("prompt_tokens"),
            "completion_tokens": usage.get("completion_tokens"),
            "duration_ms": duration_ms,
        }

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
        base_url = self.settings.effective_vision_base_url if use_vision else self.settings.STYLING_BASE_URL
        api_key = self.settings.effective_vision_api_key if use_vision else self.settings.STYLING_API_KEY
        model_name = self.settings.effective_vision_model if use_vision else self.settings.effective_assistant_model
        if not api_key:
            raise RuntimeError("STYLING_API_KEY missing")

        effective_depth: str | None
        if thinking_depth is not None:
            effective_depth = resolve_thinking_depth(
                thinking_depth,
                default=DEFAULT_ASSISTANT_THINKING_DEPTH,
            )
        elif thinking:
            effective_depth = ThinkingDepth.LOW
        else:
            effective_depth = None

        default_total = max(60, self.settings.STYLING_TIMEOUT)
        read_timeout = 90.0
        if effective_depth == ThinkingDepth.HIGH:
            default_total = max(120, default_total)
            read_timeout = 120.0
        elif effective_depth == ThinkingDepth.MAX:
            default_total = max(180, default_total)
            read_timeout = 180.0

        url = base_url.rstrip("/") + "/chat/completions"
        headers = {"Authorization": f"Bearer {api_key}"}
        timeout = httpx.Timeout(
            float(timeout_seconds if timeout_seconds is not None else default_total),
            connect=15.0,
            read=read_timeout,
        )

        payload: dict = {
            "model": model_name,
            "messages": messages,
            "temperature": temperature,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        has_thinking = _apply_thinking_payload(payload, effective_depth)

        async with httpx.AsyncClient(timeout=timeout) as client:
            async for evt in self._stream_once(
                client,
                url,
                headers,
                payload,
                model_name,
                allow_retry_stream_opts=True,
                allow_retry_thinking=has_thinking,
            ):
                yield evt

    async def _stream_once(
        self,
        client: httpx.AsyncClient,
        url: str,
        headers: dict,
        payload: dict,
        model_name: str,
        *,
        allow_retry_stream_opts: bool,
        allow_retry_thinking: bool = False,
    ) -> AsyncIterator[dict]:
        tool_acc: dict[int, dict] = {}
        usage: dict = {}

        async with client.stream("POST", url, headers=headers, json=payload) as resp:
            if resp.status_code == 400:
                body = (await resp.aread()).decode("utf-8", errors="ignore")
                body_lower = body.lower()
                if allow_retry_stream_opts and "stream_options" in payload and "stream_options" in body_lower:
                    retry_payload = {k: v for k, v in payload.items() if k != "stream_options"}
                    async for evt in self._stream_once(
                        client,
                        url,
                        headers,
                        retry_payload,
                        model_name,
                        allow_retry_stream_opts=False,
                        allow_retry_thinking=allow_retry_thinking,
                    ):
                        yield evt
                    return
                if allow_retry_thinking and ("thinking" in payload or "reasoning_effort" in payload) and any(
                    tok in body_lower for tok in ("thinking", "reasoning_effort", "reasoning")
                ):
                    retry_payload = {
                        k: v for k, v in payload.items() if k not in {"thinking", "reasoning_effort"}
                    }
                    async for evt in self._stream_once(
                        client,
                        url,
                        headers,
                        retry_payload,
                        model_name,
                        allow_retry_stream_opts=allow_retry_stream_opts,
                        allow_retry_thinking=False,
                    ):
                        yield evt
                    return
                if payload.get("tools") and any(
                    tok in body_lower for tok in ("tool", "function", "tool_choice", "unsupported")
                ):
                    raise ToolsUnsupportedError(body[:300])
                resp.raise_for_status()
            else:
                resp.raise_for_status()

            async for raw_line in resp.aiter_lines():
                line = raw_line.strip()
                if not line or line.startswith(":"):
                    continue
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if not data_str or data_str == "[DONE]":
                    continue
                try:
                    chunk = json.loads(data_str)
                except json.JSONDecodeError:
                    continue
                if isinstance(chunk.get("usage"), dict) and chunk["usage"]:
                    usage = chunk["usage"]
                choices = chunk.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                reasoning = delta.get("reasoning_content")
                if isinstance(reasoning, str) and reasoning:
                    yield {"type": "reasoning", "text": reasoning}
                content = delta.get("content")
                if isinstance(content, str) and content:
                    yield {"type": "delta", "text": content}
                elif isinstance(content, list):
                    joined = "".join(p.get("text", "") for p in content if isinstance(p, dict))
                    if joined:
                        yield {"type": "delta", "text": joined}
                tc_deltas = delta.get("tool_calls") or []
                for tc in tc_deltas:
                    if not isinstance(tc, dict):
                        continue
                    idx = int(tc.get("index", 0))
                    entry = tool_acc.setdefault(
                        idx,
                        {"id": "", "type": "function", "function": {"name": "", "arguments": ""}},
                    )
                    if tc.get("id"):
                        entry["id"] = str(tc["id"])
                    fn = tc.get("function") or {}
                    if fn.get("name"):
                        entry["function"]["name"] += str(fn["name"])
                    if fn.get("arguments"):
                        entry["function"]["arguments"] += str(fn["arguments"])

        if tool_acc:
            ordered = [tool_acc[i] for i in sorted(tool_acc)]
            for idx, tc in enumerate(ordered):
                if not tc["id"]:
                    tc["id"] = f"call_{idx}"
            yield {"type": "tool_calls", "tool_calls": ordered}

        yield {
            "type": "usage",
            "model_name": model_name,
            "prompt_tokens": usage.get("prompt_tokens"),
            "completion_tokens": usage.get("completion_tokens"),
        }

    async def health_check(self) -> bool:
        if not self.settings.STYLING_ENABLED or not self.settings.STYLING_API_KEY:
            return False
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                resp = await client.get(
                    self.settings.STYLING_BASE_URL.rstrip("/") + "/models",
                    headers={"Authorization": f"Bearer {self.settings.STYLING_API_KEY}"},
                )
            return resp.status_code < 500
        except Exception:
            return False

    async def _chat(
        self,
        payload: dict,
        *,
        use_vision: bool = False,
        timeout_seconds: float | None = None,
    ) -> dict:
        base_url = self.settings.effective_vision_base_url if use_vision else self.settings.STYLING_BASE_URL
        api_key = self.settings.effective_vision_api_key if use_vision else self.settings.STYLING_API_KEY
        if not api_key:
            raise RuntimeError("STYLING_API_KEY missing")

        url = base_url.rstrip("/") + "/chat/completions"
        headers = {"Authorization": f"Bearer {api_key}"}
        timeout = httpx.Timeout(
            float(timeout_seconds if timeout_seconds is not None else self.settings.STYLING_TIMEOUT),
            connect=15.0,
        )

        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            # If an upstream model rejects response_format, gracefully retry once without it
            if resp.status_code == 400 and "response_format" in payload:
                body_lower = resp.text.lower()
                if "response_format" in body_lower or "json_schema" in body_lower or "json_object" in body_lower:
                    fallback_payload = {k: v for k, v in payload.items() if k != "response_format"}
                    resp = await client.post(url, headers=headers, json=fallback_payload)
            resp.raise_for_status()
            return resp.json()

    def _build_user_prompt(self, request: StylingRequest) -> str:
        weather = request.weather or {}
        date_line = request.target_date or weather.get("date") or date.today().isoformat()
        try:
            weekday = WEEKDAY_ZH[date.fromisoformat(date_line).weekday()]
            date_display = f"{date_line}（{weekday}）"
        except Exception:
            date_display = date_line

        lines = [
            "## 今日天气与场景",
            f"日期：{date_display}",
        ]
        if request.city_name:
            lines.append(f"地点：{_sanitize_text(request.city_name, 30)}")
        if weather:
            lines.extend(
                [
                    f"天气：{weather.get('weather_text') or '未知'}",
                    f"体感温度：{weather.get('apparent_temp_min')}°C 至 {weather.get('apparent_temp_max')}°C",
                    f"温度带：{weather.get('temperature_band_text') or ''}"
                    + (f"（{weather.get('band_description')}）" if weather.get("band_description") else ""),
                    f"降水概率：{weather.get('precipitation_probability_max') or 0}%",
                    f"风速：{weather.get('wind_speed_max') or 0} km/h",
                    f"紫外线指数：{weather.get('uv_index_max') if weather.get('uv_index_max') is not None else '-'}",
                ]
            )
            if (limits := weather.get("warmth_range")) and weather.get("warmth_core"):
                lines.append(f"建议保暖等级：{limits['min']}～{limits['max']}，优先 {weather['warmth_core']} 级")
            if weather.get("band_advice"):
                lines.append(f"穿衣提示：{weather.get('band_advice')}")
        else:
            lines.append("天气：用户未设置城市，请以温和室内外通用温度搭配。")

        lines.extend(
            [
                "",
                f"## 场合\n{request.occasion}",
                f"## 用户风格偏好\n{', '.join(request.style_hints) or '不限'}",
                "## 必须包含的单品\n" + (", ".join(x for x in request.must_include_ids if x) or "无"),
            ]
        )
        if request.user_note:
            clean_note = _sanitize_text(request.user_note, 120)
            if clean_note:
                lines.append(f"## 用户额外需求\n{clean_note}")

        if request.personal_notes:
            note_lines = []
            for note in request.personal_notes[: self.settings.WARDROBE_NOTES_MAX_COUNT]:
                content = _sanitize_text(note.get("content") or "", 300)
                if content:
                    note_lines.append(f"- {content}")
            if note_lines:
                lines.append("\n## 用户个人穿搭笔记（在满足温度和完整度前提下请尽量遵守）")
                lines.extend(note_lines)

        if request.few_shot_examples:
            lines.append("\n## 用户历史喜欢的搭配风格参考（仅供参考审美，不要照抄不存在的单品）")
            for ex in request.few_shot_examples[:2]:
                desc = " + ".join(ex.get("items") or [])
                lines.append(f"- 「{_sanitize_text(ex.get('title', ''), 20)}」：{desc}")

        lines.append("\n## 候选单品清单")
        by_slot: dict[str, list[dict]] = {}
        for c in request.candidates:
            by_slot.setdefault(c.get("slot", "other"), []).append(c)

        slot_order = ["top", "bottom", "onepiece", "outer", "shoes", "bag", "accessory"]
        for slot in slot_order + [s for s in by_slot if s not in slot_order]:
            items = by_slot.get(slot)
            if not items:
                continue
            lines.append(f"### {SLOT_LABELS.get(slot, slot)}")
            for it in items:
                name = _sanitize_text(it.get("name") or "", 40)
                cat = it.get("category_name") or ""
                color = it.get("primary_color") or "-"
                if it.get("secondary_color"):
                    color = f"{color}/{it['secondary_color']}"
                mat = it.get("material") or "-"
                warmth = it.get("warmth_level") or "不适用"
                seasons = ",".join(it.get("seasons") or []) or "-"
                occasions = ",".join(it.get("occasions") or []) or "通用"
                tags = ",".join(_sanitize_text(t, 12) for t in (it.get("tags") or [])[:4])
                tag_seg = f" | 标签:{tags}" if tags else ""
                lines.append(
                    f"- id: {it['alias']} | {name} | 品类:{cat} | 颜色:{color} | 材质:{mat} | 保暖:{warmth} | 季节:{seasons} | 场合:{occasions}{tag_seg}"
                )

        lines.append(
            f"\n## 任务\n请生成 {request.count} 套不同风格倾向的搭配方案。方案之间要有明显区分，不要只替换一件配饰。"
        )
        lines.append('输出严格 JSON：{"outfits":[{"title":"搭配名称","item_ids":["i01","i09"],"reason":"具体推荐理由"}]}')
        return "\n".join(lines)

    def _parse_outfits(self, raw: str) -> list[dict]:
        data = _extract_json(raw) or {}
        outfits = data.get("outfits")
        return list(outfits) if isinstance(outfits, list) else []


def _apply_thinking_payload(payload: dict, thinking_depth: str | None) -> bool:
    if thinking_depth is None:
        return False
    depth = resolve_thinking_depth(thinking_depth, default=DEFAULT_ASSISTANT_THINKING_DEPTH)
    if depth == ThinkingDepth.OFF:
        payload["thinking"] = {"type": "disabled"}
        payload.pop("reasoning_effort", None)
        return True
    payload["thinking"] = {"type": "enabled"}
    payload["reasoning_effort"] = depth
    return True


def _sanitize_text(text: str, max_len: int) -> str:
    cleaned = re.sub(r"[\r\n\t\x00-\x1f\x7f]+", " ", str(text or "")).strip()
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    return cleaned[:max_len]


def _extract_message_text(data: dict) -> str:
    choices = data.get("choices") or []
    if not choices:
        return ""
    content = (choices[0].get("message") or {}).get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(part.get("text", "") for part in content if isinstance(part, dict))
    return ""


def _extract_json(raw: str) -> dict | None:
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    fenced = re.search(r"```(?:json)?\s*(.+?)\s*```", raw, re.DOTALL)
    if fenced:
        try:
            parsed = json.loads(fenced.group(1))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    start, end = raw.find("{"), raw.rfind("}")
    if start != -1 and end > start:
        chunk = raw[start : end + 1]
        try:
            parsed = json.loads(chunk)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            repaired = (
                chunk.replace("，", ",").replace("：", ":").replace("“", '"').replace("”", '"')
            )
            repaired = re.sub(r",\s*([}\]])", r"\1", repaired)
            try:
                parsed = json.loads(repaired)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                return None
    return None
