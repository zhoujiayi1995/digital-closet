"""Structured advisor replies.

The model returns a JSON document. Real wardrobe items appear only as item
spans that carry a short alias. Grounding replaces those aliases with stored
item ids and derives a plain-text copy that contains names, never ids.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from app.providers.styling.openai_compatible import _extract_json

MAX_BLOCKS = 30
MAX_LIST_ITEMS = 12
MAX_SPANS = 60
MAX_TEXT = 800
ALLOWED_MARKS = frozenset({"strong", "em"})
ALLOWED_BLOCKS = frozenset({"paragraph", "heading", "bullet_list", "ordered_list"})


def parse_advisor_document(raw: str) -> dict | None:
    parsed = _extract_json(raw or "")
    if not isinstance(parsed, dict) or not isinstance(parsed.get("blocks"), list):
        return None
    return parsed


def fallback_document(text: str) -> dict:
    cleaned = (text or "").strip()
    blocks = []
    if cleaned:
        blocks.append({"type": "paragraph", "spans": [{"type": "text", "text": cleaned[:MAX_TEXT]}]})
    return {"blocks": blocks}


def ground_advisor_document(document: dict, registry: Any) -> tuple[dict, list[str], str]:
    referenced: list[str] = []
    seen: set[str] = set()
    blocks: list[dict] = []
    for raw_block in (document.get("blocks") or [])[:MAX_BLOCKS]:
        block = _ground_block(raw_block, registry, referenced, seen)
        if block:
            blocks.append(block)
    body = {"blocks": blocks}
    return body, referenced, plain_text_from_body(body, registry)


def plain_text_from_body(body: dict, registry: Any) -> str:
    parts: list[str] = []
    for block in body.get("blocks") or []:
        kind = block.get("type")
        if kind in {"paragraph", "heading"}:
            parts.append(_plain_spans(block.get("spans") or [], registry))
        elif kind in {"bullet_list", "ordered_list"}:
            for item in block.get("items") or []:
                parts.append(_plain_spans(item.get("spans") or [], registry))
    return "".join(part for part in parts if part).strip()


def _ground_block(
    raw_block: Any,
    registry: Any,
    referenced: list[str],
    seen: set[str],
) -> dict | None:
    if not isinstance(raw_block, dict):
        return None
    kind = raw_block.get("type")
    if kind not in ALLOWED_BLOCKS:
        return None
    if kind in {"paragraph", "heading"}:
        spans = _ground_spans(raw_block.get("spans"), registry, referenced, seen)
        if not spans:
            return None
        block: dict[str, Any] = {"type": kind, "spans": spans}
        if kind == "heading":
            level = raw_block.get("level")
            block["level"] = level if isinstance(level, int) and 2 <= level <= 4 else 3
        return block
    items = []
    for raw_item in (raw_block.get("items") or [])[:MAX_LIST_ITEMS]:
        spans = _ground_spans((raw_item or {}).get("spans") if isinstance(raw_item, dict) else None, registry, referenced, seen)
        if spans:
            items.append({"spans": spans})
    if not items:
        return None
    return {"type": kind, "items": items}


def _ground_spans(
    raw_spans: Any,
    registry: Any,
    referenced: list[str],
    seen: set[str],
) -> list[dict]:
    if not isinstance(raw_spans, list):
        return []
    spans: list[dict] = []
    for raw in raw_spans[:MAX_SPANS]:
        span = _ground_span(raw, registry, referenced, seen)
        if not span:
            continue
        previous = spans[-1] if spans else None
        if (
            previous
            and previous["type"] == "text"
            and span["type"] == "text"
            and previous.get("marks") == span.get("marks")
        ):
            previous["text"] += span["text"]
            continue
        spans.append(span)
    return spans


def _ground_span(
    raw: Any,
    registry: Any,
    referenced: list[str],
    seen: set[str],
) -> dict | None:
    if not isinstance(raw, dict):
        return None
    if raw.get("type") == "item":
        item = registry.resolve(str(raw.get("alias") or ""))
        if item is None:
            return None
        item_id = str(item.id)
        if item_id not in seen:
            seen.add(item_id)
            referenced.append(item_id)
        return {"type": "item", "item_id": item_id}
    if raw.get("type") != "text":
        return None
    text = str(raw.get("text") or "").replace("\x00", "").strip("\r")
    text = text[:MAX_TEXT]
    if not text:
        return None
    marks = [mark for mark in (raw.get("marks") or []) if mark in ALLOWED_MARKS]
    span: dict[str, Any] = {"type": "text", "text": text}
    if marks:
        span["marks"] = marks
    return span


def _plain_spans(spans: list[dict], registry: Any) -> str:
    parts: list[str] = []
    for span in spans:
        if span.get("type") == "text":
            parts.append(str(span.get("text") or ""))
            continue
        try:
            item = registry.item_for_id(UUID(str(span.get("item_id"))))
        except ValueError:
            item = None
        if item is not None and getattr(item, "name", None):
            parts.append(str(item.name))
    return "".join(parts)
