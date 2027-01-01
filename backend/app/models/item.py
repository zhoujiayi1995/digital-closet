from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Numeric

from app.core.ids import uuid7
from app.models.base import Base, TimestampMixin


class Category(Base):
    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"))
    level: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    name_zh: Mapped[str] = mapped_column(String(32), nullable=False)
    default_warmth: Mapped[int | None] = mapped_column(SmallInteger)
    default_seasons: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    slot: Mapped[str] = mapped_column(String(16), nullable=False)
    sort_order: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class ImageAsset(Base):
    __tablename__ = "image_assets"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(32), nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    variants: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    checksum: Mapped[str | None] = mapped_column(String(64), index=True)
    visual_hash: Mapped[str | None] = mapped_column(String(80), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Tag(Base):
    __tablename__ = "tags"
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_tag_user_name"),)

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(20), nullable=False)
    usage_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class ItemTag(Base):
    __tablename__ = "item_tags"

    item_id: Mapped[UUID] = mapped_column(ForeignKey("items.id"), primary_key=True)
    tag_id: Mapped[UUID] = mapped_column(ForeignKey("tags.id"), primary_key=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Item(Base, TimestampMixin):
    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint(
            "status IN ('processing','review_failed','pending_review','active','stored','pending_disposal','disposed')",
            name="ck_item_status",
        ),
        CheckConstraint("purchase_price IS NULL OR purchase_price >= 0", name="ck_price"),
        CheckConstraint("warmth_level IS NULL OR (warmth_level BETWEEN 1 AND 5)", name="ck_warmth"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(50), nullable=False, default="")
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="processing")
    primary_color: Mapped[str | None] = mapped_column(String(24))
    secondary_color: Mapped[str | None] = mapped_column(String(24))
    seasons: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    occasions: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    material: Mapped[str | None] = mapped_column(String(32))
    brand: Mapped[str | None] = mapped_column(String(30))
    # Retired: no longer read or written, kept only to avoid a migration.
    size_label: Mapped[str | None] = mapped_column(String(10))
    purchase_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    purchase_currency: Mapped[str] = mapped_column(String(3), nullable=False, default="CNY")
    purchase_date: Mapped[date | None] = mapped_column(Date)
    warmth_level: Mapped[int | None] = mapped_column(SmallInteger)
    note: Mapped[str | None] = mapped_column(String(500))
    wear_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_worn_at: Mapped[date | None] = mapped_column(Date)
    ai_filled_fields: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    original_image_id: Mapped[UUID | None] = mapped_column(ForeignKey("image_assets.id"))
    cutout_image_id: Mapped[UUID | None] = mapped_column(ForeignKey("image_assets.id"))
    segmentation_status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    segmentation_error: Mapped[str | None] = mapped_column(String(64))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    undo_token: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    undo_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    category: Mapped[Category] = relationship()
    original_image: Mapped[ImageAsset | None] = relationship(foreign_keys=[original_image_id])
    cutout_image: Mapped[ImageAsset | None] = relationship(foreign_keys=[cutout_image_id])
    tags: Mapped[list[Tag]] = relationship(secondary="item_tags", lazy="selectin")
