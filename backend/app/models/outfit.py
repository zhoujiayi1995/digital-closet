from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, SmallInteger, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Numeric

from app.core.ids import uuid7
from app.models.base import Base, TimestampMixin


class Outfit(Base, TimestampMixin):
    __tablename__ = "outfits"
    __table_args__ = (
        CheckConstraint("rating IS NULL OR (rating BETWEEN 1 AND 5)", name="ck_outfit_rating"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(50), nullable=False)
    occasions: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    seasons: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    rating: Mapped[int | None] = mapped_column(SmallInteger)
    canvas_background: Mapped[str] = mapped_column(String(16), nullable=False, default="kinari")
    cover_image_id: Mapped[UUID | None] = mapped_column(ForeignKey("image_assets.id"))
    cover_status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="manual")
    wear_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_worn_at: Mapped[date | None] = mapped_column(Date)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    undo_token: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    undo_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    layers: Mapped[list[OutfitLayer]] = relationship(
        back_populates="outfit",
        cascade="all, delete-orphan",
        order_by="OutfitLayer.z_index",
        lazy="selectin",
    )
    cover_image = relationship("ImageAsset", foreign_keys=[cover_image_id])


class OutfitLayer(Base):
    __tablename__ = "outfit_layers"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    outfit_id: Mapped[UUID] = mapped_column(ForeignKey("outfits.id", ondelete="CASCADE"), nullable=False)
    item_id: Mapped[UUID] = mapped_column(ForeignKey("items.id"), nullable=False, index=True)
    z_index: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    pos_x: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    pos_y: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    width: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    height: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    rotation: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False, default=0)
    flip_h: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    outfit: Mapped[Outfit] = relationship(back_populates="layers")
    item = relationship("Item")
