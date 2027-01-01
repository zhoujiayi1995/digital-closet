"""Add image_assets.visual_hash for duplicate garment image detection.

Revision ID: 0017_image_visual_hash
Revises: 0016_annual_dormant_threshold
Create Date: 2027-01-01
"""

import sqlalchemy as sa
from alembic import op

revision = "0017_image_visual_hash"
down_revision = "0016_annual_dormant_threshold"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    columns = {c["name"] for c in insp.get_columns("image_assets")}
    if "visual_hash" not in columns:
        op.add_column("image_assets", sa.Column("visual_hash", sa.String(length=80), nullable=True))
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS idx_image_assets_user_original_hash
            ON image_assets (user_id, checksum, visual_hash)
            WHERE kind = 'original' AND deleted_at IS NULL
            """
        )
    )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    op.execute(sa.text("DROP INDEX IF EXISTS idx_image_assets_user_original_hash"))
    columns = {c["name"] for c in insp.get_columns("image_assets")}
    if "visual_hash" in columns:
        op.drop_column("image_assets", "visual_hash")
