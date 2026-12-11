from __future__ import annotations

import json
import sqlite3
import threading
from dataclasses import asdict, dataclass, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable

from acquisition_cadence import (
    CadenceMutation,
    CadencePolicy,
    apply_mutation as apply_cadence_mutation,
    build_bootstrap_policy,
    cadence_from_payload,
    cadence_to_payload,
    effective_interval,
    ensure_defaults_for_devices,
    validate_policy as validate_cadence_policy,
)
from embraco import PROFILE_VERSION as EMBRACO_PROFILE_VERSION, REGISTERS as EMBRACO_REGISTERS
from le01mp import REGISTERS as LE01MP_REGISTERS
from main import (
    Settings,
    mode_uses_embraco,
    mode_uses_le01mp,
    mode_uses_sdm120,
    mode_uses_waveshare_8ai,
    mode_uses_xjp60d,
)
from sdm120 import PROFILE_VERSION as SDM120_PROFILE_VERSION, REGISTERS as SDM120_REGISTERS
from waveshare_8ai import CHANNEL_COUNT as WAVESHARE_8AI_CHANNEL_COUNT, PROFILE_VERSION as WAVESHARE_8AI_PROFILE_VERSION
from xjp60d import PROBE_REGISTERS
from xjp60d_sections import connected_count, section_units

SCHEMA_VERSION = 2
LEGACY_SCHEMA_VERSION = 1
BUS_ID = "rs485-main"
READ_FUNCTION = 3
READ_FUNCTIONS = frozenset({3, 4})
XJP60D_PROFILE_VERSION = "dixell-xjp60d-fc03-v1"
LE01MP_PROFILE_VERSION = "f-and-f-le01mp-fc03-v2"
_LEGACY_LE01MP_PROFILE_VERSION = "f-and-f-le01mp-fc03-v1"
LIFECYCLES = frozenset(
    {
        "active",
        "disabled",
        "reserve",
        "retired",
        "uninstalled",
        "discovery_only",
        "invalid",
    }
)
POLLING_LIFECYCLE = "active"


@dataclass(frozen=True)
class RegistryBus:
    bus_id: str
    protocol: str
    read_only: bool


@dataclass(frozen=True)
class RegistryDevice:
    device_id: str
    bus_id: str
    device_family: str
    unit_id: int
    profile_version: str
    lifecycle: str


@dataclass(frozen=True)
class RegistryTarget:
    target_id: str
    device_id: str
    kind: str
    key: str
    telemetry_channel_id: str
    metric: str
    unit: str
    profile_version: str
    lifecycle: str
    function: int
    addresses: tuple[int, ...]


@dataclass(frozen=True)
class RegistryDocument:
    schema_version: int
    revision: int
    buses: tuple[RegistryBus, ...]
    devices: tuple[RegistryDevice, ...]
    targets: tuple[RegistryTarget, ...]
    cadence: CadencePolicy
    updated_at: str


@dataclass(frozen=True)
class LifecycleMutation:
    target_id: str
    lifecycle: str


@dataclass(frozen=True)
class DeviceLifecycleMutation:
    device_id: str
    lifecycle: str


class RegistryRevisionConflict(RuntimeError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _validate_lifecycle(value: str) -> str:
    normalized = value.strip().casefold()
    if normalized not in LIFECYCLES:
        raise ValueError(f"Unsupported acquisition lifecycle: {value!r}")
    return normalized


def _validate_document(document: RegistryDocument) -> RegistryDocument:
    if document.schema_version != SCHEMA_VERSION:
        raise ValueError(
            f"Unsupported acquisition registry schema_version={document.schema_version}"
        )
    if document.revision < 1:
        raise ValueError("Acquisition registry revision must be positive")

    buses: dict[str, RegistryBus] = {}
    for bus in document.buses:
        if not bus.bus_id.strip():
            raise ValueError("Registry bus_id must not be empty")
        if bus.bus_id in buses:
            raise ValueError(f"Duplicate registry bus_id: {bus.bus_id}")
        if bus.protocol != "modbus_rtu" or not bus.read_only:
            raise ValueError("Acquisition buses must be read-only Modbus RTU")
        buses[bus.bus_id] = bus

    devices: dict[str, RegistryDevice] = {}
    bus_units: set[tuple[str, int]] = set()
    for device in document.devices:
        if device.device_id in devices:
            raise ValueError(f"Duplicate registry device_id: {device.device_id}")
        if device.bus_id not in buses:
            raise ValueError(f"Unknown bus for device {device.device_id}: {device.bus_id}")
        if not 1 <= device.unit_id <= 247:
            raise ValueError(f"Invalid Modbus Unit ID for {device.device_id}")
        identity = (device.bus_id, device.unit_id)
        occupied = section_units(device.unit_id) if connected_count(device.profile_version) is not None else (device.unit_id,)
        if any((device.bus_id, unit) in bus_units for unit in occupied):
            raise ValueError(
                f"Duplicate Modbus bus/Unit identity: {device.bus_id}/{device.unit_id}"
            )
        bus_units.update((device.bus_id, unit) for unit in occupied)
        if device.device_family not in {"xjp60d", "le01mp", "sdm120", "waveshare_8ai", "embraco"}:
            raise ValueError(f"Unsupported device family: {device.device_family}")
        if not device.profile_version.strip():
            raise ValueError(f"Missing profile version for {device.device_id}")
        _validate_lifecycle(device.lifecycle)
        devices[device.device_id] = device

    validate_cadence_policy(
        document.cadence,
        bus_ids=buses,
        devices=document.devices,
    )

    target_ids: set[str] = set()
    telemetry_ids: set[tuple[str, str]] = set()
    for target in document.targets:
        if target.target_id in target_ids:
            raise ValueError(f"Duplicate registry target_id: {target.target_id}")
        target_ids.add(target.target_id)
        device = devices.get(target.device_id)
        if device is None:
            raise ValueError(f"Unknown target device: {target.device_id}")
        if target.profile_version != device.profile_version:
            raise ValueError(f"Profile mismatch for target {target.target_id}")
        section_count = connected_count(device.profile_version)
        if section_count is not None:
            if target.key not in {f"section-{i:02d}" for i in range(1, 7)} or target.addresses != (256, 257) or target.function != 3:
                raise ValueError("Section targets must use fixed FC03 probe registers")
            if int(target.key.split("-")[-1]) > section_count and target.lifecycle == "active":
                raise ValueError("Unattached section target must remain reserve")
        if target.kind not in {"channel", "metric"}:
            raise ValueError(f"Unsupported target kind: {target.kind}")
        if target.function not in READ_FUNCTIONS:
            raise ValueError(
                f"Registry target {target.target_id} must use read-only FC03 or FC04"
            )
        if not target.addresses or any(
            not 0 <= address <= 0xFFFF for address in target.addresses
        ):
            raise ValueError(f"Invalid read addresses for target {target.target_id}")
        _validate_lifecycle(target.lifecycle)
        telemetry_identity = (device.device_family, target.telemetry_channel_id)
        if telemetry_identity in telemetry_ids:
            raise ValueError(f"Duplicate telemetry channel identity: {telemetry_identity}")
        telemetry_ids.add(telemetry_identity)

    return document


def document_to_json(document: RegistryDocument) -> str:
    payload = {
        "schema_version": document.schema_version,
        "revision": document.revision,
        "buses": [asdict(item) for item in document.buses],
        "devices": [asdict(item) for item in document.devices],
        "targets": [
            {**asdict(item), "addresses": list(item.addresses)}
            for item in document.targets
        ],
        "cadence": {
            "family_defaults": cadence_to_payload(document.cadence)["family_defaults"],
            "device_overrides": cadence_to_payload(document.cadence)["device_overrides"],
        },
        "updated_at": document.updated_at,
    }
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False)


def _parse_buses(payload: dict[str, Any]) -> tuple[RegistryBus, ...]:
    return tuple(RegistryBus(**item) for item in payload.get("buses", []))


def _parse_devices(payload: dict[str, Any]) -> tuple[RegistryDevice, ...]:
    return tuple(RegistryDevice(**item) for item in payload.get("devices", []))


def _parse_targets(payload: dict[str, Any]) -> tuple[RegistryTarget, ...]:
    return tuple(
        RegistryTarget(**{**item, "addresses": tuple(item.get("addresses", []))})
        for item in payload.get("targets", [])
    )


def document_from_json(value: str) -> RegistryDocument:
    payload = json.loads(value)
    if not isinstance(payload, dict):
        raise ValueError("Acquisition registry payload must be an object")
    if int(payload.get("schema_version", 0)) != SCHEMA_VERSION:
        raise ValueError(
            f"Unsupported acquisition registry schema_version={payload.get('schema_version', 0)}"
        )
    document = RegistryDocument(
        schema_version=SCHEMA_VERSION,
        revision=int(payload.get("revision", 0)),
        buses=_parse_buses(payload),
        devices=_parse_devices(payload),
        targets=_parse_targets(payload),
        cadence=cadence_from_payload(payload.get("cadence")),
        updated_at=str(payload.get("updated_at", "")),
    )
    return _validate_document(document)


