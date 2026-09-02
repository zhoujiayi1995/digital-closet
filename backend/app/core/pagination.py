from __future__ import annotations

import base64
import json
from datetime import datetime
from typing import Any
from uuid import UUID


def encode_cursor(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, default=str, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(cursor: str) -> dict[str, Any]:
    padding = "=" * (-len(cursor) % 4)
    raw = base64.urlsafe_b64decode(cursor + padding)
    return json.loads(raw)


def item_cursor(created_at: datetime, item_id: UUID) -> str:
    return encode_cursor({"t": created_at.isoformat(), "id": str(item_id)})
