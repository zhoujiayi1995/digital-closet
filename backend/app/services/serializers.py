from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from app.config import Settings
from app.core.security import sign_image_url
from app.domain.categories import CATEGORY_BY_ID
from app.domain.colors import color_payload
from app.models.item import ImageAsset, Item
from app.models.outfit import Outfit


def iso(dt: datetime | None) -> str | None:
    if not dt:
        return None
    return dt.astimezone().isoformat().replace("+00:00", "Z") if dt.tzinfo else dt.isoformat() + "Z"


def money(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return f"{value:.2f}"


def cost_per_wear(price: Decimal | None, wear_count: int) -> str | None:
    if price is None:
        return None
    if wear_count <= 0:
        return None
    return f"{(price / wear_count):.2f}"


def category_payload(category_id: int) -> dict:
    leaf = CATEGORY_BY_ID.get(category_id)
    if not leaf:
        return {"id": category_id, "name_zh": "未知", "path": "未知", "slot": "top"}
    parts = [leaf.name_zh]
    parent = CATEGORY_BY_ID.get(leaf.parent_id) if leaf.parent_id else None
    grand = CATEGORY_BY_ID.get(parent.parent_id) if parent and parent.parent_id else None
    if parent:
        parts.insert(0, parent.name_zh)
    if grand:
        parts.insert(0, grand.name_zh)
    return {"id": leaf.id, "name_zh": leaf.name_zh, "path": " / ".join(parts), "slot": leaf.slot, "code": leaf.code}


def image_urls(settings: Settings, asset: ImageAsset | None, user_id: UUID) -> dict | None:
    if not asset:
        return None
    return {
        "icon": sign_image_url(settings, asset.id, "100", user_id),
        "thumb": sign_image_url(settings, asset.id, "200", user_id),
        "medium": sign_image_url(settings, asset.id, "600", user_id),
        "large": sign_image_url(settings, asset.id, "1200", user_id),
    }


def serialize_item(settings: Settings, item: Item, user_id: UUID, *, detail: bool = False) -> dict:
    display = item.cutout_image or item.original_image
    data = {
        "id": str(item.id),
        "name": item.name,
        "status": item.status,
        "category": category_payload(item.category_id),
        "primary_color": color_payload(item.primary_color),
        "secondary_color": color_payload(item.secondary_color),
        "seasons": item.seasons or [],
        "occasions": item.occasions or [],
        "material": item.material,
        "brand": item.brand,
        "warmth_level": item.warmth_level,
        "purchase_price": money(item.purchase_price),
        "purchase_currency": item.purchase_currency,
        "purchase_date": item.purchase_date.isoformat() if item.purchase_date else None,
        "wear_count": item.wear_count,
        "last_worn_at": item.last_worn_at.isoformat() if item.last_worn_at else None,
        "cost_per_wear": cost_per_wear(item.purchase_price, item.wear_count),
        "tags": [{"id": str(t.id), "name": t.name} for t in (item.tags or [])],
        "image_urls": image_urls(settings, display, user_id),
        "image_dimensions": {"w": display.width, "h": display.height} if display else None,
        "segmentation_status": item.segmentation_status,
        "created_at": iso(item.created_at),
    }
    if detail:
        data.update(
            {
                "note": item.note,
                "ai_filled_fields": item.ai_filled_fields or [],
                "original_image_url": (
                    sign_image_url(settings, item.original_image.id, "original", user_id)
                    if item.original_image
                    else None
                ),
            }
        )
    return data


def resolve_outfit_cover(
    settings: Settings,
    outfit: Outfit,
    user_id: UUID,
    size: str = "600",
) -> tuple[str | None, str | None, bool, str | None]:
    """Return (active_cover_url, collage_cover_url, cover_is_ai, cover_ai_mode)."""
    state = getattr(outfit, "__dict__", {})
    loaded_cover = state.get("cover_image") if "cover_image" in state else None
    collage_id = getattr(outfit, "cover_image_id", None) or (loaded_cover.id if loaded_cover is not None else None)
    collage_url = sign_image_url(settings, collage_id, size, user_id) if collage_id else None
    featured = getattr(outfit, "featured_render", None)
    ai_asset_id = None
    if featured and featured.status == "succeeded":
        ai_asset_id = featured.image_asset_id or (featured.image_asset.id if featured.image_asset else None)
    if ai_asset_id:
        return (
            sign_image_url(settings, ai_asset_id, size, user_id),
            collage_url,
            True,
            featured.mode,
        )
    return collage_url, collage_url, False, None


def _loaded_cover_variants(outfit: Outfit) -> dict:
    """Safely inspect cover_image.variants without triggering async lazy-loads."""
    state = getattr(outfit, "__dict__", {})
    cover_image = state.get("cover_image") if "cover_image" in state else None
    variants = getattr(cover_image, "variants", None)
    return variants if isinstance(variants, dict) else {}


def resolve_outfit_cover_urls(
    settings: Settings,
    outfit: Outfit,
    user_id: UUID,
    size: str = "600",
) -> dict[str, str] | None:
    """Return theme-keyed {'dark': url, 'light': url} for an outfit's active cover."""
    active_url, _, cover_is_ai, _ = resolve_outfit_cover(settings, outfit, user_id, size=size)
    if not active_url:
        return None
    if cover_is_ai:
        return {"dark": active_url, "light": active_url}
    state = getattr(outfit, "__dict__", {})
    loaded_cover = state.get("cover_image") if "cover_image" in state else None
    collage_id = getattr(outfit, "cover_image_id", None) or (loaded_cover.id if loaded_cover is not None else None)
    if not collage_id:
        return {"dark": active_url, "light": active_url}
    variants = _loaded_cover_variants(outfit)
    dark_key = f"{size}_dark" if f"{size}_dark" in variants else size
    light_key = f"{size}_light" if f"{size}_light" in variants else size
    return {
        "dark": sign_image_url(settings, collage_id, dark_key, user_id),
        "light": sign_image_url(settings, collage_id, light_key, user_id),
    }


def serialize_outfit_list(
    settings: Settings,
    outfit: Outfit,
    user_id: UUID,
    *,
    item_count: int | None = None,
) -> dict:
    active_cover_url, collage_url, cover_is_ai, cover_ai_mode = resolve_outfit_cover(
        settings, outfit, user_id, size="600"
    )
    return {
        "id": str(outfit.id),
        "name": outfit.name,
        "occasions": outfit.occasions or [],
        "seasons": outfit.seasons or [],
        "rating": outfit.rating,
        "source": outfit.source,
        "cover_url": active_cover_url,
        "cover_urls": resolve_outfit_cover_urls(settings, outfit, user_id, size="600"),
        "collage_cover_url": collage_url,
        "cover_is_ai": cover_is_ai,
        "cover_ai_mode": cover_ai_mode,
        "featured_render_id": str(outfit.featured_render_id) if outfit.featured_render_id else None,
        "cover_status": outfit.cover_status,
        "item_count": len(outfit.layers or []) if item_count is None else item_count,
        "wear_count": outfit.wear_count,
        "last_worn_at": outfit.last_worn_at.isoformat() if outfit.last_worn_at else None,
        "created_at": iso(outfit.created_at),
    }
