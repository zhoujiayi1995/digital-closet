from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, SmallInteger, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ARRAY, UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Numeric

from app.core.ids import uuid7
from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.item import ImageAsset


class User(Base, TimestampMixin):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("email", name="uq_users_email"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    profile: Mapped[UserProfile] = relationship(back_populates="user", uselist=False)
    settings: Mapped[UserSettings] = relationship(back_populates="user", uselist=False)


class UserProfile(Base, TimestampMixin):
    __tablename__ = "user_profiles"
    __table_args__ = (
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_profile_latlon",
        ),
        CheckConstraint("height_cm IS NULL OR (height_cm BETWEEN 80 AND 250)", name="ck_height"),
        CheckConstraint("weight_kg IS NULL OR (weight_kg BETWEEN 20 AND 300)", name="ck_weight"),
        CheckConstraint("gender_preference IN ('female','male','neutral')", name="ck_gender"),
    )

    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    nickname: Mapped[str] = mapped_column(String(20), nullable=False)
    avatar_path: Mapped[str | None] = mapped_column(String(512))
    portrait_image_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("image_assets.id", ondelete="SET NULL", name="fk_user_profiles_portrait_image")
    )
    gender_preference: Mapped[str] = mapped_column(String(16), nullable=False, default="neutral")
    height_cm: Mapped[int | None] = mapped_column(SmallInteger)
    weight_kg: Mapped[int | None] = mapped_column(SmallInteger)
    style_tags: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    city_name: Mapped[str | None] = mapped_column(String(64))
    latitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6))
    longitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6))
    timezone: Mapped[str | None] = mapped_column(String(64))
    onboarding_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    user: Mapped[User] = relationship(back_populates="profile")
    portrait_image: Mapped[ImageAsset | None] = relationship(
        "ImageAsset",
        foreign_keys=[portrait_image_id],
        lazy="selectin",
    )


class UserSettings(Base, TimestampMixin):
    __tablename__ = "user_settings"
    __table_args__ = (
        CheckConstraint("theme_mode IN ('light','dark','system')", name="ck_theme"),
        CheckConstraint("temperature_unit IN ('C','F')", name="ck_temp_unit"),
        CheckConstraint("week_start IN (0,1)", name="ck_week_start"),
        CheckConstraint("dormant_threshold_days IN (30,60,90,180,365)", name="ck_dormant"),
        CheckConstraint("upload_cloud_mode IN ('ask','always','never')", name="ck_upload_cloud_mode"),
        CheckConstraint("render_quality IN ('standard','high')", name="ck_render_quality"),
        CheckConstraint(
            "assistant_thinking_depth IN ('off','low','high','max')",
            name="ck_assistant_thinking_depth",
        ),
    )

    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    theme_mode: Mapped[str] = mapped_column(String(8), nullable=False, default="system")
    temperature_unit: Mapped[str] = mapped_column(String(1), nullable=False, default="C")
    week_start: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=1)
    dormant_threshold_days: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=365, server_default="365"
    )
    canvas_background: Mapped[str] = mapped_column(String(16), nullable=False, default="grid_dark")
    ai_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    daily_ai_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    # Remembered answer to "send new photos to the cloud?"; ai_enabled still overrides it.
    upload_cloud_mode: Mapped[str] = mapped_column(String(8), nullable=False, default="ask", server_default="ask")
    # Outfit AI render model tier: "standard" (gpt-image-2.6-flare) or "high" (gpt-image-2.6-sunburst).
    render_quality: Mapped[str] = mapped_column(
        String(16), nullable=False, default="standard", server_default="standard"
    )
    # Advisor chat thinking depth: "off" | "low" | "high" | "max".
    assistant_thinking_depth: Mapped[str] = mapped_column(
        String(8), nullable=False, default="high", server_default="high"
    )

    user: Mapped[User] = relationship(back_populates="settings")


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"
    __table_args__ = (UniqueConstraint("token_hash", name="uq_refresh_token_hash"),)

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    family_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False, default=uuid7)
    token_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    device_label: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default="now()")


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"
    __table_args__ = (UniqueConstraint("token_hash", name="uq_password_reset_token_hash"),)

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    request_ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default="now()")
