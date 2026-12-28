from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.orm import selectinload

from app.core.pagination import decode_cursor
from app.domain.categories import CATEGORY_SEED
from app.domain.styling import NON_THERMAL_IDS, STYLING_IDS, WEATHER_SENSITIVE_IDS
from app.models.item import Category, ImageAsset, Item, ItemTag, Tag
from app.repositories.base import UserScopedRepo


class ItemRepo(UserScopedRepo[Item]):
    model = Item

    async def get_with_relations(self, item_id: UUID, *, lock: bool = False) -> Item | None:
        stmt = (
            self._base()
            .where(Item.id == item_id)
            .options(
                selectinload(Item.category),
                selectinload(Item.tags),
                selectinload(Item.original_image),
                selectinload(Item.cutout_image),
            )
        )
        if lock:
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        return (await self.session.execute(stmt)).scalar_one_or_none()

    def filter_stmt(self, **filters: object) -> Select[tuple[Item]]:
        stmt = self._base().options(
            selectinload(Item.category),
            selectinload(Item.tags),
            selectinload(Item.cutout_image),
            selectinload(Item.original_image),
        )
        statuses = filters.get("status")
        if statuses:
            stmt = stmt.where(Item.status.in_(list(statuses)))  # type: ignore[arg-type]
        else:
            stmt = stmt.where(Item.status.in_(["processing", "review_failed", "pending_review", "active"]))

        q = filters.get("q")
        if q:
            like = f"%{q}%"
            tag_ids = select(ItemTag.item_id).join(Tag).where(
                Tag.user_id == self.user_id, Tag.name.ilike(like)
            )
            stmt = stmt.where(
                or_(
                    Item.name.ilike(like),
                    Item.brand.ilike(like),
                    Item.note.ilike(like),
                    Item.id.in_(tag_ids),
                )
            )

        category_ids = filters.get("category_ids")
        if category_ids:
            expanded = _expand_category_ids([int(c) for c in category_ids])  # type: ignore[arg-type]
            stmt = stmt.where(Item.category_id.in_(expanded))
        slots = filters.get("slots")
        if slots:
            stmt = stmt.join(Category, Item.category_id == Category.id).where(Category.slot.in_(list(slots)))  # type: ignore[arg-type]
        colors = filters.get("colors")
        if colors:
            stmt = stmt.where(or_(Item.primary_color.in_(list(colors)), Item.secondary_color.in_(list(colors))))  # type: ignore[arg-type]
        seasons = filters.get("seasons")
        if seasons:
            stmt = stmt.where(Item.seasons.overlap(list(seasons)))  # type: ignore[arg-type]
        occasions = filters.get("occasions")
        if occasions:
            stmt = stmt.where(Item.occasions.overlap(list(occasions)))  # type: ignore[arg-type]
        brands = filters.get("brands")
        if brands:
            stmt = stmt.where(Item.brand.in_(list(brands)))  # type: ignore[arg-type]
        tag_ids_f = filters.get("tag_ids")
        if tag_ids_f:
            stmt = stmt.where(Item.id.in_(select(ItemTag.item_id).where(ItemTag.tag_id.in_(list(tag_ids_f)))))  # type: ignore[arg-type]
        warmth = filters.get("warmth_levels")
        if warmth:
            stmt = stmt.where(Item.warmth_level.in_(list(warmth)))  # type: ignore[arg-type]
        warmth_min = filters.get("warmth_min")
        warmth_max = filters.get("warmth_max")
        if filters.get("weather_suitable"):
            # Weather recommendations use category defaults. Manual filters stay literal.
            if not slots:
                stmt = stmt.join(Category, Item.category_id == Category.id)
            effective = func.coalesce(Item.warmth_level, Category.default_warmth, 2)
            stmt = stmt.where(
                Item.status == "active",
                Item.category_id.in_(STYLING_IDS),
                or_(
                    Item.category_id.in_(NON_THERMAL_IDS),
                    effective.between(
                        int(warmth_min) if warmth_min is not None else 1,
                        int(warmth_max) if warmth_max is not None else 5,
                    ),
                ),
            )
            if filters.get("avoid_suede"):
                stmt = stmt.where(
                    or_(
                        Item.category_id.not_in(WEATHER_SENSITIVE_IDS),
                        Item.material.is_distinct_from("suede"),
                    )
                )
        else:
            if warmth_min is not None:
                stmt = stmt.where(Item.warmth_level >= int(warmth_min))  # type: ignore[arg-type]
            if warmth_max is not None:
                stmt = stmt.where(Item.warmth_level <= int(warmth_max))  # type: ignore[arg-type]
        if filters.get("never_worn"):
            stmt = stmt.where(Item.wear_count == 0)
        price_min = filters.get("price_min")
        price_max = filters.get("price_max")
        if price_min is not None:
            stmt = stmt.where(Item.purchase_price >= price_min)
        if price_max is not None:
            stmt = stmt.where(Item.purchase_price <= price_max)

        sort = str(filters.get("sort") or "-created_at")
        if sort == "-created_at":
            stmt = stmt.order_by(Item.created_at.desc(), Item.id.desc())
        elif sort == "-last_worn_at":
            stmt = stmt.order_by(Item.last_worn_at.desc().nulls_last(), Item.id.desc())
        elif sort == "-wear_count":
            stmt = stmt.order_by(Item.wear_count.desc(), Item.id.desc())
        elif sort == "wear_count":
            stmt = stmt.order_by(Item.wear_count.asc(), Item.id.asc())
        elif sort == "-purchase_price":
            stmt = stmt.order_by(Item.purchase_price.desc().nulls_last(), Item.id.desc())
        elif sort == "-purchase_date":
            stmt = stmt.order_by(Item.purchase_date.desc().nulls_last(), Item.id.desc())
        else:
            stmt = stmt.order_by(Item.created_at.desc(), Item.id.desc())
        return stmt

    async def list_page(self, *, limit: int, cursor: str | None, **filters: object) -> tuple[list[Item], bool, int | None]:
        stmt = self.filter_stmt(**filters)
        total = None
        if not cursor:
            total = (await self.session.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
        else:
            data = decode_cursor(cursor)
            if "o" in data:
                stmt = stmt.offset(max(0, int(data["o"])))
            else:
                created = datetime.fromisoformat(data["t"])
                last_id = UUID(data["id"])
                stmt = stmt.where(
                    or_(
                        Item.created_at < created,
                        and_(Item.created_at == created, Item.id < last_id),
                    )
                )
        rows = (await self.session.execute(stmt.limit(limit + 1))).scalars().all()
        has_more = len(rows) > limit
        return list(rows[:limit]), has_more, total

    async def count_active(self) -> int:
        stmt = select(func.count()).select_from(Item).where(
            Item.user_id == self.user_id, Item.deleted_at.is_(None), Item.status == "active"
        )
        return (await self.session.execute(stmt)).scalar_one()


class TagRepo(UserScopedRepo[Tag]):
    model = Tag

    async def list_all(self) -> list[Tag]:
        stmt = self._base().order_by(Tag.usage_count.desc(), Tag.created_at.desc())
        return list((await self.session.execute(stmt)).scalars().all())

    async def get_by_name(self, name: str) -> Tag | None:
        stmt = self._base().where(Tag.name == name)
        return (await self.session.execute(stmt)).scalar_one_or_none()


class ImageAssetRepo(UserScopedRepo[ImageAsset]):
    model = ImageAsset

    async def get_including_deleted(self, image_id: UUID) -> ImageAsset | None:
        stmt = select(ImageAsset).where(ImageAsset.id == image_id, ImageAsset.user_id == self.user_id)
        return (await self.session.execute(stmt)).scalar_one_or_none()


def _expand_category_ids(ids: list[int]) -> list[int]:
    children: dict[int, list[int]] = {}
    for c in CATEGORY_SEED:
        if c.parent_id is not None:
            children.setdefault(c.parent_id, []).append(c.id)
    out: set[int] = set()
    stack = list(ids)
    while stack:
        cid = stack.pop()
        if cid in out:
            continue
        out.add(cid)
        stack.extend(children.get(cid, []))
    return list(out)
