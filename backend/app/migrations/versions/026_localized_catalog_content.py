"""Add backward-compatible localized catalog content.

Revision ID: 026_localized_catalog_content
Revises: 025_reliability_invariants
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "026_localized_catalog_content"
down_revision: Union[str, None] = "025_reliability_invariants"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("products", sa.Column("localized", sa.JSON(), nullable=True))
    op.add_column("product_categories", sa.Column("localized", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("product_categories", "localized")
    op.drop_column("products", "localized")