def _migrate_v1_document(
    value: str,
    settings: Settings,
) -> tuple[RegistryDocument, list[dict[str, str]]]:
    payload = json.loads(value)
    if not isinstance(payload, dict):
        raise ValueError("Acquisition registry payload must be an object")
    if int(payload.get("schema_version", 0)) != LEGACY_SCHEMA_VERSION:
        raise ValueError("Acquisition registry is not a v1 document")
    buses = _parse_buses(payload)
    devices = _parse_devices(payload)
    cadence = build_bootstrap_policy(
        legacy_interval_seconds=settings.sample_interval_seconds,
        bus_family_keys=(
            (device.bus_id, device.device_family) for device in devices
        ),
    )
    document = RegistryDocument(
        schema_version=SCHEMA_VERSION,
        revision=int(payload.get("revision", 0)) + 1,
        buses=buses,
        devices=devices,
        targets=_parse_targets(payload),
        cadence=cadence,
        updated_at=_now(),
    )
    changes: list[dict[str, str]] = [
        {"entity": "registry_schema", "id": "root", "from": "v1", "to": "v2"}
    ]
    for item in cadence.family_defaults:
        changes.append(
            {
                "entity": "cadence_family_default",
                "id": f"{item.bus_id}/{item.device_family}",
                "from": "legacy_priority_policy",
                "to": str(item.interval_seconds),
            }
        )
    return _validate_document(document), changes


def _xjp_target(unit_id: int, channel: int, lifecycle: str) -> RegistryTarget:
    value_address, status_address = PROBE_REGISTERS[channel]
    channel_id = f"{unit_id}-{channel:02d}"
    return RegistryTarget(
        target_id=f"xjp60d:{channel_id}",
        device_id=f"xjp60d-{unit_id}",
        kind="channel",
        key=f"channel-{channel:02d}",
        telemetry_channel_id=channel_id,
        metric="temperature.probe",
        unit="degC",
        profile_version=XJP60D_PROFILE_VERSION,
        lifecycle=lifecycle,
        function=READ_FUNCTION,
        addresses=(value_address, status_address),
    )


def _le_target(unit_id: int, key: str, lifecycle: str) -> RegistryTarget:
    register = next(item for item in LE01MP_REGISTERS if item.key == key)
    channel_id = f"{unit_id}-{key.replace('_', '-')}"
    return RegistryTarget(
        target_id=f"le01mp:{channel_id}",
        device_id=f"le01mp-{unit_id}",
        kind="metric",
        key=key,
        telemetry_channel_id=channel_id,
        metric=register.metric,
        unit=register.unit,
        profile_version=LE01MP_PROFILE_VERSION,
        lifecycle=lifecycle,
        function=READ_FUNCTION,
        addresses=register.addresses,
    )



def _sdm120_target(unit_id: int, key: str, lifecycle: str) -> RegistryTarget:
    register = next(item for item in SDM120_REGISTERS if item.key == key)
    channel_id = f"{unit_id}-{key.replace('_', '-')}"
    return RegistryTarget(
        target_id=f"sdm120:{channel_id}",
        device_id=f"sdm120-{unit_id}",
        kind="metric",
        key=key,
        telemetry_channel_id=channel_id,
        metric=register.metric,
        unit=register.unit,
        profile_version=SDM120_PROFILE_VERSION,
        lifecycle=lifecycle,
        function=4,
        addresses=register.addresses,
    )


def _waveshare_8ai_target(unit_id: int, channel: int, lifecycle: str) -> RegistryTarget:
    channel_id = f"{unit_id}-ai-{channel}"
    return RegistryTarget(
        target_id=f"waveshare_8ai:{channel_id}",
        device_id=f"waveshare-8ai-{unit_id}",
        kind="channel",
        key=f"ai-{channel}",
        telemetry_channel_id=channel_id,
        metric="analog.input",
        unit="raw",
        profile_version=WAVESHARE_8AI_PROFILE_VERSION,
        lifecycle=lifecycle,
        function=4,
        addresses=(channel - 1,),
    )


def _embraco_target(unit_id: int, key: str, lifecycle: str) -> RegistryTarget:
    register = next(item for item in EMBRACO_REGISTERS if item.key == key)
    channel_id = f"{unit_id}-{key.replace('_', '-')}"
    return RegistryTarget(
        target_id=f"embraco:{channel_id}",
        device_id=f"embraco-{unit_id}",
        kind="metric",
        key=key,
        telemetry_channel_id=channel_id,
        metric=register.metric,
        unit=register.unit,
        profile_version=EMBRACO_PROFILE_VERSION,
        lifecycle=lifecycle,
        function=READ_FUNCTION,
        addresses=(register.address,),
    )

def _reconcile_le01mp_profile(
    document: RegistryDocument,
) -> tuple[RegistryDocument, list[dict[str, str]]]:
    migratable_versions = {_LEGACY_LE01MP_PROFILE_VERSION, LE01MP_PROFILE_VERSION}
    le_devices = {
        device.device_id: device
        for device in document.devices
        if device.device_family == "le01mp" and device.profile_version in migratable_versions
    }
    if not le_devices:
        return document, []

    canonical_registers = {item.key: item for item in LE01MP_REGISTERS}
    changes: list[dict[str, str]] = []
    devices: list[RegistryDevice] = []
    for device in document.devices:
        if device.device_id not in le_devices:
            devices.append(device)
            continue
        updated = replace(device, profile_version=LE01MP_PROFILE_VERSION)
        if updated != device:
            changes.append(
                {
                    "entity": "device_profile",
                    "id": device.device_id,
                    "from": device.profile_version,
                    "to": LE01MP_PROFILE_VERSION,
                }
            )
        devices.append(updated)

    targets: list[RegistryTarget] = []
    existing_keys: dict[str, set[str]] = {device_id: set() for device_id in le_devices}
    for target in document.targets:
        if target.device_id not in le_devices:
            targets.append(target)
            continue
        existing_keys[target.device_id].add(target.key)
        register = canonical_registers.get(target.key)
        updated = replace(target, profile_version=LE01MP_PROFILE_VERSION)
        if register is not None:
            updated = replace(
                updated,
                kind="metric",
                metric=register.metric,
                unit=register.unit,
                function=READ_FUNCTION,
                addresses=register.addresses,
            )
        if updated != target:
            changes.append(
                {
                    "entity": "target_profile",
                    "id": target.target_id,
                    "from": target.profile_version,
                    "to": LE01MP_PROFILE_VERSION,
                }
            )
        targets.append(updated)

    for device_id, device in sorted(le_devices.items()):
        for register in LE01MP_REGISTERS:
            if register.key in existing_keys[device_id]:
                continue
            target = _le_target(device.unit_id, register.key, "active")
            targets.append(target)
            changes.append(
                {"entity": "target", "id": target.target_id, "from": "absent", "to": "active"}
            )

    if not changes:
        return document, []
    reconciled = replace(
        document,
        revision=document.revision + 1,
        devices=tuple(devices),
        targets=tuple(targets),
        updated_at=_now(),
    )
    return _validate_document(reconciled), changes


def build_initial_document(
    settings: Settings,
    *,
    discovery_units: Iterable[int],
    legacy_active_points: tuple[tuple[int, int], ...],
) -> RegistryDocument:
    active_points = set(legacy_active_points) if mode_uses_xjp60d(settings.device_mode) else set()
    xjp_units = (
        {int(unit_id) for unit_id in discovery_units}
        | {unit_id for unit_id, _ in active_points}
        if mode_uses_xjp60d(settings.device_mode)
        else set()
    )
    le_units = set(settings.le01mp_unit_ids) if mode_uses_le01mp(settings.device_mode) else set()
    sdm120_units = (
        set(settings.sdm120_unit_ids) if mode_uses_sdm120(settings.device_mode) else set()
    )
    waveshare_8ai_units = (
        set(settings.waveshare_8ai_unit_ids)
        if mode_uses_waveshare_8ai(settings.device_mode)
        else set()
    )
    embraco_units = (
        set(settings.embraco_unit_ids) if mode_uses_embraco(settings.device_mode) else set()
    )
    family_units = {
        "xjp60d": xjp_units,
        "le01mp": le_units,
        "sdm120": sdm120_units,
        "waveshare_8ai": waveshare_8ai_units,
        "embraco": embraco_units,
    }
    duplicate_units: set[int] = set()
    families = tuple(family_units)
    for index, left in enumerate(families):
        for right in families[index + 1 :]:
            duplicate_units.update(family_units[left] & family_units[right])
    if duplicate_units:
        rendered = ", ".join(str(item) for item in sorted(duplicate_units))
        raise ValueError(f"Duplicate Modbus Unit IDs across device families: {rendered}")

    devices: list[RegistryDevice] = []
    targets: list[RegistryTarget] = []
    for unit_id in sorted(xjp_units):
        device_active = any(point[0] == unit_id for point in active_points)
        devices.append(
            RegistryDevice(
                device_id=f"xjp60d-{unit_id}",
                bus_id=BUS_ID,
                device_family="xjp60d",
                unit_id=unit_id,
                profile_version=XJP60D_PROFILE_VERSION,
                lifecycle="active" if device_active else "discovery_only",
            )
        )
        for channel in range(1, 7):
            lifecycle = "active" if (unit_id, channel) in active_points else "discovery_only"
            targets.append(_xjp_target(unit_id, channel, lifecycle))

    for unit_id in sorted(le_units):
        devices.append(
            RegistryDevice(
                device_id=f"le01mp-{unit_id}",
                bus_id=BUS_ID,
                device_family="le01mp",
                unit_id=unit_id,
                profile_version=LE01MP_PROFILE_VERSION,
                lifecycle="active",
            )
        )
        for register in LE01MP_REGISTERS:
            targets.append(_le_target(unit_id, register.key, "active"))

    for unit_id in sorted(sdm120_units):
        devices.append(
            RegistryDevice(
                device_id=f"sdm120-{unit_id}",
                bus_id=BUS_ID,
                device_family="sdm120",
                unit_id=unit_id,
                profile_version=SDM120_PROFILE_VERSION,
                lifecycle="active",
            )
        )
        for register in SDM120_REGISTERS:
            targets.append(_sdm120_target(unit_id, register.key, "active"))

    for unit_id in sorted(waveshare_8ai_units):
        devices.append(
            RegistryDevice(
                device_id=f"waveshare-8ai-{unit_id}",
                bus_id=BUS_ID,
                device_family="waveshare_8ai",
                unit_id=unit_id,
                profile_version=WAVESHARE_8AI_PROFILE_VERSION,
                lifecycle="active",
            )
        )
        for channel in range(1, WAVESHARE_8AI_CHANNEL_COUNT + 1):
            targets.append(_waveshare_8ai_target(unit_id, channel, "active"))

    for unit_id in sorted(embraco_units):
        devices.append(
            RegistryDevice(
                device_id=f"embraco-{unit_id}",
                bus_id=BUS_ID,
                device_family="embraco",
                unit_id=unit_id,
                profile_version=EMBRACO_PROFILE_VERSION,
                lifecycle="active",
            )
        )
        for register in EMBRACO_REGISTERS:
            targets.append(_embraco_target(unit_id, register.key, "active"))

    cadence = build_bootstrap_policy(
        legacy_interval_seconds=settings.sample_interval_seconds,
        bus_family_keys=((device.bus_id, device.device_family) for device in devices),
    )
    return _validate_document(
        RegistryDocument(
            schema_version=SCHEMA_VERSION,
            revision=1,
            buses=(RegistryBus(bus_id=BUS_ID, protocol="modbus_rtu", read_only=True),),
            devices=tuple(devices),
            targets=tuple(targets),
            cadence=cadence,
            updated_at=_now(),
        )
    )


