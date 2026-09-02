from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.ids import uuid7
from app.models.base import Base, TimestampMixin


class WearLog(Base, TimestampMixin):
    __tablename__ = "wear_logs"
    __table_args__ = (
        CheckConstraint("log_type IN ('actual','planned','cancelled')", name="ck_wear_type"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    worn_date: Mapped[date] = mapped_column(Date, nullable=False)
    log_type: Mapped[str] = mapped_column(String(12), nullable=False)
    outfit_id: Mapped[UUID | None] = mapped_column(ForeignKey("outfits.id"))
    occasions: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    location: Mapped[str | None] = mapped_column(String(64))
    note: Mapped[str | None] = mapped_column(String(200))
    photo_image_ids: Mapped[list[UUID]] = mapped_column(ARRAY(PGUUID(as_uuid=True)), nullable=False, default=list)
    weather_snapshot: Mapped[dict | None] = mapped_column(JSONB)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    items: Mapped[list[WearLogItem]] = relationship(
        back_populates="wear_log",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    outfit = relationship("Outfit")


class WearLogItem(Base):
    __tablename__ = "wear_log_items"

    wear_log_id: Mapped[UUID] = mapped_column(
        ForeignKey("wear_logs.id", ondelete="CASCADE"), primary_key=True
    )
    item_id: Mapped[UUID] = mapped_column(ForeignKey("items.id"), primary_key=True, index=True)
    slot: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    wear_log: Mapped[WearLog] = relationship(back_populates="items")
    item = relationship("Item")
