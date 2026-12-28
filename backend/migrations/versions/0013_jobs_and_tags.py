"""Repair tag counts and schedule durable dispatch of queued work."""
import sqlalchemy as sa
from alembic import op

revision = "0013_jobs_and_tags"
down_revision = "0012_refresh_family"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = sa.inspect(op.get_bind()).get_columns("jobs")
    if not any(col["name"] == "next_dispatch_at" for col in columns):
        op.add_column("jobs", sa.Column("next_dispatch_at", sa.DateTime(timezone=True)))
    op.execute("""
        CREATE INDEX IF NOT EXISTS idx_jobs_dispatch ON jobs (next_dispatch_at, created_at)
        WHERE status = 'queued'
    """)
    op.execute("""
        UPDATE tags t SET usage_count = (
            SELECT count(*) FROM item_tags it JOIN items i ON i.id = it.item_id
            WHERE it.tag_id = t.id AND i.user_id = t.user_id AND i.deleted_at IS NULL
        )
    """)


def downgrade() -> None:
    op.drop_index("idx_jobs_dispatch", table_name="jobs")
    op.drop_column("jobs", "next_dispatch_at")
