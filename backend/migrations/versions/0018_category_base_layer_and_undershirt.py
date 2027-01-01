"""Add top base_layer (155) and rename intimate undershirt (813).

Revision ID: 0018_category_base_layer_and_undershirt
Revises: 0017_image_visual_hash
Create Date: 2027-01-01
"""

from alembic import op
from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import ARRAY, TEXT

revision = "0018_category_base_layer_and_undershirt"
down_revision = "0017_image_visual_hash"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    upsert_base_layer = text(
        """
        INSERT INTO categories (id, parent_id, level, code, name_zh, default_warmth, default_seasons, slot, sort_order, is_active)
        VALUES (155, 150, 3, 'base_layer', '打底衫', 2, :default_seasons, 'top', 155, true)
        ON CONFLICT (id) DO UPDATE SET
          parent_id = EXCLUDED.parent_id,
          level = EXCLUDED.level,
          code = EXCLUDED.code,
          name_zh = EXCLUDED.name_zh,
          default_warmth = EXCLUDED.default_warmth,
          default_seasons = EXCLUDED.default_seasons,
          slot = EXCLUDED.slot,
          sort_order = EXCLUDED.sort_order,
          is_active = true
        """
    ).bindparams(bindparam("default_seasons", type_=ARRAY(TEXT())))
    bind.execute(upsert_base_layer, {"default_seasons": ["autumn", "winter"]})
    bind.execute(text("UPDATE categories SET name_zh = '打底内衣' WHERE id = 813"))


def downgrade() -> None:
    bind = op.get_bind()
    bind.execute(text("UPDATE categories SET name_zh = '打底衫' WHERE id = 813"))
    bind.execute(text("UPDATE items SET category_id = 112 WHERE category_id = 155"))
    bind.execute(text("DELETE FROM categories WHERE id = 155"))
