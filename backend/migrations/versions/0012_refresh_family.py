"""Group rotated refresh tokens by login, including existing sessions."""

import sqlalchemy as sa
from alembic import op

revision = "0012_refresh_family"
down_revision = "0011_assistant_session_preview"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The initial migration creates new databases from the current metadata.
    columns = sa.inspect(op.get_bind()).get_columns("refresh_tokens")
    if not any(col["name"] == "family_id" for col in columns):
        op.add_column("refresh_tokens", sa.Column("family_id", sa.Uuid(), nullable=True))
        op.execute("UPDATE refresh_tokens SET family_id = id")
        op.alter_column("refresh_tokens", "family_id", nullable=False)


def downgrade() -> None:
    op.drop_column("refresh_tokens", "family_id")
