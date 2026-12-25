"""Simplify wardrobe_notes to plain text and drop daily note_templates

Revision ID: 0007_simplify_wardrobe_notes
Revises: 0006_assistant_daily_suggestions
Create Date: 2026-12-25
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0007_simplify_wardrobe_notes"
down_revision = "0006_assistant_daily_suggestions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    tables = set(insp.get_table_names())

    if "wardrobe_notes" in tables:
        cols = {c["name"] for c in insp.get_columns("wardrobe_notes")}
        indexes = {ix["name"] for ix in insp.get_indexes("wardrobe_notes")}
        checks = {ck["name"] for ck in insp.get_check_constraints("wardrobe_notes")}

        if "title" in cols:
            op.execute(
                sa.text(
                    """
                    UPDATE wardrobe_notes
                    SET content = LEFT(
                        CASE
                            WHEN COALESCE(BTRIM(title), '') = '' THEN BTRIM(content)
                            WHEN COALESCE(BTRIM(content), '') = '' THEN BTRIM(title)
                            WHEN LOWER(BTRIM(content)) LIKE LOWER(BTRIM(title)) || '%' THEN BTRIM(content)
                            ELSE BTRIM(title) || '：' || BTRIM(content)
                        END,
                        300
                    )
                    """
                )
            )

        if "idx_wardrobe_notes_user_active" in indexes:
            op.drop_index("idx_wardrobe_notes_user_active", table_name="wardrobe_notes")
        if "ck_wardrobe_note_category" in checks:
            op.drop_constraint("ck_wardrobe_note_category", "wardrobe_notes", type_="check")

        for col in ("category", "title", "is_active"):
            if col in cols:
                op.drop_column("wardrobe_notes", col)

        if "idx_wardrobe_notes_user_created" not in indexes:
            op.create_index(
                "idx_wardrobe_notes_user_created",
                "wardrobe_notes",
                ["user_id", sa.text("created_at DESC")],
                postgresql_where=sa.text("deleted_at IS NULL"),
            )

    if "assistant_daily_suggestions" in tables:
        dcols = {c["name"] for c in insp.get_columns("assistant_daily_suggestions")}
        if "note_templates" in dcols:
            op.drop_column("assistant_daily_suggestions", "note_templates")


def downgrade() -> None:
    insp = sa.inspect(op.get_bind())
    tables = set(insp.get_table_names())

    if "assistant_daily_suggestions" in tables:
        dcols = {c["name"] for c in insp.get_columns("assistant_daily_suggestions")}
        if "note_templates" not in dcols:
            op.add_column(
                "assistant_daily_suggestions",
                sa.Column(
                    "note_templates",
                    postgresql.JSONB(),
                    nullable=False,
                    server_default=sa.text("'[]'::jsonb"),
                ),
            )

    if "wardrobe_notes" in tables:
        cols = {c["name"] for c in insp.get_columns("wardrobe_notes")}
        indexes = {ix["name"] for ix in insp.get_indexes("wardrobe_notes")}
        checks = {ck["name"] for ck in insp.get_check_constraints("wardrobe_notes")}

        if "idx_wardrobe_notes_user_created" in indexes:
            op.drop_index("idx_wardrobe_notes_user_created", table_name="wardrobe_notes")

        if "category" not in cols:
            op.add_column(
                "wardrobe_notes",
                sa.Column("category", sa.String(20), nullable=False, server_default="style"),
            )
        if "title" not in cols:
            op.add_column(
                "wardrobe_notes",
                sa.Column("title", sa.String(40), nullable=False, server_default=""),
            )
        if "is_active" not in cols:
            op.add_column(
                "wardrobe_notes",
                sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            )
        if "ck_wardrobe_note_category" not in checks:
            op.create_check_constraint(
                "ck_wardrobe_note_category",
                "wardrobe_notes",
                "category IN ('body_fit','taboo','style','occasion','care_other')",
            )
        if "idx_wardrobe_notes_user_active" not in indexes:
            op.create_index(
                "idx_wardrobe_notes_user_active",
                "wardrobe_notes",
                ["user_id", "is_active", sa.text("created_at DESC")],
                postgresql_where=sa.text("deleted_at IS NULL"),
            )
