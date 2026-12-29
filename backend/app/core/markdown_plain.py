from __future__ import annotations

import re

from markdown_it import MarkdownIt
from markdown_it.rules_inline.state_inline import StateInline
from markdown_it.token import Token

ITEM_MARKER_RE = re.compile(r"\[\[\s*item:([0-9a-f-]{36})\s*\]\]", re.IGNORECASE)
_RAW_UUID_RE = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", re.IGNORECASE)
_BRACKET_ALIAS_RE = re.compile(r"\[\[\s*[a-z]\d{1,5}\s*\]\]", re.IGNORECASE)
_BARE_ALIAS_RE = re.compile(r"(?<![a-z0-9_])i\d{2,5}(?![a-z0-9_])", re.IGNORECASE)
_HEADING_NO_SPACE_RE = re.compile(r"(?m)^(\s*#{2,6})([^#\s])")
_HTML_BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_STRAY_MD_MARKERS_RE = re.compile(r"\*{2,}|~~|`+")

_BLOCK_BREAK_TOKENS = frozenset(
    {
        "paragraph_close",
        "heading_close",
        "blockquote_close",
        "list_item_close",
        "tr_close",
        "td_close",
        "th_close",
    }
)


def _is_cjk_char(ch: str) -> bool:
    code = ord(ch)
    return (
        0x4E00 <= code <= 0x9FFF
        or 0x3400 <= code <= 0x4DBF
        or 0x3040 <= code <= 0x30FF
        or 0xAC00 <= code <= 0xD7AF
        or 0xF900 <= code <= 0xFAFF
    )


def _is_cjk_punct(ch: str) -> bool:
    code = ord(ch)
    return 0x3000 <= code <= 0x303F or 0xFF01 <= code <= 0xFF60 or ch in "“”‘’—…"


class _CjkFriendlyStateInline(StateInline):
    """Relaxes CommonMark punctuation flanking rules around CJK characters/punctuation for * and ~."""

    def scanDelims(self, start: int, canSplitWord: bool):
        res = super().scanDelims(start, canSplitWord)
        if not canSplitWord or (res.can_open and res.can_close):
            return res
        last_ch = self.src[start - 1] if start > 0 else " "
        end = start + res.length
        next_ch = self.src[end] if end < self.posMax else " "
        can_open = res.can_open or (
            not next_ch.isspace() and (_is_cjk_char(last_ch) or _is_cjk_punct(next_ch))
        )
        can_close = res.can_close or (
            not last_ch.isspace() and (_is_cjk_char(next_ch) or _is_cjk_punct(last_ch))
        )
        return type(res)(can_open, can_close, res.length)


def _build_parser() -> MarkdownIt:
    md = MarkdownIt("commonmark").enable(["table", "strikethrough"])
    md.inline.State = _CjkFriendlyStateInline
    return md


_MD_PARSER = _build_parser()


def _collect_plain_text(tokens: list[Token], out: list[str]) -> None:
    for tok in tokens:
        ttype = tok.type
        if ttype == "inline":
            if tok.children:
                _collect_plain_text(tok.children, out)
        elif ttype in ("text", "code_inline"):
            if tok.content:
                out.append(tok.content)
        elif ttype in ("softbreak", "hardbreak"):
            out.append(" ")
        elif ttype == "image":
            if tok.children:
                _collect_plain_text(tok.children, out)
        elif ttype in ("fence", "code_block"):
            if ttype == "fence" and tok.info.strip().lower().startswith("closet-actions"):
                continue
            if tok.content:
                out.append(tok.content)
                out.append(" ")
        elif ttype == "html_inline":
            if _HTML_BR_RE.search(tok.content or ""):
                out.append(" ")
        elif ttype == "html_block":
            stripped = _HTML_TAG_RE.sub(" ", _HTML_BR_RE.sub(" ", tok.content or ""))
            if stripped:
                out.append(stripped)
        elif ttype in _BLOCK_BREAK_TOKENS:
            out.append(" ")


def strip_item_markers(text: str) -> str:
    """Short aliases have no meaning outside their original turn."""
    cleaned = _BRACKET_ALIAS_RE.sub("", ITEM_MARKER_RE.sub("", text))
    return _BARE_ALIAS_RE.sub("该单品", _RAW_UUID_RE.sub("该单品", cleaned))


def markdown_to_plain_text(text: str, *, keep_item_markers: bool = False) -> str:
    """Parse Markdown via CommonMark/GFM tokens and return clean single-line plain text."""
    cleaned = (text or "").strip()
    if not cleaned:
        return ""
    cleaned = _HEADING_NO_SPACE_RE.sub(r"\1 \2", cleaned)
    tokens = _MD_PARSER.parse(cleaned)
    parts: list[str] = []
    _collect_plain_text(tokens, parts)
    plain = "".join(parts)
    plain = _STRAY_MD_MARKERS_RE.sub("", plain)
    if not keep_item_markers:
        plain = strip_item_markers(plain)
    return re.sub(r"\s+", " ", plain).strip()


def format_session_preview(text: str, max_len: int = 60) -> str:
    return markdown_to_plain_text(text)[:max_len].strip()
