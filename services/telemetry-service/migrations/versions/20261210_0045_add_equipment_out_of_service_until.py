"""add the «Поза роботою» deadline to refrigeration equipment (#2239)

Additive and nullable: existing cabinets keep NULL, which means the mode was never declared.
The downgrade drops the column. That ends every declared window, so the Overview shows the
cabinet's temperature flags again; no measurement, binding or history is touched.

Revision ID: 20261210_0045
Revises: 20261201_0044
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "20261210_0045"
down_revision = "20261201_0044"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "refrigeration_equipment",
        sa.Column("out_of_service_until", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("refrigeration_equipment", "out_of_service_until")
