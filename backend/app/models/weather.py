from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import CheckConstraint, Date, DateTime, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import Numeric

from app.core.ids import uuid7
from app.models.base import Base


class WeatherCache(Base):
    __tablename__ = "weather_cache"
    __table_args__ = (
        UniqueConstraint("grid_lat", "grid_lon", "data_type", "date_key", name="uq_weather_grid"),
        CheckConstraint("data_type IN ('current','forecast','archive')", name="ck_weather_type"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    grid_lat: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False)
    grid_lon: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False)
    data_type: Mapped[str] = mapped_column(String(12), nullable=False)
    date_key: Mapped[date | None] = mapped_column(Date)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    provider: Mapped[str] = mapped_column(String(24), nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
