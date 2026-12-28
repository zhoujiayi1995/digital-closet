"""Add password_reset_tokens table for self-service password reset."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID as PGUUID

revision = "0014_password_reset_tokens"
down_revision = "0013_jobs_and_tags"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("password_reset_tokens"):
        op.create_table(
            "password_reset_tokens",
            sa.Column("id", PGUUID(as_uuid=True), primary_key=True),
            sa.Column(
                "user_id",
                PGUUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("token_hash", sa.String(64), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("request_ip", sa.String(64), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.text("now()"),
            ),
            sa.UniqueConstraint("token_hash", name="uq_password_reset_token_hash"),
        )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_password_reset_user_active
        ON password_reset_tokens (user_id)
        WHERE used_at IS NULL
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_password_reset_expires_at
        ON password_reset_tokens (expires_at)
        """
    )


def downgrade() -> None:
    op.drop_index("idx_password_reset_expires_at", table_name="password_reset_tokens")
    op.drop_index("idx_password_reset_user_active", table_name="password_reset_tokens")
    op.drop_table("password_reset_tokens")
