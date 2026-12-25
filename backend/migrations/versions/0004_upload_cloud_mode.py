"""Remember whether new wardrobe photos may be sent to the cloud

Revision ID: 0004_upload_cloud_mode
Revises: 0003_user_portrait
Create Date: 2026-12-24
"""

from alembic import op
import sqlalchemy as sa

revision = "0004_upload_cloud_mode"
down_revision = "0003_user_portrait"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())

    columns = {c["name"] for c in insp.get_columns("user_settings")}
    if "upload_cloud_mode" not in columns:
        op.add_column(
            "user_settings",
            sa.Column("upload_cloud_mode", sa.String(8), nullable=False, server_default="ask"),
        )

    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_upload_cloud_mode" not in checks:
        op.create_check_constraint(
            "ck_upload_cloud_mode",
            "user_settings",
            "upload_cloud_mode IN ('ask','always','never')",
        )


def downgrade() -> None:
    insp = sa.inspect(op.get_bind())

    checks = {c["name"] for c in insp.get_check_constraints("user_settings")}
    if "ck_upload_cloud_mode" in checks:
        op.drop_constraint("ck_upload_cloud_mode", "user_settings", type_="check")

    columns = {c["name"] for c in insp.get_columns("user_settings")}
    if "upload_cloud_mode" in columns:
        op.drop_column("user_settings", "upload_cloud_mode")
