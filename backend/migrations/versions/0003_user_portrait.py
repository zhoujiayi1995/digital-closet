"""User portrait image + outfit render portrait tracking

Revision ID: 0003_user_portrait
Revises: 0002_ai_upgrade
Create Date: 2026-12-24
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID as PGUUID

revision = "0003_user_portrait"
down_revision = "0002_ai_upgrade"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    profile_cols = {c["name"] for c in insp.get_columns("user_profiles")}
    if "portrait_image_id" not in profile_cols:
        op.add_column(
            "user_profiles",
            sa.Column("portrait_image_id", PGUUID(as_uuid=True), nullable=True),
        )

    profile_fks = {fk["name"] for fk in insp.get_foreign_keys("user_profiles")}
    if "fk_user_profiles_portrait_image" not in profile_fks:
        op.create_foreign_key(
            "fk_user_profiles_portrait_image",
            "user_profiles",
            "image_assets",
            ["portrait_image_id"],
            ["id"],
            ondelete="SET NULL",
        )

    render_cols = {c["name"] for c in insp.get_columns("outfit_renders")}
    if "used_portrait" not in render_cols:
        op.add_column(
            "outfit_renders",
            sa.Column("used_portrait", sa.Boolean(), nullable=False, server_default=sa.false()),
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    render_cols = {c["name"] for c in insp.get_columns("outfit_renders")}
    if "used_portrait" in render_cols:
        op.drop_column("outfit_renders", "used_portrait")

    profile_fks = {fk["name"] for fk in insp.get_foreign_keys("user_profiles")}
    if "fk_user_profiles_portrait_image" in profile_fks:
        op.drop_constraint("fk_user_profiles_portrait_image", "user_profiles", type_="foreignkey")

    profile_cols = {c["name"] for c in insp.get_columns("user_profiles")}
    if "portrait_image_id" in profile_cols:
        op.drop_column("user_profiles", "portrait_image_id")
