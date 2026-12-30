"""Expand user_settings.dormant_threshold_days to support and default to 365 days.

Revision ID: 0016_annual_dormant_threshold
Revises: 0015_assistant_thinking_depth
Create Date: 2026-12-30
"""

import sqlalchemy as sa
from alembic import op

revision = "0016_annual_dormant_threshold"
down_revision = "0015_assistant_thinking_depth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_dormant" in checks:
        op.drop_constraint("ck_dormant", "user_settings", type_="check")
    op.create_check_constraint(
        "ck_dormant",
        "user_settings",
        "dormant_threshold_days IN (30,60,90,180,365)",
    )
    op.alter_column(
        "user_settings",
        "dormant_threshold_days",
        existing_type=sa.SmallInteger(),
        nullable=False,
        server_default="365",
    )
    op.execute(
        sa.text(
            "UPDATE user_settings SET dormant_threshold_days = 365 "
            "WHERE dormant_threshold_days = 90"
        )
    )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    op.execute(
        sa.text(
            "UPDATE user_settings SET dormant_threshold_days = 90 "
            "WHERE dormant_threshold_days = 365"
        )
    )
    op.alter_column(
        "user_settings",
        "dormant_threshold_days",
        existing_type=sa.SmallInteger(),
        nullable=False,
        server_default="90",
    )
    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_dormant" in checks:
        op.drop_constraint("ck_dormant", "user_settings", type_="check")
    op.create_check_constraint(
        "ck_dormant",
        "user_settings",
        "dormant_threshold_days IN (30,60,90,180)",
    )
