"""Read-only session candidates from the Device Agent's sanitized registry.

The caller must still check organization ownership, commissioning state, analog
configuration and current telemetry before offering or binding any candidate.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.refrigeration.commissioned_channels import SECTION_PROFILE, section_temperature
from app.sessions.production_contract import ProductionChannel


@dataclass(frozen=True, slots=True)
class SessionCandidate:
    spec: ProductionChannel
    bus_id: str
    unit_id: int
    profile_id: str
    source: str
    input_number: int | None = None


# Match the accepted FC04 register pairs in Device Agent sdm120.py. A future
# profile version must be reviewed before inheriting this register map.
_SDM120_REGISTERS = {
    "voltage": (0, "electrical.voltage", "V"),
    "current": (6, "electrical.current", "A"),
    "active_power": (12, "electrical.power.active", "W"),
    "apparent_power": (18, "electrical.power.apparent", "VA"),
    "reactive_power": (24, "electrical.power.reactive", "var"),
    "power_factor": (30, "electrical.power_factor", "ratio"),
    "frequency": (70, "electrical.frequency", "Hz"),
    "import_active_energy": (72, "electrical.energy.active", "kWh"),
}
_ISOLATED_BUS = re.compile(r"commissioning-[0-9a-f]{16}")


def _index(rows: object, key: str) -> dict[str, dict]:
    if not isinstance(rows, list):
        raise ValueError("Missing registry collection")
    index = {}
    for row in rows:
        identity = row.get(key) if isinstance(row, dict) else None
        if not isinstance(identity, str) or not identity.strip() or identity in index:
            raise ValueError("Invalid or ambiguous registry identity")
        index[identity] = row
    return index


def _candidate(
    node_id: str, device: dict, target: dict, channel: str
) -> SessionCandidate | None:
    bus, unit_id = device["bus_id"], device["unit_id"]
    version, key = device.get("profile_version"), target.get("key")
    if not isinstance(version, str) or not isinstance(key, str):
        return None
    family = device.get("device_family")
    sections = SECTION_PROFILE.fullmatch(version)
    input_number = None
    if family == "xjp60d" and sections:
        probe = section_temperature(channel)
        if (
            probe is None
            or probe.input_number > int(sections[1])
            or not channel.startswith(f"{bus}:")
            or unit_id > 242
        ):
            return None
        # The instrument retains its original identity after a bus address
        # change. Its current first address is used for commissioning checks.
        device_id = f"xjp60d-sections:{channel.rsplit('-', 1)[0]}"
        target_id = f"xjp60d-sections:{channel}"
        equipment_id = probe.equipment_id
        source = "dixell-xjp60d-sections"
        profile_id = f"{source}-{sections[1]}"
        expected_key = f"section-{probe.input_number:02d}"
        kind, metric, unit = "channel", "temperature.probe", "degC"
        function, addresses = 3, [256, 257]
    elif not _ISOLATED_BUS.fullmatch(bus):
        # Unscoped legacy aliases do not distinguish identical unit IDs.
        return None
    elif family == "sdm120" and version == "eastron-sdm120m-fc04-v1":
        register = _SDM120_REGISTERS.get(key)
        if register is None or channel != f"{bus}:{unit_id}-{key.replace('_', '-')}":
            return None
        address, metric, unit = register
        device_id, target_id = f"sdm120-{bus}-{unit_id}", f"sdm120:{channel}"
        equipment_id = f"SDM120M:{bus}:{unit_id}"
        source = profile_id = "eastron-sdm120m"
        expected_key, kind = key, "metric"
        function, addresses = 4, [address, address + 1]
    elif (
        family == "waveshare_8ai"
        and version == "waveshare-modbus-rtu-analog-input-8ch-b-v3-readonly-v1"
    ):
        port = re.fullmatch(r"ai-([1-8])", key)
        if not port or channel != f"{bus}:{unit_id}-{key}":
            return None
        input_number = int(port[1])
        device_id = f"waveshare-8ai-{bus}-{unit_id}"
        target_id = f"waveshare_8ai:{channel}"
        equipment_id = f"WAVESHARE-8AI:{bus}:{unit_id}"
        source, profile_id = "waveshare-analog-input-8ch-b-v3", "waveshare-8ai-b-v3"
        expected_key, kind, metric, unit = key, "channel", "analog.input", "raw"
        function, addresses = 4, [input_number - 1]
    else:
        return None

    if (
        device["device_id"] != device_id
        or target["target_id"] != target_id
        or target.get("profile_version") != version
        or target.get("kind") != kind
        or key != expected_key
        or target.get("metric") != metric
        or target.get("unit") != unit
        or type(target.get("function")) is not int
        or target["function"] != function
        or target.get("addresses") != addresses
        or any(type(value) is not int for value in target["addresses"])
    ):
        return None
    spec = ProductionChannel(
        node_id, equipment_id, channel, metric, unit, source, version, key, addresses[0]
    )
    return SessionCandidate(spec, bus, unit_id, profile_id, source, input_number)


def profile_candidates(registry: dict, node_id: str) -> tuple[SessionCandidate, ...]:
    """Reject ambiguous snapshots and omit ineligible or unsupported targets."""
    if (
        not isinstance(registry, dict)
        or not isinstance(node_id, str)
        or not 1 <= len(node_id) <= 64
        or node_id.strip() != node_id
        or registry.get("node_id", node_id) != node_id
        or type(registry.get("schema_version")) is not int
        or registry["schema_version"] != 2
        or type(registry.get("revision")) is not int
        or registry["revision"] < 1
    ):
        raise ValueError("Invalid acquisition registry or node")
    buses = _index(registry.get("buses"), "bus_id")
    devices = _index(registry.get("devices"), "device_id")
    targets = _index(registry.get("targets"), "target_id")
    occupied: set[tuple[str, int]] = set()
    active = {}
    for device_id, device in devices.items():
        bus_id, unit_id = device.get("bus_id"), device.get("unit_id")
        if not isinstance(bus_id, str) or type(unit_id) is not int or not 1 <= unit_id <= 247:
            continue
        bus = buses.get(bus_id, {})
        version = device.get("profile_version")
        # All six section addresses belong to this device, even with no probes.
        span = 6 if isinstance(version, str) and SECTION_PROFILE.fullmatch(version) else 1
        for address in range(unit_id, unit_id + span):
            if (bus_id, address) in occupied:
                raise ValueError("Ambiguous Modbus address ownership")
            occupied.add((bus_id, address))
        if (
            bus.get("read_only") is True
            and bus.get("protocol") == "modbus_rtu"
            and device.get("lifecycle") == "active"
        ):
            active[device_id] = device

    channels: set[tuple[str, str]] = set()
    candidates = []
    for target in targets.values():
        device_id, channel = target.get("device_id"), target.get("telemetry_channel_id")
        if not isinstance(device_id, str) or not isinstance(channel, str):
            continue
        family = devices.get(device_id, {}).get("device_family")
        if not isinstance(family, str):
            continue
        if (family, channel) in channels:
            raise ValueError("Ambiguous telemetry channel")
        channels.add((family, channel))
        if (
            device_id in active
            and target.get("lifecycle") == "active"
            and target.get("poll_eligible") is True
        ):
            candidate = _candidate(node_id, active[device_id], target, channel)
            if candidate is not None:
                candidates.append(candidate)
    return tuple(candidates)
