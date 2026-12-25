"""Add wardrobe knowledge notes and AI assistant tables

Revision ID: 0005_wardrobe_assistant
Revises: 0004_upload_cloud_mode
Create Date: 2026-12-24
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0005_wardrobe_assistant"
down_revision = "0004_upload_cloud_mode"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    tables = set(insp.get_table_names())

    if "wardrobe_notes" not in tables:
        op.create_table(
            "wardrobe_notes",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
            sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("category", sa.String(20), nullable=False, server_default="style"),
            sa.Column("title", sa.String(40), nullable=False),
            sa.Column("content", sa.String(300), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("source", sa.String(16), nullable=False, server_default="manual"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
            sa.CheckConstraint(
                "category IN ('body_fit','taboo','style','occasion','care_other')",
                name="ck_wardrobe_note_category",
            ),
            sa.CheckConstraint(
                "source IN ('manual','assistant')",
                name="ck_wardrobe_note_source",
            ),
        )
        op.create_index("ix_wardrobe_notes_user_id", "wardrobe_notes", ["user_id"])
        op.create_index(
            "idx_wardrobe_notes_user_active",
            "wardrobe_notes",
            ["user_id", "is_active", sa.text("created_at DESC")],
            postgresql_where=sa.text("deleted_at IS NULL"),
        )

    if "assistant_sessions" not in tables:
        op.create_table(
            "assistant_sessions",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
            sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("title", sa.String(60), nullable=False, server_default="新对话"),
            sa.Column("message_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("last_message_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_assistant_sessions_user_id", "assistant_sessions", ["user_id"])
        op.create_index(
            "idx_assistant_sessions_user_last",
            "assistant_sessions",
            ["user_id", sa.text("last_message_at DESC")],
        )

    if "assistant_messages" not in tables:
        op.create_table(
            "assistant_messages",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
            sa.Column(
                "session_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("assistant_sessions.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("role", sa.String(12), nullable=False),
            sa.Column("content", sa.Text(), nullable=False, server_default=""),
            sa.Column(
                "focused_item_ids",
                postgresql.ARRAY(postgresql.UUID(as_uuid=True)),
                nullable=False,
                server_default=sa.text("'{}'::uuid[]"),
            ),
            sa.Column(
                "attachment_image_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("image_assets.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "structured_payload",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'{}'::jsonb"),
            ),
            sa.Column(
                "tool_traces",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'[]'::jsonb"),
            ),
            sa.Column("model_name", sa.String(64), nullable=True),
            sa.Column("prompt_tokens", sa.Integer(), nullable=True),
            sa.Column("completion_tokens", sa.Integer(), nullable=True),
            sa.Column("latency_ms", sa.Integer(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("role IN ('user','assistant')", name="ck_assistant_message_role"),
        )
        op.create_index("ix_assistant_messages_user_id", "assistant_messages", ["user_id"])
        op.create_index(
            "idx_assistant_messages_session_created",
            "assistant_messages",
            ["session_id", "created_at"],
        )


def downgrade() -> None:
    insp = sa.inspect(op.get_bind())
    tables = set(insp.get_table_names())

    if "assistant_messages" in tables:
        op.drop_table("assistant_messages")
    if "assistant_sessions" in tables:
        op.drop_table("assistant_sessions")
    if "wardrobe_notes" in tables:
        op.drop_table("wardrobe_notes")
