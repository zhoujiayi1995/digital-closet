from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.ids import uuid7
from app.models.base import Base


class AISuggestion(Base):
    __tablename__ = "ai_suggestions"
    __table_args__ = (
        CheckConstraint("generation_mode IN ('model','rule')", name="ck_gen_mode"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    target_date: Mapped[date] = mapped_column(Date, nullable=False)
    request_context: Mapped[dict] = mapped_column(JSONB, nullable=False)
    candidate_item_ids: Mapped[list[UUID]] = mapped_column(ARRAY(PGUUID(as_uuid=True)), nullable=False, default=list)
    provider: Mapped[str] = mapped_column(String(24), nullable=False)
    model_name: Mapped[str] = mapped_column(String(48), nullable=False)
    generation_mode: Mapped[str] = mapped_column(String(12), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    error_code: Mapped[str | None] = mapped_column(String(48))
    prompt_version: Mapped[str | None] = mapped_column(String(24))
    raw_response: Mapped[str | None] = mapped_column(Text)
    warnings: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list, server_default=text("'{}'::text[]"))
    prompt_tokens: Mapped[int | None] = mapped_column(Integer)
    completion_tokens: Mapped[int | None] = mapped_column(Integer)
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    retry_count: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    outfits: Mapped[list[AISuggestionOutfit]] = relationship(
        back_populates="suggestion",
        cascade="all, delete-orphan",
        order_by="AISuggestionOutfit.display_order",
        lazy="selectin",
    )


class AISuggestionOutfit(Base):
    __tablename__ = "ai_suggestion_outfits"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    suggestion_id: Mapped[UUID] = mapped_column(ForeignKey("ai_suggestions.id", ondelete="CASCADE"), nullable=False)
    title: Mapped[str] = mapped_column(String(50), nullable=False)
    reason: Mapped[str] = mapped_column(String(300), nullable=False)
    display_order: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    adopted_outfit_id: Mapped[UUID | None] = mapped_column(ForeignKey("outfits.id"))
    adopted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    suggestion: Mapped[AISuggestion] = relationship(back_populates="outfits")
    items: Mapped[list[AISuggestionItem]] = relationship(
        back_populates="suggestion_outfit",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class AISuggestionItem(Base):
    __tablename__ = "ai_suggestion_items"

    suggestion_outfit_id: Mapped[UUID] = mapped_column(
        ForeignKey("ai_suggestion_outfits.id", ondelete="CASCADE"), primary_key=True
    )
    item_id: Mapped[UUID] = mapped_column(ForeignKey("items.id"), primary_key=True)
    slot: Mapped[str] = mapped_column(String(16), nullable=False)

    suggestion_outfit: Mapped[AISuggestionOutfit] = relationship(back_populates="items")
    item = relationship("Item")


class AIFeedback(Base):
    __tablename__ = "ai_feedbacks"
    __table_args__ = (
        CheckConstraint("sentiment IN ('like','dislike')", name="ck_sentiment"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    suggestion_outfit_id: Mapped[UUID] = mapped_column(ForeignKey("ai_suggestion_outfits.id"), nullable=False)
    sentiment: Mapped[str] = mapped_column(String(8), nullable=False)
    reason_code: Mapped[str | None] = mapped_column(String(24))
    disliked_item_id: Mapped[UUID | None] = mapped_column(ForeignKey("items.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
