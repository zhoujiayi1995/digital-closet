"""AI upgrade: suggestion observability + outfit AI renders

Revision ID: 0002_ai_upgrade
Revises: 0001_initial
Create Date: 2026-12-24
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY, TEXT
from sqlalchemy.dialects.postgresql import UUID as PGUUID

revision = "0002_ai_upgrade"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 0001 creates the live ORM metadata, which may already include this revision.
    inspector = sa.inspect(op.get_bind())
    existing = {c["name"] for c in inspector.get_columns("ai_suggestions")}
    for column in (
        sa.Column("prompt_version", sa.String(24)),
        sa.Column("raw_response", sa.Text()),
        sa.Column(
            "warnings", ARRAY(TEXT()), nullable=False, server_default=sa.text("'{}'::text[]")
        ),
    ):
        if column.name not in existing:
            op.add_column("ai_suggestions", column)

    if not inspector.has_table("outfit_renders"):
        op.create_table(
            "outfit_renders",
            sa.Column("id", PGUUID(as_uuid=True), primary_key=True),
            sa.Column("user_id", PGUUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
            sa.Column(
                "outfit_id",
                PGUUID(as_uuid=True),
                sa.ForeignKey("outfits.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("mode", sa.String(16), nullable=False),
            sa.Column("scene_hint", sa.String(120), nullable=True),
            sa.Column("status", sa.String(16), nullable=False, server_default="queued"),
            sa.Column(
                "image_asset_id",
                PGUUID(as_uuid=True),
                sa.ForeignKey("image_assets.id"),
                nullable=True,
            ),
            sa.Column("model_name", sa.String(64), nullable=True),
            sa.Column("duration_ms", sa.Integer(), nullable=True),
            sa.Column("error_code", sa.String(48), nullable=True),
            sa.Column("error_message", sa.String(300), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.CheckConstraint("mode IN ('flatlay','model')", name="ck_outfit_render_mode"),
            sa.CheckConstraint(
                "status IN ('queued','processing','succeeded','failed')",
                name="ck_outfit_render_status",
            ),
        )

    indexes = {idx["name"] for idx in inspector.get_indexes("outfit_renders")}
    if "idx_outfit_renders_user" not in indexes:
        op.create_index("idx_outfit_renders_user", "outfit_renders", ["user_id"])
    if "idx_outfit_renders_outfit_created" not in indexes:
        op.create_index(
            "idx_outfit_renders_outfit_created",
            "outfit_renders",
            ["outfit_id", sa.text("created_at DESC")],
        )

    if "featured_render_id" not in {c["name"] for c in inspector.get_columns("outfits")}:
        op.add_column("outfits", sa.Column("featured_render_id", PGUUID(as_uuid=True)))
    if "fk_outfits_featured_render" not in {
        fk["name"] for fk in inspector.get_foreign_keys("outfits")
    }:
        op.create_foreign_key(
            "fk_outfits_featured_render",
            "outfits",
            "outfit_renders",
            ["featured_render_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    op.drop_constraint("fk_outfits_featured_render", "outfits", type_="foreignkey")
    op.drop_column("outfits", "featured_render_id")
    op.drop_index("idx_outfit_renders_outfit_created", table_name="outfit_renders")
    op.drop_index("idx_outfit_renders_user", table_name="outfit_renders")
    op.drop_table("outfit_renders")
    op.drop_column("ai_suggestions", "warnings")
    op.drop_column("ai_suggestions", "raw_response")
    op.drop_column("ai_suggestions", "prompt_version")
