"""Add daily AI suggestions table for wardrobe advisor and note templates

Revision ID: 0006_assistant_daily_suggestions
Revises: 0005_wardrobe_assistant
Create Date: 2026-12-25
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0006_assistant_daily_suggestions"
down_revision = "0005_wardrobe_assistant"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    tables = set(insp.get_table_names())

    if "assistant_daily_suggestions" not in tables:
        op.create_table(
            "assistant_daily_suggestions",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
            sa.Column(
                "user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("target_date", sa.Date(), nullable=False),
            sa.Column("generation_mode", sa.String(16), nullable=False, server_default="ai"),
            sa.Column(
                "quick_prompts",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'[]'::jsonb"),
            ),
            sa.Column(
                "note_templates",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'[]'::jsonb"),
            ),
            sa.Column(
                "context_summary",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'{}'::jsonb"),
            ),
            sa.Column("model_name", sa.String(64), nullable=True),
            sa.Column("prompt_tokens", sa.Integer(), nullable=True),
            sa.Column("completion_tokens", sa.Integer(), nullable=True),
            sa.Column("latency_ms", sa.Integer(), nullable=True),
            sa.Column("refresh_count", sa.SmallInteger(), nullable=False, server_default="0"),
            sa.Column("generated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("user_id", "target_date", name="uq_assistant_daily_user_date"),
            sa.CheckConstraint("generation_mode IN ('ai','fallback')", name="ck_assistant_daily_mode"),
        )
        op.create_index("ix_assistant_daily_suggestions_user_id", "assistant_daily_suggestions", ["user_id"])
        op.create_index(
            "idx_assistant_daily_user_date_desc",
            "assistant_daily_suggestions",
            ["user_id", sa.text("target_date DESC")],
        )


def downgrade() -> None:
    insp = sa.inspect(op.get_bind())
    tables = set(insp.get_table_names())

    if "assistant_daily_suggestions" in tables:
        op.drop_table("assistant_daily_suggestions")
