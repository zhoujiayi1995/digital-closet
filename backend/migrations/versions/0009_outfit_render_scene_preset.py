"""Track resolved or selected scene preset on outfit AI renders.

Revision ID: 0009_outfit_render_scene_preset
Revises: 0008_daily_ai_consent
Create Date: 2026-12-25
"""

import sqlalchemy as sa
from alembic import op

revision = "0009_outfit_render_scene_preset"
down_revision = "0008_daily_ai_consent"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    render_cols = {c["name"] for c in insp.get_columns("outfit_renders")}
    if "scene_preset" not in render_cols:
        op.add_column(
            "outfit_renders",
            sa.Column("scene_preset", sa.String(48), nullable=True),
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    render_cols = {c["name"] for c in insp.get_columns("outfit_renders")}
    if "scene_preset" in render_cols:
        op.drop_column("outfit_renders", "scene_preset")
