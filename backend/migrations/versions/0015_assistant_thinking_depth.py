"""Add user_settings.assistant_thinking_depth for advisor thinking effort control.

Revision ID: 0015_assistant_thinking_depth
Revises: 0014_password_reset_tokens
Create Date: 2026-12-29
"""

import sqlalchemy as sa
from alembic import op

revision = "0015_assistant_thinking_depth"
down_revision = "0014_password_reset_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    cols = {c["name"] for c in insp.get_columns("user_settings")}
    if "assistant_thinking_depth" not in cols:
        op.add_column(
            "user_settings",
            sa.Column(
                "assistant_thinking_depth",
                sa.String(8),
                nullable=False,
                server_default="high",
            ),
        )
    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_assistant_thinking_depth" not in checks:
        op.create_check_constraint(
            "ck_assistant_thinking_depth",
            "user_settings",
            "assistant_thinking_depth IN ('off','low','high','max')",
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_assistant_thinking_depth" in checks:
        op.drop_constraint("ck_assistant_thinking_depth", "user_settings", type_="check")
    cols = {c["name"] for c in insp.get_columns("user_settings")}
    if "assistant_thinking_depth" in cols:
        op.drop_column("user_settings", "assistant_thinking_depth")
