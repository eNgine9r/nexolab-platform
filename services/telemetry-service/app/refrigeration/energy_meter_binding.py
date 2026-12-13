"""#1994: link an energy meter to a refrigeration cabinet.

A meter measures at most one cabinet at a time; a cabinet may have several meters. Only a meter that already
reports electrical telemetry on the node can be linked. Unlinking closes the binding (``unbound_at``) and keeps it as
history; measurements are never touched.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from typing import Annotated, Callable
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import Database, TelemetryLatest
from app.nodes.domain import NodeState, normalize_node_id
from app.nodes.models import CentralNode
from app.refrigeration.equipment_repository import DEFAULT_ORGANIZATION_ID
from app.refrigeration.models import RefrigerationEnergyMeterBinding, RefrigerationEquipmentRecord
from app.security.authorization import AuthenticatedPrincipal, Permission, Role
from app.security.dependencies import AuthorizedRequest, SecurityDependencies
from app.security.repository import AuditEventInput, SecurityRepository

ELECTRICAL_METRIC_PREFIX = "electrical."


class EnergyMeterBindingError(RuntimeError):
    code = "energy_meter_binding_error"
    status_code = 500


class EnergyMeterBindingNotFoundError(EnergyMeterBindingError):
    code = "energy_meter_binding_not_found"
    status_code = 404


class EnergyMeterEquipmentNotFoundError(EnergyMeterBindingError):
    code = "equipment_not_found"
    status_code = 404


class EnergyMeterBindingConflictError(EnergyMeterBindingError):
    code = "energy_meter_binding_conflict"
    status_code = 409


class EnergyMeterUnverifiedError(EnergyMeterBindingError):
    code = "energy_meter_unverified"
    status_code = 422


class EnergyMeterBindingWrite(BaseModel):
    node_id: Annotated[str, Field(min_length=1, max_length=64)]
    meter_equipment_id: Annotated[str, Field(min_length=1, max_length=128)]
    label: Annotated[str, Field(min_length=1, max_length=128)]

    @field_validator("node_id", "meter_equipment_id", "label")
    @classmethod
    def normalize_text(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("value must not be blank")
        return normalized


class EnergyMeterBindingResponse(BaseModel):
    id: str
    equipment_id: str
    node_id: str
    meter_equipment_id: str
    label: str
    bound_at: datetime


class EnergyMeterBindingListResponse(BaseModel):
    items: list[EnergyMeterBindingResponse]


class EnergyMeterBindingRepository:
    def __init__(self, database: Database) -> None:
        self._engine = database.engine

    def list_active(
        self, equipment_id: str, *, organization_id: str = DEFAULT_ORGANIZATION_ID
    ) -> list[RefrigerationEnergyMeterBinding]:
        with Session(self._engine, expire_on_commit=False) as session:
            rows = list(
                session.scalars(
                    select(RefrigerationEnergyMeterBinding)
                    .where(
                        RefrigerationEnergyMeterBinding.organization_id == organization_id,
                        RefrigerationEnergyMeterBinding.equipment_id == equipment_id,
                        RefrigerationEnergyMeterBinding.unbound_at.is_(None),
                    )
                    .order_by(RefrigerationEnergyMeterBinding.bound_at)
                )
            )
            for row in rows:
                session.expunge(row)
            return rows

    def bind(
        self,
        equipment_id: str,
        payload: EnergyMeterBindingWrite,
        *,
        actor_id: str,
        organization_id: str = DEFAULT_ORGANIZATION_ID,
        audit_repository: SecurityRepository | None = None,
        audit_event: AuditEventInput | None = None,
    ) -> RefrigerationEnergyMeterBinding:
        now = datetime.now(UTC)
        try:
            with Session(self._engine, expire_on_commit=False) as session:
                with session.begin():
                    equipment = session.scalar(
                        select(RefrigerationEquipmentRecord)
                        .where(
                            RefrigerationEquipmentRecord.organization_id == organization_id,
                            RefrigerationEquipmentRecord.id == equipment_id,
                            RefrigerationEquipmentRecord.deleted_at.is_(None),
                        )
                        .with_for_update()
                    )
                    if equipment is None:
                        raise EnergyMeterEquipmentNotFoundError(f"equipment {equipment_id!r} was not found")
                    if equipment.lifecycle_status == "retired":
                        raise EnergyMeterBindingConflictError("a retired cabinet cannot receive an energy meter")
                    if equipment.node_id and equipment.node_id != payload.node_id:
                        raise EnergyMeterBindingConflictError("the meter is on another node than the cabinet")
                    # #1995 review: the meter node must be an active node of this organization
                    node = session.scalar(
                        select(CentralNode).where(
                            CentralNode.organization_id == organization_id,
                            CentralNode.node_id == normalize_node_id(payload.node_id),
                        )
                    )
                    if node is None or node.state == NodeState.REVOKED.value:
                        raise EnergyMeterBindingConflictError(
                            "the meter node is not an active node of this organization"
                        )
                    observed = session.scalar(
                        select(TelemetryLatest.id)
                        .where(
                            TelemetryLatest.node_id == payload.node_id,
                            TelemetryLatest.equipment_id == payload.meter_equipment_id,
                            TelemetryLatest.metric.startswith(ELECTRICAL_METRIC_PREFIX),
                        )
                        .limit(1)
                    )
                    if observed is None:
                        raise EnergyMeterUnverifiedError(
                            "the meter has no electrical telemetry on the requested node"
                        )
                    current = session.scalar(
                        select(RefrigerationEnergyMeterBinding).where(
                            RefrigerationEnergyMeterBinding.organization_id == organization_id,
                            RefrigerationEnergyMeterBinding.node_id == payload.node_id,
                            RefrigerationEnergyMeterBinding.meter_equipment_id == payload.meter_equipment_id,
                            RefrigerationEnergyMeterBinding.unbound_at.is_(None),
                        )
                    )
                    if current is not None:
                        if current.equipment_id != equipment_id:
                            raise EnergyMeterBindingConflictError("the meter is linked to another cabinet")
                        session.expunge(current)
                        return current
                    binding = RefrigerationEnergyMeterBinding(
                        id=str(uuid4()),
                        organization_id=organization_id,
                        equipment_id=equipment_id,
                        node_id=payload.node_id,
                        meter_equipment_id=payload.meter_equipment_id,
                        label=payload.label,
                        bound_by=actor_id.strip(),
                        bound_at=now,
                        unbound_by=None,
                        unbound_at=None,
                    )
                    session.add(binding)
                    session.flush()
                    if audit_repository is not None and audit_event is not None:
                        audit_repository.append_audit_event(
                            replace(audit_event, entity_id=binding.id, after_snapshot=_snapshot(binding)),
                            session=session,
                        )
                session.expunge(binding)
                return binding
        except IntegrityError as error:
            raise EnergyMeterBindingConflictError("the meter is linked to another cabinet") from error

    def unbind(
        self,
        equipment_id: str,
        binding_id: str,
        *,
        actor_id: str,
        organization_id: str = DEFAULT_ORGANIZATION_ID,
        audit_repository: SecurityRepository | None = None,
        audit_event: AuditEventInput | None = None,
    ) -> None:
        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                binding = session.scalar(
                    select(RefrigerationEnergyMeterBinding)
                    .where(
                        RefrigerationEnergyMeterBinding.organization_id == organization_id,
                        RefrigerationEnergyMeterBinding.equipment_id == equipment_id,
                        RefrigerationEnergyMeterBinding.id == binding_id,
                        RefrigerationEnergyMeterBinding.unbound_at.is_(None),
                    )
                    .with_for_update()
                )
                if binding is None:
                    raise EnergyMeterBindingNotFoundError(f"energy meter binding {binding_id!r} was not found")
                before = _snapshot(binding)
                binding.unbound_by = actor_id.strip()
                binding.unbound_at = datetime.now(UTC)
                session.flush()
                if audit_repository is not None and audit_event is not None:
                    audit_repository.append_audit_event(
                        replace(
                            audit_event,
                            entity_id=binding.id,
                            before_snapshot=before,
                            after_snapshot=_snapshot(binding),
                        ),
                        session=session,
                    )


def _snapshot(binding: RefrigerationEnergyMeterBinding) -> dict[str, object]:
    return {
        "equipment_id": binding.equipment_id,
        "node_id": binding.node_id,
        "meter_equipment_id": binding.meter_equipment_id,
        "label": binding.label,
        "bound_at": binding.bound_at.isoformat(),
        "unbound_at": binding.unbound_at.isoformat() if binding.unbound_at else None,
    }


def _response(binding: RefrigerationEnergyMeterBinding) -> EnergyMeterBindingResponse:
    return EnergyMeterBindingResponse(
        id=binding.id,
        equipment_id=binding.equipment_id,
        node_id=binding.node_id,
        meter_equipment_id=binding.meter_equipment_id,
        label=binding.label,
        bound_at=binding.bound_at,
    )


def create_refrigeration_energy_meter_binding_router(
    repository: EnergyMeterBindingRepository,
    *,
    security_dependencies: SecurityDependencies | None = None,
    security_repository: SecurityRepository | None = None,
    default_organization_id: str = DEFAULT_ORGANIZATION_ID,
) -> APIRouter:
    router = APIRouter(prefix="/api/v1/equipment", tags=["refrigeration-energy-meter-binding"])
    read_access = _access(security_dependencies, Permission.READ_DASHBOARD, default_organization_id)
    manage_access = _access(security_dependencies, Permission.MANAGE_EQUIPMENT, default_organization_id)

    @router.get("/{equipment_id}/energy-meters", response_model=EnergyMeterBindingListResponse)
    def list_energy_meters(
        equipment_id: str,
        authorized: AuthorizedRequest = Depends(read_access),
    ) -> EnergyMeterBindingListResponse:
        rows = repository.list_active(equipment_id, organization_id=authorized.principal.organization_id)
        return EnergyMeterBindingListResponse(items=[_response(row) for row in rows])

    @router.post("/{equipment_id}/energy-meters", response_model=EnergyMeterBindingResponse)
    def bind_energy_meter(
        equipment_id: str,
        payload: EnergyMeterBindingWrite,
        request: Request,
        audit_reason: str | None = Header(default=None, alias="X-Audit-Reason", max_length=1024),
        authorized: AuthorizedRequest = Depends(manage_access),
    ) -> EnergyMeterBindingResponse:
        try:
            binding = repository.bind(
                equipment_id,
                payload,
                actor_id=authorized.principal.subject,
                organization_id=authorized.principal.organization_id,
                audit_repository=security_repository,
                audit_event=_audit_event(
                    authorized, request, action="equipment.energy_meter.linked", reason=audit_reason
                ),
            )
        except EnergyMeterBindingError as error:
            raise _http_error(error) from error
        return _response(binding)

    @router.delete("/{equipment_id}/energy-meters/{binding_id}", status_code=204)
    def unbind_energy_meter(
        equipment_id: str,
        binding_id: str,
        request: Request,
        audit_reason: str | None = Header(default=None, alias="X-Audit-Reason", max_length=1024),
        authorized: AuthorizedRequest = Depends(manage_access),
    ) -> None:
        try:
            repository.unbind(
                equipment_id,
                binding_id,
                actor_id=authorized.principal.subject,
                organization_id=authorized.principal.organization_id,
                audit_repository=security_repository,
                audit_event=_audit_event(
                    authorized, request, action="equipment.energy_meter.unlinked", reason=audit_reason
                ),
            )
        except EnergyMeterBindingError as error:
            raise _http_error(error) from error

    return router


def _http_error(error: EnergyMeterBindingError) -> HTTPException:
    return HTTPException(status_code=error.status_code, detail={"code": error.code, "message": str(error)})


def _audit_event(
    authorized: AuthorizedRequest, request: Request, *, action: str, reason: str | None
) -> AuditEventInput:
    return AuditEventInput(
        organization_id=authorized.principal.organization_id,
        actor_identity_id=authorized.identity_id,
        actor_subject=authorized.principal.subject,
        actor_roles=authorized.principal.roles,
        action=action,
        entity_type="refrigeration_energy_meter_binding",
        entity_id="pending",
        reason=reason,
        request_id=request.headers.get("X-Request-ID"),
        source_ip=request.client.host if request.client is not None else None,
        user_agent=request.headers.get("User-Agent"),
    )


def _access(
    security_dependencies: SecurityDependencies | None,
    permission: Permission,
    default_organization_id: str,
) -> Callable[..., AuthorizedRequest]:
    if security_dependencies is not None:
        return security_dependencies.authorized_request(permission)

    def development_access() -> AuthorizedRequest:
        return AuthorizedRequest(
            identity_id=None,
            principal=AuthenticatedPrincipal(
                subject="development-system",
                organization_id=default_organization_id,
                roles=frozenset({Role.ADMINISTRATOR}),
                display_name="Development system",
                provider="disabled",
            ),
        )

    return development_access
