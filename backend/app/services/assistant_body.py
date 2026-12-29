"""Structured advisor replies.

The model returns a JSON document. Real wardrobe items appear only as item
spans that carry a short alias. Grounding replaces those aliases with stored
item ids and derives a plain-text copy that contains names, never ids.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from app.core.markdown_plain import ITEM_MARKER_RE, markdown_to_plain_text, strip_item_markers
from app.providers.styling.openai_compatible import _extract_json

MAX_BLOCKS = 30
MAX_LIST_ITEMS = 12
MAX_SPANS = 60
MAX_TEXT = 800
ALLOWED_MARKS = frozenset({"strong", "em"})
ALLOWED_BLOCKS = frozenset({"paragraph", "heading", "bullet_list", "ordered_list"})


def parse_advisor_document(raw: str) -> dict | None:
    try:
        parsed = _extract_json(raw or "")
    except (ValueError, RecursionError):
        return None
    if not isinstance(parsed, dict) or not isinstance(parsed.get("blocks"), list):
        return None
    return parsed


def legacy_advisor_reply(content: str, referenced_items: list[dict]) -> tuple[str, dict | None]:
    """Resolve old UUID markers only against this message's authorized display items."""
    text = markdown_to_plain_text(content, keep_item_markers=True)
    by_id = {item["id"].lower(): item for item in referenced_items}
    spans = []
    start = 0
    for match in ITEM_MARKER_RE.finditer(text):
        item = by_id.get(match[1].lower())
        if not item:
            continue
        prefix = strip_item_markers(text[start:match.start()])
        # Older replies often put the name immediately before its marker.
        prefix = prefix.removesuffix(item["name"])
        if prefix:
            spans.append({"type": "text", "text": prefix})
        spans.append({"type": "item", "item_id": item["id"]})
        start = match.end()
    if not spans:
        return strip_item_markers(text), None
    tail = strip_item_markers(text[start:])
    if tail:
        spans.append({"type": "text", "text": tail})
    plain = "".join(
        span["text"] if span["type"] == "text" else by_id[span["item_id"].lower()]["name"]
        for span in spans
    )
    return plain, {"blocks": [{"type": "paragraph", "spans": spans}]}


def text_marks(raw: object) -> list[str]:
    if not isinstance(raw, list):
        return []
    return [mark for mark in raw if isinstance(mark, str) and mark in ALLOWED_MARKS]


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
    if not isinstance(kind, str) or kind not in ALLOWED_BLOCKS:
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
    raw_items = raw_block.get("items")
    if not isinstance(raw_items, list):
        return None
    items = []
    for raw_item in raw_items[:MAX_LIST_ITEMS]:
        if not isinstance(raw_item, dict):
            continue
        spans = _ground_spans(raw_item.get("spans"), registry, referenced, seen)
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
        alias = raw.get("alias")
        item = registry.resolve(alias) if isinstance(alias, str) else None
        if item is None:
            return None
        item_id = str(item.id)
        if item_id not in seen:
            seen.add(item_id)
            referenced.append(item_id)
        return {"type": "item", "item_id": item_id}
    if raw.get("type") != "text" or not isinstance(raw.get("text"), str):
        return None
    text = raw["text"].replace("\x00", "").strip("\r")
    text = text[:MAX_TEXT]
    if not text:
        return None
    marks = text_marks(raw.get("marks"))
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