class AcquisitionRegistry:
    def __init__(self, document: RegistryDocument) -> None:
        self.document = _validate_document(document)
        self._devices = {item.device_id: item for item in document.devices}
        self._targets = {item.target_id: item for item in document.targets}

    @property
    def revision(self) -> int:
        return self.document.revision

    def effective_poll_eligible(self, target: RegistryTarget) -> bool:
        device = self._devices[target.device_id]
        return (
            device.lifecycle == POLLING_LIFECYCLE
            and target.lifecycle == POLLING_LIFECYCLE
            and target.function in READ_FUNCTIONS
        )

    def eligible_targets(self, family: str | None = None) -> tuple[RegistryTarget, ...]:
        return tuple(
            target
            for target in self.document.targets
            if (family is None or self._devices[target.device_id].device_family == family)
            and self.effective_poll_eligible(target)
        )

    def eligible_xjp60d_points(self) -> tuple[tuple[int, int], ...]:
        points: list[tuple[int, int]] = []
        for target in self.eligible_targets("xjp60d"):
            if target.key.startswith("section-"):
                continue
            device = self._devices[target.device_id]
            channel = int(target.key.removeprefix("channel-"))
            points.append((device.unit_id, channel))
        return tuple(points)

    def eligible_le01mp_metrics(self) -> tuple[tuple[int, str], ...]:
        return tuple(
            (self._devices[target.device_id].unit_id, target.key)
            for target in self.eligible_targets("le01mp")
        )

    def eligible_sdm120_metrics(self) -> tuple[tuple[int, str], ...]:
        return tuple(
            (self._devices[target.device_id].unit_id, target.key)
            for target in self.eligible_targets("sdm120")
        )

    def eligible_waveshare_8ai_channels(self) -> tuple[tuple[int, int], ...]:
        result: list[tuple[int, int]] = []
        for target in self.eligible_targets("waveshare_8ai"):
            device = self._devices[target.device_id]
            result.append((device.unit_id, int(target.key.removeprefix("ai-"))))
        return tuple(result)

    def eligible_embraco_metrics(self) -> tuple[tuple[int, str], ...]:
        return tuple(
            (self._devices[target.device_id].unit_id, target.key)
            for target in self.eligible_targets("embraco")
        )

    def effective_cadence_for_device(self, device_id: str) -> tuple[float, str]:
        try:
            device = self._devices[device_id]
        except KeyError as error:
            raise ValueError(f"Unknown registry device: {device_id}") from error
        return effective_interval(
            self.document.cadence,
            device_id=device.device_id,
            bus_id=device.bus_id,
            device_family=device.device_family,
        )

    def lifecycle_counts(self) -> dict[str, int]:
        counts = {value: 0 for value in sorted(LIFECYCLES)}
        for target in self.document.targets:
            counts[target.lifecycle] += 1
        return counts

    def sanitized(self, *, audit: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        devices = []
        for device in self.document.devices:
            device_targets = [target for target in self.document.targets if target.device_id == device.device_id]
            interval, cadence_source = self.effective_cadence_for_device(device.device_id)
            devices.append(
                {
                    **asdict(device),
                    "poll_eligible_targets": sum(
                        1 for target in device_targets if self.effective_poll_eligible(target)
                    ),
                    "inventory_targets": len(device_targets),
                    "effective_interval_seconds": interval,
                    "cadence_source": cadence_source,
                }
            )
        targets = []
        for target in self.document.targets:
            interval, cadence_source = self.effective_cadence_for_device(target.device_id)
            targets.append(
                {
                    **asdict(target),
                    "addresses": list(target.addresses),
                    "poll_eligible": self.effective_poll_eligible(target),
                    "effective_interval_seconds": interval,
                    "cadence_source": cadence_source,
                }
            )
        return {
            "schema_version": self.document.schema_version,
            "revision": self.document.revision,
            "updated_at": self.document.updated_at,
            "buses": [asdict(item) for item in self.document.buses],
            "devices": devices,
            "targets": targets,
            "cadence": cadence_to_payload(self.document.cadence),
            "summary": {
                "inventory_devices": len(self.document.devices),
                "inventory_targets": len(self.document.targets),
                "poll_eligible_targets": len(self.eligible_targets()),
                "lifecycle_counts": self.lifecycle_counts(),
            },
            "recent_audit": audit or [],
        }

    def with_mutations(
        self,
        *,
        device_mutations: tuple[DeviceLifecycleMutation, ...],
        target_mutations: tuple[LifecycleMutation, ...],
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        device_ids = [item.device_id for item in device_mutations]
        target_ids = [item.target_id for item in target_mutations]
        if len(device_ids) != len(set(device_ids)):
            raise ValueError("Duplicate device mutation")
        if len(target_ids) != len(set(target_ids)):
            raise ValueError("Duplicate target mutation")
        device_changes = {item.device_id: _validate_lifecycle(item.lifecycle) for item in device_mutations}
        target_changes = {item.target_id: _validate_lifecycle(item.lifecycle) for item in target_mutations}
        unknown_devices = sorted(set(device_changes) - set(self._devices))
        unknown_targets = sorted(set(target_changes) - set(self._targets))
        if unknown_devices:
            raise ValueError(f"Unknown registry devices: {', '.join(unknown_devices)}")
        if unknown_targets:
            raise ValueError(f"Unknown registry targets: {', '.join(unknown_targets)}")

        changes: list[dict[str, str]] = []
        devices: list[RegistryDevice] = []
        for device in self.document.devices:
            lifecycle = device_changes.get(device.device_id, device.lifecycle)
            if lifecycle != device.lifecycle:
                changes.append(
                    {"entity": "device", "id": device.device_id, "from": device.lifecycle, "to": lifecycle}
                )
            devices.append(replace(device, lifecycle=lifecycle))
        targets: list[RegistryTarget] = []
        for target in self.document.targets:
            lifecycle = target_changes.get(target.target_id, target.lifecycle)
            if lifecycle != target.lifecycle:
                changes.append(
                    {"entity": "target", "id": target.target_id, "from": target.lifecycle, "to": lifecycle}
                )
            targets.append(replace(target, lifecycle=lifecycle))
        if not changes:
            raise ValueError("Registry mutation does not change acquisition eligibility")
        document = replace(
            self.document,
            revision=self.document.revision + 1,
            devices=tuple(devices),
            targets=tuple(targets),
            updated_at=_now(),
        )
        return _validate_document(document), changes

    def with_cadence_mutation(
        self,
        mutation: CadenceMutation,
    ) -> tuple[RegistryDocument, list[dict[str, str]], set[str]]:
        cadence, changes, affected = apply_cadence_mutation(
            self.document.cadence,
            mutation,
            bus_ids=(bus.bus_id for bus in self.document.buses),
            devices=self.document.devices,
        )
        document = replace(
            self.document,
            revision=self.document.revision + 1,
            cadence=cadence,
            updated_at=_now(),
        )
        return _validate_document(document), changes, affected

    def with_xjp60d_section_profile(
        self, bus_id: str, unit_id: int, *, profile_version: str
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        """#2236: change the declared attached-probe count of an enrolled section instrument in place.

        The device, its six targets and their telemetry channel identifiers stay the same, so bindings and
        history keep pointing at them. A newly declared input leaves `reserve` for the non-polling
        `discovery_only`; only an activation makes it polled. An input that is declared unattached again
        returns to `reserve`, and that is refused while it is still polled.
        """
        count = connected_count(profile_version)
        if count is None:
            raise ValueError("A section profile is required")
        device = next(
            (item for item in self.document.devices if item.bus_id == bus_id and item.unit_id == unit_id), None
        )
        previous = connected_count(device.profile_version) if device is not None else None
        if device is None or previous is None or device.device_family != "xjp60d":
            raise ValueError("No enrolled section instrument at this bus and first address")
        if previous == count:
            return self.document, []
        changes = [
            {
                "entity": "device_profile",
                "id": device.device_id,
                "from": device.profile_version,
                "to": profile_version,
            }
        ]
        targets: list[RegistryTarget] = []
        for target in self.document.targets:
            if target.device_id != device.device_id:
                targets.append(target)
                continue
            channel = int(target.key.split("-")[-1])
            lifecycle = target.lifecycle
            if channel > count:
                if lifecycle == "active":
                    raise ValueError("A polled section input cannot be declared unattached; stop it first")
                lifecycle = "reserve"
            elif channel > previous and lifecycle == "reserve":
                lifecycle = "discovery_only"
            if lifecycle != target.lifecycle:
                changes.append(
                    {"entity": "target", "id": target.target_id, "from": target.lifecycle, "to": lifecycle}
                )
            targets.append(replace(target, profile_version=profile_version, lifecycle=lifecycle))
        devices = tuple(
            replace(item, profile_version=profile_version) if item.device_id == device.device_id else item
            for item in self.document.devices
        )
        document = replace(
            self.document,
            revision=self.document.revision + 1,
            devices=devices,
            targets=tuple(targets),
            updated_at=_now(),
        )
        return _validate_document(document), changes

    def with_xjp60d_enrollment(
        self, unit_ids: Iterable[int], *, profile_version: str = XJP60D_PROFILE_VERSION,
        bus_for_unit: Callable[[int], str] | None = None,
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        count = connected_count(profile_version)
        if count is not None:
            return self.with_xjp60d_sections(unit_ids, profile_version=profile_version, bus_for_unit=bus_for_unit)
        if profile_version != XJP60D_PROFILE_VERSION:
            raise ValueError(f"Unsupported XJP60D profile: {profile_version!r}")
        requested_values = tuple(unit_ids)
        if any(not isinstance(unit_id, int) or isinstance(unit_id, bool) for unit_id in requested_values):
            raise ValueError("XJP60D Modbus Unit IDs must be integers")
        requested = set(requested_values)
        if any(not 1 <= unit_id <= 247 for unit_id in requested):
            raise ValueError("Invalid XJP60D Modbus Unit ID")
        configured_buses = {bus.bus_id for bus in self.document.buses}
        existing_by_identity = {
            (device.bus_id, device.unit_id): device
            for device in self.document.devices
        }
        existing_by_device_id = {
            device.device_id: device
            for device in self.document.devices
        }
        additions: list[tuple[int, str]] = []
        for unit_id in sorted(requested):
            bus_id = BUS_ID if bus_for_unit is None else bus_for_unit(unit_id)
            if bus_id not in configured_buses:
                raise ValueError(f"Configured bus {bus_id!r} is absent from acquisition registry")
            existing = existing_by_identity.get((bus_id, unit_id))
            if existing is not None:
                if existing.device_family != "xjp60d" or existing.profile_version != XJP60D_PROFILE_VERSION:
                    raise ValueError(f"Conflicting Modbus bus/Unit identity: {bus_id}/{unit_id}")
                continue
            conflicting = existing_by_device_id.get(f"xjp60d-{unit_id}")
            if conflicting is not None:
                raise ValueError(
                    "Conflicting Modbus Unit ownership for XJP60D enrollment: "
                    f"unit={unit_id}, registry_bus={conflicting.bus_id}, configured_bus={bus_id}"
                )
            additions.append((unit_id, bus_id))
        if not additions:
            return self.document, []
        devices = list(self.document.devices); targets = list(self.document.targets); changes: list[dict[str, str]] = []
        for unit_id, bus_id in additions:
            device_id = f"xjp60d-{unit_id}"
            devices.append(RegistryDevice(device_id, bus_id, "xjp60d", unit_id, XJP60D_PROFILE_VERSION, "discovery_only"))
            changes.append({"entity":"device","id":device_id,"from":"absent","to":"discovery_only"})
            for channel in range(1, 7):
                target = _xjp_target(unit_id, channel, "discovery_only")
                targets.append(target)
                changes.append({"entity":"target","id":target.target_id,"from":"absent","to":"discovery_only"})
        cadence = ensure_defaults_for_devices(self.document.cadence, devices)
        document = replace(self.document, revision=self.document.revision + 1, devices=tuple(devices), targets=tuple(targets), cadence=cadence, updated_at=_now())
        return _validate_document(document), changes

    def with_xjp60d_sections(self, unit_ids, *, profile_version, bus_for_unit=None):
        count = connected_count(profile_version)
        if count is None:
            raise ValueError("A section profile is required")
        devices = list(self.document.devices)
        targets = list(self.document.targets)
        buses = {bus.bus_id for bus in self.document.buses}
        changes = []
        occupied_identities = {device.device_id for device in devices}
        for base in sorted(set(unit_ids)):
            units = set(section_units(base))
            bus = BUS_ID if bus_for_unit is None else bus_for_unit(base)
            if bus not in buses:
                raise ValueError("Unknown section bus")
            existing = next((d for d in devices if d.bus_id == bus and d.unit_id == base), None)
            if existing is not None and existing.profile_version == profile_version:
                continue
            for other in devices:
                occupied = set(section_units(other.unit_id)) if connected_count(other.profile_version) is not None else {other.unit_id}
                if other.bus_id == bus and units & occupied:
                    raise ValueError(f"Overlapping Modbus section ownership on {bus}: {base}")
            stem = f"xjp60d-sections:{bus}:{base}"
            identity = str(base)
            device_id = stem
            generation = 2
            while device_id in occupied_identities:
                identity = f"{base}.{generation}"
                device_id = f"xjp60d-sections:{bus}:{identity}"
                generation += 1
            occupied_identities.add(device_id)
            devices.append(RegistryDevice(device_id, bus, "xjp60d", base, profile_version, "discovery_only"))
            changes.append({"entity": "device", "id": device_id, "from": "absent", "to": "discovery_only"})
            for channel in range(1, 7):
                channel_id = f"{bus}:{identity}-S{channel:02d}"
                target = RegistryTarget(
                    target_id=f"xjp60d-sections:{channel_id}", device_id=device_id,
                    kind="channel", key=f"section-{channel:02d}", telemetry_channel_id=channel_id,
                    metric="temperature.probe", unit="degC", profile_version=profile_version,
                    lifecycle="discovery_only" if channel <= count else "reserve",
                    function=3, addresses=(256, 257),
                )
                targets.append(target)
                changes.append({"entity": "target", "id": target.target_id, "from": "absent", "to": target.lifecycle})
        if not changes:
            return self.document, []
        doc = replace(self.document, revision=self.document.revision+1, devices=tuple(devices), targets=tuple(targets),
                      cadence=ensure_defaults_for_devices(self.document.cadence, devices), updated_at=_now())
        return _validate_document(doc), changes

    def with_section_address_change(
        self,
        device_id: str,
        *,
        previous_address: int,
        new_address: int,
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        section_units(previous_address)
        section_units(new_address)
        device = self._devices.get(device_id)
        if device is None or device.device_family != "xjp60d" or connected_count(device.profile_version) is None:
            raise ValueError("An existing section-addressed XJP60D is required")
        if device.unit_id != previous_address:
            raise ValueError("The XJP60D address changed since preparation")
        if device.lifecycle != "disabled":
            raise ValueError("Pause XJP60D polling before changing its address")
        if previous_address == new_address:
            raise ValueError("The new XJP60D address must differ from the current address")
        moved = replace(device, unit_id=new_address)
        document = replace(
            self.document,
            devices=tuple(moved if item.device_id == device_id else item for item in self.document.devices),
            revision=self.revision + 1,
            updated_at=_now(),
        )
        audit = {"entity": "device_address", "id": device_id, "from": str(previous_address), "to": str(new_address)}
        return _validate_document(document), [audit]

    def with_le01mp_enrollment(
        self,
        unit_ids: Iterable[int],
        *,
        lifecycle: str = "reserve",
        bus_for_unit: Callable[[int], str] | None = None,
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        requested_values = tuple(unit_ids)
        if any(not isinstance(unit_id, int) or isinstance(unit_id, bool) for unit_id in requested_values):
            raise ValueError("LE-01MP Modbus Unit IDs must be integers")
        requested = set(requested_values)
        if any(not 1 <= unit_id <= 247 for unit_id in requested):
            raise ValueError("Invalid LE-01MP Modbus Unit ID")
        desired_lifecycle = _validate_lifecycle(lifecycle)
        configured_buses = {bus.bus_id for bus in self.document.buses}
        existing_by_identity = {
            (device.bus_id, device.unit_id): device
            for device in self.document.devices
        }
        existing_by_device_id = {
            device.device_id: device
            for device in self.document.devices
        }
        additions: list[tuple[int, str]] = []
        for unit_id in sorted(requested):
            bus_id = BUS_ID if bus_for_unit is None else bus_for_unit(unit_id)
            if bus_id not in configured_buses:
                raise ValueError(f"Configured bus {bus_id!r} is absent from acquisition registry")
            existing = existing_by_identity.get((bus_id, unit_id))
            if existing is not None:
                if existing.device_family != "le01mp" or existing.profile_version != LE01MP_PROFILE_VERSION:
                    raise ValueError(f"Conflicting Modbus Unit ownership for LE-01MP enrollment: unit={unit_id}")
                continue
            conflicting = existing_by_device_id.get(f"le01mp-{unit_id}")
            if conflicting is not None:
                raise ValueError(
                    "Conflicting Modbus Unit ownership for LE-01MP enrollment: "
                    f"unit={unit_id}, registry_bus={conflicting.bus_id}, configured_bus={bus_id}"
                )
            additions.append((unit_id, bus_id))
        if not additions:
            return self.document, []

        devices = list(self.document.devices)
        targets = list(self.document.targets)
        changes: list[dict[str, str]] = []
        for unit_id, bus_id in additions:
            device_id = f"le01mp-{unit_id}"
            devices.append(RegistryDevice(device_id, bus_id, "le01mp", unit_id, LE01MP_PROFILE_VERSION, desired_lifecycle))
            changes.append({"entity": "device", "id": device_id, "from": "absent", "to": desired_lifecycle})
            for register in LE01MP_REGISTERS:
                target = _le_target(unit_id, register.key, desired_lifecycle)
                targets.append(target)
                changes.append({"entity": "target", "id": target.target_id, "from": "absent", "to": desired_lifecycle})
        cadence = ensure_defaults_for_devices(self.document.cadence, devices)
        document = replace(self.document, revision=self.document.revision + 1, devices=tuple(devices), targets=tuple(targets), cadence=cadence, updated_at=_now())
        return _validate_document(document), changes

    def with_sdm120_enrollment(
        self,
        unit_ids: Iterable[int],
        *,
        lifecycle: str = "active",
        bus_for_unit: Callable[[int], str] | None = None,
        scoped: bool = False,
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        requested_values = tuple(unit_ids)
        if any(
            not isinstance(unit_id, int) or isinstance(unit_id, bool)
            for unit_id in requested_values
        ):
            raise ValueError("SDM120 Modbus Unit IDs must be integers")
        requested = set(requested_values)
        if any(not 1 <= unit_id <= 247 for unit_id in requested):
            raise ValueError("Invalid SDM120 Modbus Unit ID")
        desired_lifecycle = _validate_lifecycle(lifecycle)
        configured_buses = {bus.bus_id for bus in self.document.buses}
        existing_by_identity = {
            (device.bus_id, device.unit_id): device
            for device in self.document.devices
        }
        existing_by_device_id = {
            device.device_id: device
            for device in self.document.devices
        }
        additions: list[tuple[int, str]] = []
        for unit_id in sorted(requested):
            bus_id = BUS_ID if bus_for_unit is None else bus_for_unit(unit_id)
            if bus_id not in configured_buses:
                raise ValueError(
                    f"Configured bus {bus_id!r} is absent from acquisition registry"
                )
            existing = existing_by_identity.get((bus_id, unit_id))
            if existing is not None:
                if (
                    existing.device_family != "sdm120"
                    or existing.profile_version != SDM120_PROFILE_VERSION
                ):
                    raise ValueError(
                        f"Conflicting Modbus bus/Unit identity: {bus_id}/{unit_id}"
                    )
                continue
            device_id = f"sdm120-{bus_id}-{unit_id}" if scoped else f"sdm120-{unit_id}"
            conflicting = existing_by_device_id.get(device_id)
            if conflicting is not None:
                raise ValueError(
                    "Conflicting Modbus Unit ownership for SDM120 enrollment: "
                    f"unit={unit_id}, registry_bus={conflicting.bus_id}, configured_bus={bus_id}"
                )
            additions.append((unit_id, bus_id))
        if not additions:
            return self.document, []

        devices = list(self.document.devices)
        targets = list(self.document.targets)
        changes: list[dict[str, str]] = []
        for unit_id, bus_id in additions:
            device_id = f"sdm120-{bus_id}-{unit_id}" if scoped else f"sdm120-{unit_id}"
            devices.append(
                RegistryDevice(
                    device_id,
                    bus_id,
                    "sdm120",
                    unit_id,
                    SDM120_PROFILE_VERSION,
                    desired_lifecycle,
                )
            )
            changes.append(
                {"entity": "device", "id": device_id, "from": "absent", "to": desired_lifecycle}
            )
            for register in SDM120_REGISTERS:
                target = replace(
                    _sdm120_target(unit_id, register.key, desired_lifecycle),
                    device_id=device_id,
                    target_id=f"sdm120:{bus_id}:{unit_id}-{register.key.replace('_', '-')}" if scoped else f"sdm120:{unit_id}-{register.key.replace('_', '-')}",
                    telemetry_channel_id=f"{bus_id}:{unit_id}-{register.key.replace('_', '-')}" if scoped else f"{unit_id}-{register.key.replace('_', '-')}",
                )
                targets.append(target)
                changes.append(
                    {
                        "entity": "target",
                        "id": target.target_id,
                        "from": "absent",
                        "to": desired_lifecycle,
                    }
                )
        cadence = ensure_defaults_for_devices(self.document.cadence, devices)
        document = replace(
            self.document,
            revision=self.document.revision + 1,
            devices=tuple(devices),
            targets=tuple(targets),
            cadence=cadence,
            updated_at=_now(),
        )
        return _validate_document(document), changes

    def with_waveshare_8ai_enrollment(
        self,
        unit_ids: Iterable[int],
        *,
        lifecycle: str = "active",
        bus_for_unit: Callable[[int], str] | None = None,
        scoped: bool = False,
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        requested_values = tuple(unit_ids)
        if any(not isinstance(unit_id, int) or isinstance(unit_id, bool) for unit_id in requested_values):
            raise ValueError("Waveshare 8AI Modbus Unit IDs must be integers")
        requested = set(requested_values)
        if any(not 1 <= unit_id <= 247 for unit_id in requested):
            raise ValueError("Invalid Waveshare 8AI Modbus Unit ID")
        desired_lifecycle = _validate_lifecycle(lifecycle)
        configured_buses = {bus.bus_id for bus in self.document.buses}
        existing_by_identity = {(device.bus_id, device.unit_id): device for device in self.document.devices}
        existing_by_device_id = {device.device_id: device for device in self.document.devices}
        additions: list[tuple[int, str]] = []
        for unit_id in sorted(requested):
            bus_id = BUS_ID if bus_for_unit is None else bus_for_unit(unit_id)
            if bus_id not in configured_buses:
                raise ValueError(f"Configured bus {bus_id!r} is absent from acquisition registry")
            existing = existing_by_identity.get((bus_id, unit_id))
            if existing is not None:
                if existing.device_family != "waveshare_8ai" or existing.profile_version != WAVESHARE_8AI_PROFILE_VERSION:
                    raise ValueError(f"Conflicting Modbus bus/Unit identity: {bus_id}/{unit_id}")
                continue
            device_id = f"waveshare-8ai-{bus_id}-{unit_id}" if scoped else f"waveshare-8ai-{unit_id}"
            conflicting = existing_by_device_id.get(device_id)
            if conflicting is not None:
                raise ValueError(
                    "Conflicting Modbus Unit ownership for Waveshare 8AI enrollment: "
                    f"unit={unit_id}, registry_bus={conflicting.bus_id}, configured_bus={bus_id}"
                )
            additions.append((unit_id, bus_id))
        if not additions:
            return self.document, []

        devices = list(self.document.devices)
        targets = list(self.document.targets)
        changes: list[dict[str, str]] = []
        for unit_id, bus_id in additions:
            device_id = f"waveshare-8ai-{bus_id}-{unit_id}" if scoped else f"waveshare-8ai-{unit_id}"
            devices.append(RegistryDevice(device_id, bus_id, "waveshare_8ai", unit_id, WAVESHARE_8AI_PROFILE_VERSION, desired_lifecycle))
            changes.append({"entity": "device", "id": device_id, "from": "absent", "to": desired_lifecycle})
            for channel in range(1, WAVESHARE_8AI_CHANNEL_COUNT + 1):
                target = _waveshare_8ai_target(unit_id, channel, desired_lifecycle)
                if scoped:
                    target = replace(target, device_id=device_id, target_id=f"waveshare_8ai:{bus_id}:{unit_id}-ai-{channel}", telemetry_channel_id=f"{bus_id}:{unit_id}-ai-{channel}")
                targets.append(target)
                changes.append({"entity": "target", "id": target.target_id, "from": "absent", "to": desired_lifecycle})
        cadence = ensure_defaults_for_devices(self.document.cadence, devices)
        document = replace(
            self.document, revision=self.document.revision + 1, devices=tuple(devices),
            targets=tuple(targets), cadence=cadence, updated_at=_now()
        )
        return _validate_document(document), changes

    def with_embraco_enrollment(
        self,
        unit_ids: Iterable[int],
        *,
        lifecycle: str = "active",
        bus_for_unit: Callable[[int], str] | None = None,
    ) -> tuple[RegistryDocument, list[dict[str, str]]]:
        requested_values = tuple(unit_ids)
        if any(not isinstance(unit_id, int) or isinstance(unit_id, bool) for unit_id in requested_values):
            raise ValueError("Embraco Modbus Unit IDs must be integers")
        requested = set(requested_values)
        if any(not 1 <= unit_id <= 247 for unit_id in requested):
            raise ValueError("Invalid Embraco Modbus Unit ID")
        desired_lifecycle = _validate_lifecycle(lifecycle)
        configured_buses = {bus.bus_id for bus in self.document.buses}
        existing_by_identity = {
            (device.bus_id, device.unit_id): device
            for device in self.document.devices
        }
        existing_by_device_id = {
            device.device_id: device
            for device in self.document.devices
        }
        additions: list[tuple[int, str]] = []
        for unit_id in sorted(requested):
            bus_id = BUS_ID if bus_for_unit is None else bus_for_unit(unit_id)
            if bus_id not in configured_buses:
                raise ValueError(
                    f"Configured bus {bus_id!r} is absent from acquisition registry"
                )
            device = existing_by_identity.get((bus_id, unit_id))
            if device is None:
                conflicting = existing_by_device_id.get(f"embraco-{unit_id}")
                if conflicting is not None:
                    raise ValueError(
                        "Conflicting Modbus Unit ownership for Embraco enrollment: "
                        f"unit={unit_id}, registry_bus={conflicting.bus_id}, configured_bus={bus_id}"
                    )
                additions.append((unit_id, bus_id))
                continue
            if (
                device.device_family != "embraco"
                or device.profile_version != EMBRACO_PROFILE_VERSION
            ):
                raise ValueError(
                    "Conflicting Modbus Unit ownership for Embraco enrollment: "
                    f"unit={unit_id}, registry_bus={device.bus_id}, configured_bus={bus_id}"
                )
        if not additions:
            return self.document, []

        devices = list(self.document.devices)
        targets = list(self.document.targets)
        changes: list[dict[str, str]] = []
        for unit_id, bus_id in additions:
            device_id = f"embraco-{unit_id}"
            devices.append(
                RegistryDevice(
                    device_id=device_id,
                    bus_id=bus_id,
                    device_family="embraco",
                    unit_id=unit_id,
                    profile_version=EMBRACO_PROFILE_VERSION,
                    lifecycle=desired_lifecycle,
                )
            )
            changes.append({"entity": "device", "id": device_id, "from": "absent", "to": desired_lifecycle})
            for register in EMBRACO_REGISTERS:
                target = _embraco_target(unit_id, register.key, desired_lifecycle)
                targets.append(target)
                changes.append({"entity": "target", "id": target.target_id, "from": "absent", "to": desired_lifecycle})
        cadence = ensure_defaults_for_devices(self.document.cadence, devices)
        document = replace(
            self.document,
            revision=self.document.revision + 1,
            devices=tuple(devices),
            targets=tuple(targets),
            cadence=cadence,
            updated_at=_now(),
        )
        return _validate_document(document), changes


class AcquisitionRegistryStore:
    def __init__(
        self,
        database_path: Path,
        *,
        registry_binding: Callable[[AcquisitionRegistry], AcquisitionRegistry]
        | None = None,
        configured_bus_for_unit: Callable[[int], str] | None = None,
        configured_sdm120_bus_for_unit: Callable[[int], str] | None = None,
        configured_waveshare_8ai_bus_for_unit: Callable[[int], str] | None = None,
        commissioned_bus_ids: Callable[[], set[str]] | None = None,
    ) -> None:
        if (registry_binding is None) != (configured_bus_for_unit is None):
            raise ValueError(
                "Registry binding and configured bus ownership must be configured together"
            )
        database_path.parent.mkdir(parents=True, exist_ok=True)
        self._connection = sqlite3.connect(database_path, check_same_thread=False)
        self._connection.execute("PRAGMA busy_timeout = 5000")
        self._lock = threading.Lock()
        self._registry_binding = registry_binding
        self._configured_bus_for_unit = configured_bus_for_unit
        self._configured_sdm120_bus_for_unit = configured_sdm120_bus_for_unit
        self._configured_waveshare_8ai_bus_for_unit = configured_waveshare_8ai_bus_for_unit
        self._commissioned_bus_ids = commissioned_bus_ids or (lambda: set())
        with self._connection:
            self._connection.execute(
                """
                CREATE TABLE IF NOT EXISTS acquisition_registry_state (
                    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
                    schema_version INTEGER NOT NULL,
                    revision INTEGER NOT NULL,
                    document TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            self._connection.execute(
                """
                CREATE TABLE IF NOT EXISTS acquisition_registry_audit (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    revision INTEGER NOT NULL,
                    actor TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    changes TEXT NOT NULL,
                    changed_at TEXT NOT NULL
                )
                """
            )

    def _apply_registry_binding(
        self,
        registry: AcquisitionRegistry,
        *,
        initial: bool,
    ) -> tuple[AcquisitionRegistry, list[dict[str, str]]]:
        if self._registry_binding is None:
            return registry, []
        bound = self._registry_binding(registry)
        if bound.document == registry.document:
            return registry, []

        old_buses = ",".join(bus.bus_id for bus in registry.document.buses)
        new_buses = ",".join(bus.bus_id for bus in bound.document.buses)
        changes: list[dict[str, str]] = [
            {
                "entity": "registry_buses",
                "id": "root",
                "from": old_buses,
                "to": new_buses,
            }
        ]
        old_devices = {
            device.device_id: device for device in registry.document.devices
        }
        for device in bound.document.devices:
            previous = old_devices[device.device_id]
            if previous.bus_id != device.bus_id:
                changes.append(
                    {
                        "entity": "device_bus",
                        "id": device.device_id,
                        "from": previous.bus_id,
                        "to": device.bus_id,
                    }
                )
        if registry.document.cadence != bound.document.cadence:
            changes.append(
                {
                    "entity": "cadence",
                    "id": "bus_bindings",
                    "from": "previous_bus_identity",
                    "to": "configured_bus_identity",
                }
            )

        document = bound.document
        if not initial:
            document = replace(
                document,
                revision=registry.revision + 1,
                updated_at=_now(),
            )
        return AcquisitionRegistry(document), changes

    def enroll_commissioned_bus(
        self, registry: AcquisitionRegistry, *, bus_id: str,
        expected_revision: int, actor: str,
    ) -> AcquisitionRegistry:
        """Add an empty audited bus; it cannot by itself create polling targets."""
        if not bus_id.startswith("commissioning-") or len(bus_id) != 30:
            raise ValueError("Invalid commissioned bus identity")
        if any(bus.bus_id == bus_id for bus in registry.document.buses):
            return registry
        document = replace(
            registry.document, revision=registry.revision + 1,
            buses=(*registry.document.buses, RegistryBus(bus_id, "modbus_rtu", True)),
            updated_at=_now(),
        )
        _validate_document(document)
        return self._commit_candidate(
            registry, document,
            [{"entity": "registry_bus", "id": bus_id, "from": "absent", "to": "read_only"}],
            expected_revision=expected_revision, actor=actor,
            reason="Enroll verified commissioning bus without polling targets",
        )

    def _write_state_locked(self, document: RegistryDocument, expected_revision: int | None = None) -> None:
        if expected_revision is None:
            self._connection.execute(
                """
                UPDATE acquisition_registry_state
                SET schema_version = ?, revision = ?, document = ?, updated_at = ?
                WHERE singleton = 1
                """,
                (
                    document.schema_version,
                    document.revision,
                    document_to_json(document),
                    document.updated_at,
                ),
            )
            return
        cursor = self._connection.execute(
            """
            UPDATE acquisition_registry_state
            SET schema_version = ?, revision = ?, document = ?, updated_at = ?
            WHERE singleton = 1 AND revision = ?
            """,
            (
                document.schema_version,
                document.revision,
                document_to_json(document),
                document.updated_at,
                expected_revision,
            ),
        )
        if cursor.rowcount != 1:
            raise RegistryRevisionConflict(
                f"Expected revision {expected_revision}, registry update did not apply"
            )

    def _write_audit_locked(
        self,
        document: RegistryDocument,
        *,
        actor: str,
        reason: str,
        changes: list[dict[str, str]],
    ) -> None:
        self._connection.execute(
            """
            INSERT INTO acquisition_registry_audit(
                revision, actor, reason, changes, changed_at
            ) VALUES (?, ?, ?, ?, ?)
            """,
            (
                document.revision,
                actor,
                reason,
                json.dumps(changes, separators=(",", ":"), ensure_ascii=False),
                document.updated_at,
            ),
        )

    def _commit_candidate(
        self,
        registry: AcquisitionRegistry,
        document: RegistryDocument,
        changes: list[dict[str, str]],
        *,
        expected_revision: int,
        actor: str,
        reason: str,
    ) -> AcquisitionRegistry:
        normalized_actor = actor.strip()[:200]
        normalized_reason = reason.strip()[:500]
        if not normalized_actor:
            raise ValueError("Registry mutation actor is required")
        if not normalized_reason:
            raise ValueError("Registry mutation reason is required")
        if expected_revision != registry.revision:
            raise RegistryRevisionConflict(
                f"Expected revision {expected_revision}, current revision is {registry.revision}"
            )
        with self._lock:
            self._connection.execute("BEGIN IMMEDIATE")
            try:
                row = self._connection.execute(
                    "SELECT revision FROM acquisition_registry_state WHERE singleton = 1"
                ).fetchone()
                database_revision = int(row[0]) if row else 0
                if database_revision != expected_revision:
                    raise RegistryRevisionConflict(
                        f"Expected revision {expected_revision}, database revision is {database_revision}"
                    )
                self._write_state_locked(document, expected_revision)
                self._write_audit_locked(
                    document,
                    actor=normalized_actor,
                    reason=normalized_reason,
                    changes=changes,
                )
                self._connection.commit()
            except Exception:
                self._connection.rollback()
                raise
        return AcquisitionRegistry(document)

    def _reconcile_sdm120_runtime_opt_in(
        self,
        registry: AcquisitionRegistry,
        configured_unit_ids: Iterable[int],
    ) -> tuple[AcquisitionRegistry, list[dict[str, str]]]:
        configured = set(configured_unit_ids)
        commissioned = self._commissioned_bus_ids()
        device_mutations: list[DeviceLifecycleMutation] = []
        target_mutations: list[LifecycleMutation] = []
        sdm120_device_ids: set[str] = set()

        for device in registry.document.devices:
            if device.device_family != "sdm120" or device.bus_id in commissioned:
                continue
            sdm120_device_ids.add(device.device_id)
            desired = "active" if device.unit_id in configured else "reserve"
            if device.lifecycle != desired:
                device_mutations.append(DeviceLifecycleMutation(device.device_id, desired))

        desired_by_device = {
            device.device_id: ("active" if device.unit_id in configured else "reserve")
            for device in registry.document.devices
            if device.device_id in sdm120_device_ids
        }
        for target in registry.document.targets:
            desired = desired_by_device.get(target.device_id)
            if desired is not None and target.lifecycle != desired:
                target_mutations.append(LifecycleMutation(target.target_id, desired))

        if not device_mutations and not target_mutations:
            return registry, []

        document, changes = registry.with_mutations(
            device_mutations=tuple(device_mutations),
            target_mutations=tuple(target_mutations),
        )
        return AcquisitionRegistry(document), changes

    def _reconcile_waveshare_8ai_runtime_opt_in(
        self, registry: AcquisitionRegistry, configured_unit_ids: Iterable[int]
    ) -> tuple[AcquisitionRegistry, list[dict[str, str]]]:
        configured = set(configured_unit_ids)
        commissioned = self._commissioned_bus_ids()
        device_mutations: list[DeviceLifecycleMutation] = []
        target_mutations: list[LifecycleMutation] = []
        device_ids: set[str] = set()
        for device in registry.document.devices:
            if device.device_family != "waveshare_8ai" or device.bus_id in commissioned:
                continue
            device_ids.add(device.device_id)
            desired = "active" if device.unit_id in configured else "reserve"
            if device.lifecycle != desired:
                device_mutations.append(DeviceLifecycleMutation(device.device_id, desired))
        desired_by_device = {
            device.device_id: ("active" if device.unit_id in configured else "reserve")
            for device in registry.document.devices if device.device_id in device_ids
        }
        for target in registry.document.targets:
            desired = desired_by_device.get(target.device_id)
            if desired is not None and target.lifecycle != desired:
                target_mutations.append(LifecycleMutation(target.target_id, desired))
        if not device_mutations and not target_mutations:
            return registry, []
        document, changes = registry.with_mutations(
            device_mutations=tuple(device_mutations), target_mutations=tuple(target_mutations)
        )
        return AcquisitionRegistry(document), changes

    def load_or_migrate(
        self,
        settings: Settings,
        *,
        discovery_units: Iterable[int],
        legacy_active_points: tuple[tuple[int, int], ...],
    ) -> AcquisitionRegistry:
        with self._lock, self._connection:
            row = self._connection.execute(
                "SELECT document FROM acquisition_registry_state WHERE singleton = 1"
            ).fetchone()
            if row is not None:
                raw = str(row[0])
                payload = json.loads(raw)
                if not isinstance(payload, dict):
                    raise ValueError("Acquisition registry payload must be an object")
                schema = int(payload.get("schema_version", 0))
                if schema == LEGACY_SCHEMA_VERSION:
                    document, migration_changes = _migrate_v1_document(raw, settings)
                    self._write_state_locked(document)
                    self._write_audit_locked(
                        document,
                        actor="system:migration",
                        reason="Migrate acquisition registry v1 to persisted device cadence v2",
                        changes=migration_changes,
                    )
                elif schema == SCHEMA_VERSION:
                    document = document_from_json(raw)
                else:
                    raise ValueError(f"Unsupported acquisition registry schema_version={schema}")

                reconciled, changes = _reconcile_le01mp_profile(document)
                if changes:
                    self._write_state_locked(reconciled)
                    self._write_audit_locked(
                        reconciled,
                        actor="system:migration",
                        reason="Upgrade LE-01MP read-only profile with cumulative active energy",
                        changes=changes,
                    )
                registry = AcquisitionRegistry(reconciled)
                registry, sdm120_lifecycle_changes = self._reconcile_sdm120_runtime_opt_in(
                    registry,
                    settings.sdm120_unit_ids,
                )
                if sdm120_lifecycle_changes:
                    self._write_state_locked(registry.document)
                    self._write_audit_locked(
                        registry.document,
                        actor="system:configuration",
                        reason="Reconcile Eastron SDM120 polling lifecycle with explicit runtime opt-in",
                        changes=sdm120_lifecycle_changes,
                    )
                registry, waveshare_lifecycle_changes = self._reconcile_waveshare_8ai_runtime_opt_in(
                    registry, settings.waveshare_8ai_unit_ids
                )
                if waveshare_lifecycle_changes:
                    self._write_state_locked(registry.document)
                    self._write_audit_locked(
                        registry.document, actor="system:configuration",
                        reason="Reconcile Waveshare 8AI polling lifecycle with explicit runtime opt-in",
                        changes=waveshare_lifecycle_changes,
                    )
                registry, topology_changes = self._apply_registry_binding(
                    registry,
                    initial=False,
                )
                if topology_changes:
                    self._write_state_locked(registry.document)
                    self._write_audit_locked(
                        registry.document,
                        actor="system:configuration",
                        reason="Bind acquisition registry to explicit RS-485 topology",
                        changes=topology_changes,
                    )
                if settings.sdm120_unit_ids:
                    candidate, sdm120_changes = registry.with_sdm120_enrollment(
                        settings.sdm120_unit_ids,
                        lifecycle="active",
                        bus_for_unit=(
                            self._configured_sdm120_bus_for_unit
                            or self._configured_bus_for_unit
                        ),
                    )
                    if sdm120_changes:
                        self._write_state_locked(candidate)
                        self._write_audit_locked(
                            candidate,
                            actor="system:configuration",
                            reason="Enroll explicitly configured read-only Eastron SDM120 units",
                            changes=sdm120_changes,
                        )
                        registry = AcquisitionRegistry(candidate)
                if settings.waveshare_8ai_unit_ids:
                    candidate, waveshare_changes = registry.with_waveshare_8ai_enrollment(
                        settings.waveshare_8ai_unit_ids, lifecycle="active",
                        bus_for_unit=(self._configured_waveshare_8ai_bus_for_unit or self._configured_bus_for_unit),
                    )
                    if waveshare_changes:
                        self._write_state_locked(candidate)
                        self._write_audit_locked(
                            candidate, actor="system:configuration",
                            reason="Enroll explicitly configured read-only Waveshare 8AI units",
                            changes=waveshare_changes,
                        )
                        registry = AcquisitionRegistry(candidate)
                if settings.embraco_unit_ids:
                    candidate, embraco_changes = registry.with_embraco_enrollment(
                        settings.embraco_unit_ids,
                        lifecycle="active",
                        bus_for_unit=self._configured_bus_for_unit,
                    )
                    if embraco_changes:
                        self._write_state_locked(candidate)
                        self._write_audit_locked(
                            candidate,
                            actor="system:configuration",
                            reason="Enroll explicitly configured read-only Embraco Sync units",
                            changes=embraco_changes,
                        )
                        registry = AcquisitionRegistry(candidate)
                return registry

            deferred_sdm120_units: tuple[int, ...] = ()
            deferred_waveshare_8ai_units: tuple[int, ...] = ()
            initial_settings = settings
            if settings.sdm120_unit_ids and self._configured_sdm120_bus_for_unit is not None:
                deferred_sdm120_units = settings.sdm120_unit_ids
                initial_settings = replace(settings, sdm120_unit_ids=())
            if settings.waveshare_8ai_unit_ids and self._configured_waveshare_8ai_bus_for_unit is not None:
                deferred_waveshare_8ai_units = settings.waveshare_8ai_unit_ids
                initial_settings = replace(initial_settings, waveshare_8ai_unit_ids=())

            document = build_initial_document(
                initial_settings,
                discovery_units=discovery_units,
                legacy_active_points=legacy_active_points,
            )
            registry, topology_changes = self._apply_registry_binding(
                AcquisitionRegistry(document),
                initial=True,
            )
            initial_configuration_changes = list(topology_changes)
            if deferred_sdm120_units:
                candidate, sdm120_changes = registry.with_sdm120_enrollment(
                    deferred_sdm120_units,
                    lifecycle="active",
                    bus_for_unit=self._configured_sdm120_bus_for_unit,
                )
                registry = AcquisitionRegistry(candidate)
                initial_configuration_changes.extend(sdm120_changes)
            if deferred_waveshare_8ai_units:
                candidate, waveshare_changes = registry.with_waveshare_8ai_enrollment(
                    deferred_waveshare_8ai_units, lifecycle="active",
                    bus_for_unit=self._configured_waveshare_8ai_bus_for_unit,
                )
                registry = AcquisitionRegistry(candidate)
                initial_configuration_changes.extend(waveshare_changes)
            document = registry.document
            self._connection.execute(
                """
                INSERT INTO acquisition_registry_state(
                    singleton, schema_version, revision, document, updated_at
                ) VALUES (1, ?, ?, ?, ?)
                """,
                (
                    document.schema_version,
                    document.revision,
                    document_to_json(document),
                    document.updated_at,
                ),
            )
            self._write_audit_locked(
                document,
                actor="system:migration",
                reason="Migrate legacy acquisition topology into registry v2",
                changes=[
                    {"entity": "registry", "id": "root", "from": "absent", "to": "v2"},
                    *initial_configuration_changes,
                    *[
                        {
                            "entity": "cadence_family_default",
                            "id": f"{item.bus_id}/{item.device_family}",
                            "from": "legacy_priority_policy",
                            "to": str(item.interval_seconds),
                        }
                        for item in document.cadence.family_defaults
                    ],
                ],
            )
            return AcquisitionRegistry(document)

    def update(
        self,
        registry: AcquisitionRegistry,
        *,
        expected_revision: int,
        actor: str,
        reason: str,
        device_mutations: tuple[DeviceLifecycleMutation, ...],
        target_mutations: tuple[LifecycleMutation, ...],
    ) -> AcquisitionRegistry:
        document, changes = registry.with_mutations(
            device_mutations=device_mutations,
            target_mutations=target_mutations,
        )
        return self._commit_candidate(
            registry,
            document,
            changes,
            expected_revision=expected_revision,
            actor=actor,
            reason=reason,
        )

    def update_cadence(
        self,
        registry: AcquisitionRegistry,
        *,
        expected_revision: int,
        actor: str,
        reason: str,
        mutation: CadenceMutation,
    ) -> AcquisitionRegistry:
        document, changes, _affected = registry.with_cadence_mutation(mutation)
        return self._commit_candidate(
            registry,
            document,
            changes,
            expected_revision=expected_revision,
            actor=actor,
            reason=reason,
        )

    def change_section_address(
        self,
        registry: AcquisitionRegistry,
        device_id: str,
        *,
        expected_revision: int,
        previous_address: int,
        new_address: int,
        actor: str,
        reason: str,
    ) -> AcquisitionRegistry:
        document, changes = registry.with_section_address_change(
            device_id, previous_address=previous_address, new_address=new_address,
        )
        return self._commit_candidate(
            registry,
            document,
            changes,
            expected_revision=expected_revision,
            actor=actor,
            reason=reason,
        )

    def last_section_address_change(self, device_id: str) -> dict[str, str] | None:
        """Return the newest audited address change of one section device, if any."""
        with self._lock:
            rows = self._connection.execute(
                "SELECT changes FROM acquisition_registry_audit WHERE changes LIKE ? ORDER BY id DESC",
                ('%"device_address"%',),
            ).fetchall()
        for (encoded,) in rows:
            try:
                changes = json.loads(str(encoded))
            except json.JSONDecodeError:
                continue
            for change in changes if isinstance(changes, list) else []:
                if isinstance(change, dict) and change.get("entity") == "device_address" and change.get("id") == device_id:
                    return {"from": str(change.get("from")), "to": str(change.get("to"))}
        return None

    def enroll_xjp60d(
        self,
        registry: AcquisitionRegistry,
        *,
        expected_revision: int,
        unit_ids: Iterable[int],
        actor: str,
        reason: str,
        profile_version: str = XJP60D_PROFILE_VERSION,
        bus_for_unit: Callable[[int], str] | None = None,
    ) -> AcquisitionRegistry:
        document, changes = registry.with_xjp60d_enrollment(
            unit_ids, profile_version=profile_version, bus_for_unit=bus_for_unit
        )
        if not changes:
            return registry
        return self._commit_candidate(
            registry,
            document,
            changes,
            expected_revision=expected_revision,
            actor=actor,
            reason=reason,
        )

    def reprofile_xjp60d_sections(
        self,
        registry: AcquisitionRegistry,
        *,
        expected_revision: int,
        bus_id: str,
        unit_id: int,
        profile_version: str,
        actor: str,
        reason: str,
    ) -> AcquisitionRegistry:
        """#2236: persist an in-place change of a section instrument's attached-probe count, with an audit row."""
        document, changes = registry.with_xjp60d_section_profile(
            bus_id, unit_id, profile_version=profile_version
        )
        if not changes:
            return registry
        return self._commit_candidate(
            registry,
            document,
            changes,
            expected_revision=expected_revision,
            actor=actor,
            reason=reason,
        )

    def enroll_le01mp(
        self, registry: AcquisitionRegistry, *, expected_revision: int, unit_ids: Iterable[int], actor: str, reason: str,
        bus_for_unit: Callable[[int], str] | None = None,
    ) -> AcquisitionRegistry:
        document, changes = registry.with_le01mp_enrollment(
            unit_ids, lifecycle="reserve", bus_for_unit=bus_for_unit or self._configured_bus_for_unit
        )
        if not changes:
            return registry
        return self._commit_candidate(registry, document, changes, expected_revision=expected_revision, actor=actor, reason=reason)

    def enroll_sdm120(
        self,
        registry: AcquisitionRegistry,
        *,
        expected_revision: int,
        unit_ids: Iterable[int],
        actor: str,
        reason: str,
        bus_for_unit: Callable[[int], str] | None = None,
        scoped: bool = False,
    ) -> AcquisitionRegistry:
        document, changes = registry.with_sdm120_enrollment(
            unit_ids,
            lifecycle="reserve",
            scoped=scoped,
            bus_for_unit=(
                bus_for_unit
                or self._configured_sdm120_bus_for_unit
                or self._configured_bus_for_unit
            ),
        )
        if not changes:
            return registry
        return self._commit_candidate(
            registry,
            document,
            changes,
            expected_revision=expected_revision,
            actor=actor,
            reason=reason,
        )

    def enroll_embraco(
        self, registry: AcquisitionRegistry, *, expected_revision: int, unit_ids: Iterable[int], actor: str, reason: str,
        bus_for_unit: Callable[[int], str] | None = None,
    ) -> AcquisitionRegistry:
        document, changes = registry.with_embraco_enrollment(
            unit_ids, lifecycle="reserve", bus_for_unit=bus_for_unit or self._configured_bus_for_unit
        )
        if not changes:
            return registry
        return self._commit_candidate(registry, document, changes, expected_revision=expected_revision, actor=actor, reason=reason)

    def enroll_waveshare_8ai(
        self, registry: AcquisitionRegistry, *, expected_revision: int, unit_ids: Iterable[int],
        actor: str, reason: str, bus_for_unit: Callable[[int], str] | None = None, scoped: bool = False,
    ) -> AcquisitionRegistry:
        document, changes = registry.with_waveshare_8ai_enrollment(
            unit_ids, lifecycle="reserve", scoped=scoped,
            bus_for_unit=bus_for_unit or self._configured_waveshare_8ai_bus_for_unit or self._configured_bus_for_unit,
        )
        if not changes:
            return registry
        return self._commit_candidate(registry, document, changes, expected_revision=expected_revision, actor=actor, reason=reason)

    def recent_audit(self, limit: int = 20) -> list[dict[str, Any]]:
        bounded = min(100, max(1, limit))
        with self._lock:
            rows = self._connection.execute(
                """
                SELECT revision, actor, reason, changes, changed_at
                FROM acquisition_registry_audit
                ORDER BY id DESC
                LIMIT ?
                """,
                (bounded,),
            ).fetchall()
        return [
            {
                "revision": int(row[0]),
                "actor": str(row[1]),
                "reason": str(row[2]),
                "changes": json.loads(str(row[3])),
                "changed_at": str(row[4]),
            }
            for row in rows
        ]


def parse_registry_mutation(
    payload: dict[str, Any],
) -> tuple[
    int,
    str,
    tuple[DeviceLifecycleMutation, ...],
    tuple[LifecycleMutation, ...],
]:
    expected_revision = payload.get("expected_revision")
    reason = payload.get("reason")
    if not isinstance(expected_revision, int) or isinstance(expected_revision, bool) or expected_revision < 1:
        raise ValueError("expected_revision must be a positive integer")
    if not isinstance(reason, str):
        raise ValueError("reason must be a string")
    raw_devices = payload.get("devices", [])
    raw_targets = payload.get("targets", [])
    if not isinstance(raw_devices, list) or not isinstance(raw_targets, list):
        raise ValueError("devices and targets must be arrays")
    if len(raw_devices) + len(raw_targets) > 500:
        raise ValueError("Registry mutation is too large")

    devices: list[DeviceLifecycleMutation] = []
    for item in raw_devices:
        if not isinstance(item, dict):
            raise ValueError("Device mutations must be objects")
        device_id = item.get("device_id")
        lifecycle = item.get("lifecycle")
        if not isinstance(device_id, str) or not isinstance(lifecycle, str):
            raise ValueError("Device mutation requires device_id and lifecycle")
        devices.append(DeviceLifecycleMutation(device_id, lifecycle))

    targets: list[LifecycleMutation] = []
    for item in raw_targets:
        if not isinstance(item, dict):
            raise ValueError("Target mutations must be objects")
        target_id = item.get("target_id")
        lifecycle = item.get("lifecycle")
        if not isinstance(target_id, str) or not isinstance(lifecycle, str):
            raise ValueError("Target mutation requires target_id and lifecycle")
        targets.append(LifecycleMutation(target_id, lifecycle))

    if not devices and not targets:
        raise ValueError("Registry mutation requires at least one device or target")
    return expected_revision, reason, tuple(devices), tuple(targets)
