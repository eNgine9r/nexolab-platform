"""scheme marker display settings on layout drafts and revisions (#2274, Smart Layout SL-02)

Additive and nullable: existing schemes keep NULL, which the API reads as the defaults (compact markers at 100 %).
The downgrade drops the columns; placements, images, bindings and history are untouched, and every scheme shows
its markers at the default size again.

Revision ID: 20261211_0046
Revises: 20261210_0045
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "20261211_0046"
down_revision = "20261210_0045"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("refrigeration_layout_drafts", sa.Column("display_settings", sa.JSON(), nullable=True))
    op.add_column("refrigeration_layout_revisions", sa.Column("display_settings", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("refrigeration_layout_revisions", "display_settings")
    op.drop_column("refrigeration_layout_drafts", "display_settings")
