"""Enable PostgreSQL statement-level performance observability.

Revision ID: 012_postgres_performance_observability
Revises: 011_catalog_performance_indexes
"""
from alembic import op


revision = "012_postgres_performance_observability"
down_revision = "011_catalog_performance_indexes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_stat_statements")


def downgrade() -> None:
    op.execute("DROP EXTENSION IF EXISTS pg_stat_statements")
