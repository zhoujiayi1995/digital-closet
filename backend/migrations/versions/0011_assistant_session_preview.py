"""Add denormalized plain-text preview column to assistant_sessions.

Revision ID: 0011_assistant_session_preview
Revises: 0010_user_render_quality
Create Date: 2026-12-28
"""

import sqlalchemy as sa
from alembic import op

from app.core.markdown_plain import format_session_preview

revision = "0011_assistant_session_preview"
down_revision = "0010_user_render_quality"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())
    if "assistant_sessions" not in tables:
        return

    cols = {c["name"] for c in insp.get_columns("assistant_sessions")}
    added = False
    if "preview" not in cols:
        op.add_column(
            "assistant_sessions",
            sa.Column("preview", sa.String(120), nullable=False, server_default=""),
        )
        added = True

    if added and "assistant_messages" in tables:
        rows = bind.execute(
            sa.text(
                """
                SELECT session_id, content
                FROM assistant_messages
                WHERE COALESCE(BTRIM(content), '') <> ''
                ORDER BY session_id, created_at DESC
                """
            )
        ).all()
        previews: dict = {}
        for session_id, content in rows:
            if session_id in previews:
                continue
            plain = format_session_preview(content or "")
            if plain:
                previews[session_id] = plain
        if previews:
            bind.execute(
                sa.text("UPDATE assistant_sessions SET preview = :preview WHERE id = :id"),
                [{"id": sid, "preview": text} for sid, text in previews.items()],
            )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "assistant_sessions" not in set(insp.get_table_names()):
        return
    cols = {c["name"] for c in insp.get_columns("assistant_sessions")}
    if "preview" in cols:
        op.drop_column("assistant_sessions", "preview")
