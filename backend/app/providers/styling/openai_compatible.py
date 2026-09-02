from __future__ import annotations

import base64
import json
import time

import httpx

from app.config import Settings
from app.providers.styling.base import StylingProvider, StylingRequest, StylingResult

SYSTEM_PROMPT = """你是一位专业的个人穿搭顾问。你的任务是从用户衣柜中真实拥有的单品里，
挑选出适合指定天气与场合的完整搭配方案。

工作原则：
1. 你只能使用「候选单品清单」中列出的单品，严禁推荐清单之外的任何衣物。
2. 每套搭配必须引用单品的 id，id 必须与清单中的完全一致。
3. 一套完整搭配需要包含上装和下装，或者包含一件连体装（连衣裙、连体裤）。
   连体装不能与下装同时出现。
4. 同一部位不要重复：不能同时选两条裤子、两双鞋。上装允许最多两件（内搭加叠穿）。
5. 优先保证配色协调：整套颜色控制在三种以内；有印花或格纹的单品最多一件；
   无彩色（黑白灰米）可与任何颜色搭配。
6. 参考单品的保暖等级，确保整体厚度与当天体感温度匹配。
7. 每套方案给出一个不超过 12 字的名称，以及不超过 100 字的推荐理由。
   理由要具体说明为什么这样搭配适合今天的天气和场合，不要空泛地夸赞。

输出要求：
- 只输出 JSON，不要有任何解释性文字、markdown 代码块标记或前后缀。
- 严格遵循给定的 JSON 结构。
"""


class OpenAICompatibleProvider(StylingProvider):
    name = "openai_compatible"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    async def generate_outfits(self, request: StylingRequest) -> StylingResult:
        started = time.perf_counter()
        user_prompt = self._build_user_prompt(request)
        payload: dict = {
            "model": self.settings.STYLING_MODEL,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.7,
        }
        if self.settings.STYLING_USE_JSON_SCHEMA:
            payload["response_format"] = {"type": "json_object"}
        data = await self._chat(payload)
        content = data["choices"][0]["message"]["content"]
        usage = data.get("usage") or {}
        outfits = self._parse_outfits(content)
        return StylingResult(
            outfits=outfits,
            raw_response=content,
            model_name=self.settings.STYLING_MODEL,
            prompt_tokens=usage.get("prompt_tokens"),
            completion_tokens=usage.get("completion_tokens"),
            duration_ms=int((time.perf_counter() - started) * 1000),
        )

    async def recognize_attributes(self, image_bytes: bytes, categories_hint: list[dict]) -> dict:
        b64 = base64.b64encode(image_bytes).decode()
        cats = "\n".join(f"- {c['code']} {c['name_zh']}" for c in categories_hint[:80])
        payload = {
            "model": self.settings.STYLING_VISION_MODEL,
            "messages": [
                {
                    "role": "system",
                    "content": "你是服装属性识别助手。分析用户提供的单品图片，识别其属性并以 JSON 输出。只输出 JSON。",
                },
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
                        },
                        {
                            "type": "text",
                            "text": f"品类必须从以下 code 中选一个：\n{cats}\n输出 JSON：category_code, primary_color, secondary_color, material, style_tags, warmth_level, seasons, occasions, confidence",
                        },
                    ],
                },
            ],
        }
        data = await self._chat(payload)
        content = data["choices"][0]["message"]["content"]
        parsed = _extract_json(content) or {}
        return parsed

    async def health_check(self) -> bool:
        if not self.settings.STYLING_API_KEY:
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

    async def _chat(self, payload: dict) -> dict:
        if not self.settings.STYLING_API_KEY:
            raise RuntimeError("STYLING_API_KEY missing")
        async with httpx.AsyncClient(timeout=self.settings.STYLING_TIMEOUT) as client:
            resp = await client.post(
                self.settings.STYLING_BASE_URL.rstrip("/") + "/chat/completions",
                headers={"Authorization": f"Bearer {self.settings.STYLING_API_KEY}"},
                json=payload,
            )
            resp.raise_for_status()
            return resp.json()

    def _build_user_prompt(self, request: StylingRequest) -> str:
        weather = request.weather
        lines = [
            "## 今日天气",
            f"天气：{weather.get('weather_text', '')}",
            f"体感温度：{weather.get('apparent_temp_min')}°C 至 {weather.get('apparent_temp_max')}°C",
            f"温度带：{weather.get('temperature_band_text', '')}",
            f"降水概率：{weather.get('precipitation_probability_max', 0)}%",
            "",
            f"## 场合\n{request.occasion}",
            f"## 用户风格偏好\n{', '.join(request.style_hints) or '不限'}",
            "## 必须包含的单品\n" + (", ".join(request.must_include_ids) or "无"),
            "",
            "## 候选单品清单",
        ]
        by_slot: dict[str, list[dict]] = {}
        for c in request.candidates:
            by_slot.setdefault(c.get("slot", "other"), []).append(c)
        for slot, items in by_slot.items():
            lines.append(f"### {slot}")
            for it in items:
                lines.append(
                    f"- id: {it['alias']} | {it['name']} | {it.get('material') or '-'} | 保暖 {it.get('warmth_level')} | {','.join(it.get('seasons') or [])} | {','.join(it.get('occasions') or [])}"
                )
        lines.append(f"\n请生成 {request.count} 套不同风格倾向的搭配方案。")
        lines.append('输出：{"outfits":[{"title":"","item_ids":[],"reason":""}]}')
        return "\n".join(lines)

    def _parse_outfits(self, raw: str) -> list[dict]:
        data = _extract_json(raw) or {}
        return list(data.get("outfits") or [])


def _extract_json(raw: str) -> dict | None:
    import re

    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        pass
    fenced = re.search(r"```(?:json)?\s*(.+?)\s*```", raw, re.DOTALL)
    if fenced:
        try:
            return json.loads(fenced.group(1))
        except json.JSONDecodeError:
            pass
    start, end = raw.find("{"), raw.rfind("}")
    if start != -1 and end > start:
        chunk = raw[start : end + 1]
        try:
            return json.loads(chunk)
        except json.JSONDecodeError:
            repaired = (
                chunk.replace("，", ",").replace("：", ":").replace("“", '"').replace("”", '"')
            )
            repaired = re.sub(r",\s*([}\]])", r"\1", repaired)
            try:
                return json.loads(repaired)
            except json.JSONDecodeError:
                return None
    return None
