"""Add user_settings.render_quality to choose AI render model tier.

Revision ID: 0010_user_render_quality
Revises: 0009_outfit_render_scene_preset
Create Date: 2026-12-25
"""

import sqlalchemy as sa
from alembic import op

revision = "0010_user_render_quality"
down_revision = "0009_outfit_render_scene_preset"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    cols = {c["name"] for c in insp.get_columns("user_settings")}
    if "render_quality" not in cols:
        op.add_column(
            "user_settings",
            sa.Column(
                "render_quality",
                sa.String(16),
                nullable=False,
                server_default="standard",
            ),
        )
    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_render_quality" not in checks:
        op.create_check_constraint(
            "ck_render_quality",
            "user_settings",
            "render_quality IN ('standard','high')",
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_render_quality" in checks:
        op.drop_constraint("ck_render_quality", "user_settings", type_="check")
    cols = {c["name"] for c in insp.get_columns("user_settings")}
    if "render_quality" in cols:
        op.drop_column("user_settings", "render_quality")
