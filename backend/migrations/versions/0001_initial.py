"""initial schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-09-01
"""

from alembic import op
from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import ARRAY, TEXT

from app.domain.categories import CATEGORY_SEED
from app.models import Base

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    bind.execute(text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))
    Base.metadata.create_all(bind=bind)

    insert_cat = text(
        """
        INSERT INTO categories (id, parent_id, level, code, name_zh, default_warmth, default_seasons, slot, sort_order, is_active)
        VALUES (:id, :parent_id, :level, :code, :name_zh, :default_warmth, :default_seasons, :slot, :sort_order, true)
        ON CONFLICT (id) DO NOTHING
        """
    ).bindparams(bindparam("default_seasons", type_=ARRAY(TEXT())))
    for c in CATEGORY_SEED:
        bind.execute(
            insert_cat,
            {
                "id": c.id,
                "parent_id": c.parent_id,
                "level": c.level,
                "code": c.code,
                "name_zh": c.name_zh,
                "default_warmth": c.default_warmth,
                "default_seasons": list(c.default_seasons),
                "slot": c.slot,
                "sort_order": c.sort_order,
            },
        )

    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_items_user_status ON items (user_id, status) WHERE deleted_at IS NULL"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_items_user_category ON items (user_id, category_id) WHERE deleted_at IS NULL"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_items_user_created ON items (user_id, created_at DESC) WHERE deleted_at IS NULL"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_items_user_lastworn ON items (user_id, last_worn_at DESC NULLS LAST) WHERE deleted_at IS NULL"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_items_seasons ON items USING GIN (seasons)"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_items_occasions ON items USING GIN (occasions)"))
    bind.execute(
        text(
            """
            CREATE INDEX IF NOT EXISTS idx_items_search ON items USING GIN (
              (coalesce(name,'') || ' ' || coalesce(brand,'') || ' ' || coalesce(note,''))
              gin_trgm_ops
            )
            """
        )
    )
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_outfits_user_created ON outfits (user_id, created_at DESC) WHERE deleted_at IS NULL"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_outfits_occasions ON outfits USING GIN (occasions)"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_outfits_seasons ON outfits USING GIN (seasons)"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_wearlogs_user_date ON wear_logs (user_id, worn_date DESC) WHERE deleted_at IS NULL"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_wearlogs_user_type_date ON wear_logs (user_id, log_type, worn_date) WHERE deleted_at IS NULL"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON jobs (user_id, status, created_at DESC)"))
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_jobs_target ON jobs (target_type, target_id)"))
    bind.execute(
        text(
            "CREATE INDEX IF NOT EXISTS idx_jobs_active ON jobs (status, created_at) WHERE status IN ('queued','processing')"
        )
    )
    bind.execute(text("CREATE INDEX IF NOT EXISTS idx_refresh_user_exp ON refresh_tokens (user_id, expires_at)"))


def downgrade() -> None:
    bind = op.get_bind()
    Base.metadata.drop_all(bind=bind)
