"""Opt in to background generation and repair last-worn dates from existing logs."""
import sqlalchemy as sa
from alembic import op

revision = "0008_daily_ai_consent"
down_revision = "0007_simplify_wardrobe_notes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("user_settings")}
    if "daily_ai_enabled" not in columns:
        op.add_column("user_settings", sa.Column("daily_ai_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.alter_column("user_settings", "ai_enabled", server_default=sa.false())
    # Only touch objects with wear history. Preserve imported counts and the original logs.
    for table, key, join in (
        ("items", "wi.item_id", "JOIN wear_log_items wi ON wi.wear_log_id = w.id"),
        ("outfits", "w.outfit_id", ""),
    ):
        op.execute(f"""
            UPDATE {table} AS t SET last_worn_at = history.last_date
            FROM (
                SELECT {key} AS target_id, w.user_id,
                    MAX(w.worn_date) FILTER (WHERE w.deleted_at IS NULL) AS last_date
                FROM wear_logs w {join} WHERE w.log_type = 'actual'
                GROUP BY {key}, w.user_id
            ) AS history
            WHERE t.id = history.target_id AND t.user_id = history.user_id
              AND t.last_worn_at IS DISTINCT FROM history.last_date
        """)


def downgrade() -> None:
    op.drop_column("user_settings", "daily_ai_enabled")
    op.alter_column("user_settings", "ai_enabled", server_default=None)
