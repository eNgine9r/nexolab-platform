"""add refrigeration energy meter bindings (#1994)

Revision ID: 20261201_0044
Revises: 20261130_0043
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "20261201_0044"
down_revision = "20261130_0043"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "refrigeration_energy_meter_bindings",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("organization_id", sa.String(length=36), nullable=False),
        sa.Column("equipment_id", sa.String(length=36), nullable=False),
        sa.Column("node_id", sa.String(length=64), nullable=False),
        sa.Column("meter_equipment_id", sa.String(length=128), nullable=False),
        sa.Column("label", sa.String(length=128), nullable=False),
        sa.Column("bound_by", sa.String(length=128), nullable=False),
        sa.Column("bound_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("unbound_by", sa.String(length=128), nullable=True),
        sa.Column("unbound_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["security_organizations.id"],
            name="fk_refrigeration_energy_meter_binding_organization",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["organization_id", "equipment_id"],
            ["refrigeration_equipment.organization_id", "refrigeration_equipment.id"],
            name="fk_refrigeration_energy_meter_binding_equipment",
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_refrigeration_energy_meter_binding_active_meter",
        "refrigeration_energy_meter_bindings",
        ["organization_id", "node_id", "meter_equipment_id"],
        unique=True,
        postgresql_where=sa.text("unbound_at IS NULL"),
    )
    op.create_index(
        "ix_refrigeration_energy_meter_binding_equipment",
        "refrigeration_energy_meter_bindings",
        ["organization_id", "equipment_id"],
    )


def downgrade() -> None:
    # #2004: like 0040-0042, never discard operator data silently; export and clear it with an approved step first
    count = op.get_bind().execute(sa.text("SELECT COUNT(*) FROM refrigeration_energy_meter_bindings")).scalar()
    if count:
        raise RuntimeError("Export and clear energy meter links with an approved step before downgrading")
    op.drop_index(
        "ix_refrigeration_energy_meter_binding_equipment",
        table_name="refrigeration_energy_meter_bindings",
    )
    op.drop_index(
        "uq_refrigeration_energy_meter_binding_active_meter",
        table_name="refrigeration_energy_meter_bindings",
    )
    op.drop_table("refrigeration_energy_meter_bindings")
