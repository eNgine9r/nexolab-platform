from __future__ import annotations

from xjp60d_sections import connected_count, section_units, section_equipment_id, read_section, SOURCE as SECTION_SOURCE, is_attached_count_increase

import logging
import os
import signal
import threading
import time
import uuid
from dataclasses import asdict, replace
from pathlib import Path
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from typing import Any

from acquisition_capacity import BusCapacityProfile
from akcc25 import AKCC25ProReader
from acquisition_registry import AcquisitionRegistry, DeviceLifecycleMutation, LifecycleMutation, RegistryRevisionConflict
from commissioning_connections import connection_inventory, resolve_commissioning_adapter
from commissioning_search import parse_search_request, run_search
from commissioning_activation import (
    CommissioningActivationJournal,
    CommissioningActivationRequest,
    activation_fingerprint,
    parse_activation_request,
)
from commissioning_buses import CommissionedBus, CommissionedBusStore
from commissioning_preflight import (
    CommissioningPreflightRequest,
    PROFILES,
    PreflightBus,
    PreflightExecutionError,
    PreflightObservation,
    PreflightProfile,
    canonical_serial_identifier,
    execute_preflight,
    parse_preflight_request,
)
from adaptive_main import (
    AdaptiveRegistryDeviceAgent,
    AdaptiveRegistryHealthHandler,
)
from adaptive_scheduler import (
    AdaptiveAcquisitionScheduler,
    ScheduledResult,
    SchedulerTarget,
)
from dual_bus_registry import TopologyAwareEnrollmentStore
from embraco import EmbracoSyncReader
from le01mp import LE01MPReader
from sdm120 import SDM120Reader
from waveshare_8ai import Waveshare8AIReader
from main import (
    Settings,
    TelemetryRecord,
    mode_uses_embraco,
    mode_uses_le01mp,
    mode_uses_sdm120,
    mode_uses_waveshare_8ai,
    mode_uses_xjp60d,
    run_agent_with_health_server,
)
from managed_main import (
    DiscoveryAlreadyRunningError,
    LOG,
    XJP60DDiscoveryScanner,
)
from modbus_rtu import (
    ModbusError,
    ModbusExceptionResponse,
    ModbusProtocolError,
    ModbusRTUClient,
    ModbusRequestMeasurement,
    ModbusTimeoutError,
)
from rs485_bus_metrics import RS485BusRequestMetrics
from rs485_buses import RS485BusTopology
from xjp60d import XJP60DReader


class _AllBusOperationLock:
    """Acquire every configured physical bus lock in deterministic order."""

    def __init__(self, locks: dict[str, threading.Lock]) -> None:
        self._locks = locks
        self._guard = threading.RLock()
        self._acquired = threading.local()

    def __enter__(self) -> "_AllBusOperationLock":
        acquired: list[threading.Lock] = []
        self._guard.acquire()
        try:
            for bus_id in sorted(self._locks):
                lock = self._locks[bus_id]
                lock.acquire()
                acquired.append(lock)
        except BaseException:
            for lock in reversed(acquired):
                lock.release()
            self._guard.release()
            raise
        self._acquired.locks = acquired
        return self

    def __exit__(self, exc_type: object, exc: object, traceback: object) -> None:
        del exc_type, exc, traceback
        for lock in reversed(self._acquired.locks):
            lock.release()
        del self._acquired.locks
        self._guard.release()

    def register(self, bus_id: str, lock: threading.Lock) -> None:
        with self._guard:
            existing = self._locks.get(bus_id)
            if existing is not None and existing is not lock:
                raise ValueError("A different operation lock already owns this bus")
            self._locks[bus_id] = lock


class DualBusAdaptiveRegistryDeviceAgent(AdaptiveRegistryDeviceAgent):
    """Adaptive Device Agent with one transport and operation lock per RS-485 bus."""

    def __init__(self, settings: Settings) -> None:
        configured_topology = RS485BusTopology.explicit_from_environment(settings)
        self._commissioned_bus_store = CommissionedBusStore(settings.database_path)
        commissioned = self._commissioned_bus_store.active_buses()
        if commissioned and configured_topology is None:
            raise ValueError("Persisted commissioning buses require explicit configured topology")
        if configured_topology is not None:
            configured_topology = configured_topology.with_commissioned_buses(commissioned)
            # Binding callbacks can be reused if the topology is extended later.
            self.rs485_topology = configured_topology
        sdm120_bus_for_unit = None
        if configured_topology is not None and settings.sdm120_bus_id is not None:
            sdm120_bus_for_unit = lambda unit_id: configured_topology.bus_for_unit_on(
                unit_id, settings.sdm120_bus_id or ""
            )
        waveshare_8ai_bus_for_unit = None
        if configured_topology is not None and settings.waveshare_8ai_bus_id is not None:
            waveshare_8ai_bus_for_unit = lambda unit_id: configured_topology.bus_for_unit_on(
                unit_id, settings.waveshare_8ai_bus_id or ""
            )
        topology_store = (
            TopologyAwareEnrollmentStore(
                settings.database_path,
                bus_for_unit=lambda unit_id: self.rs485_topology.bus_for_unit(unit_id),
                bind_registry=lambda registry: self.rs485_topology.bind_registry(registry),
                sdm120_bus_for_unit=sdm120_bus_for_unit,
                waveshare_8ai_bus_for_unit=waveshare_8ai_bus_for_unit,
                commissioned_bus_ids=lambda: set(self.rs485_topology.commissioned_bus_ids),
            )
            if configured_topology is not None
            else None
        )
        super().__init__(settings, registry_store=topology_store)
        self.rs485_topology = configured_topology or RS485BusTopology.from_environment(
            self.settings,
            self._registry_snapshot(),
        )
        self.rs485_bus_metrics = RS485BusRequestMetrics()
        self._bus_clients: dict[str, ModbusRTUClient] = {}
        self._bus_xjp60d_readers: dict[str, XJP60DReader] = {}
        self._bus_le01mp_readers: dict[str, LE01MPReader] = {}
        self._bus_sdm120_readers: dict[str, SDM120Reader] = {}
        self._bus_waveshare_8ai_readers: dict[str, Waveshare8AIReader] = {}
        self._bus_embraco_readers: dict[str, EmbracoSyncReader] = {}
        self._bus_operation_locks: dict[str, threading.Lock] = {}
        self._topology_enrollment_store = topology_store
        self._commissioning_activation_journal = CommissioningActivationJournal(settings.database_path)
        self._commissioning_adapter_locks: dict[str, threading.Lock] = {}
        self._commissioning_adapter_locks_guard = threading.Lock()
        self._topology_change_lock = threading.Lock()

        if not self.rs485_topology.explicit:
            return

        with self._registry_lock:
            self._registry = self.rs485_topology.bind_registry(self._registry)

        self._bus_operation_locks = {
            binding.bus_id: threading.Lock()
            for binding in self.rs485_topology.bindings
        }
        self._bus_operation_lock = _AllBusOperationLock(  # type: ignore[assignment]
            self._bus_operation_locks
        )
        for binding in self.rs485_topology.bindings:
            commissioned_bus = binding.bus_id in self.rs485_topology.commissioned_bus_ids
            client = ModbusRTUClient(
                binding.serial_device,
                baudrate=binding.baudrate,
                parity=binding.parity,
                stopbits=binding.stopbits,
                timeout=binding.timeout_seconds,
                retries=binding.retries,
                request_observer=self._logical_bus_observer(binding.bus_id),
                exclusive=commissioned_bus,
            )
            self._bus_clients[binding.bus_id] = client
            if commissioned_bus or mode_uses_xjp60d(self.settings.device_mode):
                self._bus_xjp60d_readers[binding.bus_id] = XJP60DReader(
                    client,
                    scale=self.settings.xjp60d_scale,
                    unit="degC",
                )
            if commissioned_bus or mode_uses_le01mp(self.settings.device_mode):
                self._bus_le01mp_readers[binding.bus_id] = LE01MPReader(client)
            if commissioned_bus or mode_uses_sdm120(self.settings.device_mode):
                self._bus_sdm120_readers[binding.bus_id] = SDM120Reader(client)
            if commissioned_bus or mode_uses_waveshare_8ai(self.settings.device_mode):
                self._bus_waveshare_8ai_readers[binding.bus_id] = Waveshare8AIReader(client)
            if commissioned_bus or mode_uses_embraco(self.settings.device_mode):
                self._bus_embraco_readers[binding.bus_id] = EmbracoSyncReader(
                    client,
                    temperature_scale=self.settings.embraco_temperature_scale,
                    control_scale=self.settings.embraco_control_scale,
                )

        if self.modbus_client is not None:
            self.modbus_client.close()
        self.modbus_client = None
        self.xjp60d_reader = None
        self.le01mp_reader = None
        self.sdm120_reader = None
        self.waveshare_8ai_reader = None
        self.embraco_reader = None

        self.scheduler = AdaptiveAcquisitionScheduler(
            self._registry_snapshot(),
            policy=self.scheduler_policy,
            latest_store=self.latest_values,
            read_target=self._read_scheduled_target,
            record_result=self._record_scheduled_result,
            stop_event=self.stop_event,
            persistence_error_handler=self._handle_latest_persistence_error,
            latest_persistence_retry_attempts=self._sqlite_busy_supervisor_limit,
            latest_persistence_retry_delay_seconds=self._sqlite_busy_supervisor_delay_seconds,
            bus_locks=self._bus_operation_locks,
        )

    def capacity_profiles(
        self,
        registry: Any = None,
    ) -> dict[str, BusCapacityProfile]:
        topology = getattr(self, "rs485_topology", None)
        metrics = getattr(self, "rs485_bus_metrics", None)
        if topology is None or metrics is None or not topology.explicit:
            return super().capacity_profiles(registry)

        profiles: dict[str, BusCapacityProfile] = {}
        for binding in topology.bindings:
            snapshot = metrics.snapshot(binding.bus_id)
            latency = snapshot["latency_ms"]
            sample_count = int(latency["sample_count"])
            physical_requests = int(snapshot["physical_requests_total"])
            retry_attempts = int(snapshot["retry_attempts_total"])
            profiles[binding.bus_id] = BusCapacityProfile(
                bus_id=binding.bus_id,
                baudrate=binding.baudrate,
                parity=binding.parity,
                stopbits=binding.stopbits,
                timeout_seconds=binding.timeout_seconds,
                retries=binding.retries,
                observed_p95_seconds=(
                    float(latency["p95"]) / 1000.0
                    if sample_count > 0
                    else None
                ),
                observed_retry_rate=(
                    retry_attempts / physical_requests
                    if physical_requests > 0
                    else None
                ),
                observed_sample_count=sample_count,
            )
        return profiles

    def _logical_bus_observer(self, bus_id: str):  # type: ignore[no-untyped-def]
        def observe(measurement: ModbusRequestMeasurement) -> None:
            logical = replace(measurement, bus=bus_id)
            self.acquisition_metrics.observe(logical)
            self.rs485_bus_metrics.observe(logical)

        return observe

    @property
    def node_id(self) -> str:
        return self.settings.node_id

    def commissioning_connections(self) -> dict[str, Any]:
        return connection_inventory(node_id=self.node_id, topology=self.rs485_topology)

    def preflight_bus(self, bus_id: str) -> PreflightBus:
        topology = self.rs485_topology
        try:
            binding = topology.binding(bus_id)
        except ValueError:
            adapter = resolve_commissioning_adapter(bus_id, topology=topology)
            return PreflightBus(
                bus_id=bus_id,
                serial_device=adapter.runtime_path,
                path_present=True,
            )
        return PreflightBus(
            bus_id=binding.bus_id,
            serial_device=binding.serial_device,
            path_present=Path(binding.serial_device).exists(),
        )

    def search_bus(self, bus_id: str) -> PreflightBus:
        if any(binding.bus_id == bus_id for binding in self.rs485_topology.bindings):
            return self.preflight_bus(bus_id)
        adapter = resolve_commissioning_adapter(bus_id, topology=self.rs485_topology, isolated_search=True)
        return PreflightBus(bus_id=bus_id, serial_device=adapter.runtime_path, path_present=True)

    def _commissioning_adapter_lock(self, bus_id: str) -> threading.Lock:
        with self._commissioning_adapter_locks_guard:
            return self._commissioning_adapter_locks.setdefault(bus_id, threading.Lock())

    def _assert_unique_physical_bus(self, bus_id: str) -> None:
        """Never poll two identities that resolve to the same present device."""
        topology = self.rs485_topology
        if not topology.commissioned_bus_ids:
            return
        binding = topology.binding(bus_id)
        actual = Path(binding.serial_device).resolve(strict=True)
        for other in topology.bindings:
            if other.bus_id == bus_id:
                continue
            try:
                other_actual = Path(other.serial_device).resolve(strict=True)
            except OSError:
                continue
            if actual == other_actual:
                raise OSError("RS-485 stable identities resolve to the same physical device")

    def _enroll_commissioning_bus(self, request: CommissioningActivationRequest, profile: PreflightProfile) -> None:
        """Turn a verified, unowned adapter into a durable empty polling bus.

        Registry targets remain inactive until the existing activation journal
        completes. Prepared bus records are ignored at startup. A committed bus
        without an active device is harmless and can be retried after a crash.
        """
        if not self.rs485_topology.explicit:
            raise ValueError("Persistent adapter enrollment requires explicit topology")
        with self._topology_change_lock:
            try:
                self.rs485_topology.binding(request.bus_id)
                return
            except ValueError:
                pass
            proof = execute_preflight(CommissioningPreflightRequest(
                request.node_id, request.bus_id, request.stable_transport_identifier,
                request.unit_id, request.profile_id, request.profile_version, 5.0,
            ), self)
            if proof["result"] != "passed":
                raise ValueError("A fresh read-only preflight is required before adapter activation")
            adapter_lock = self._commissioning_adapter_lock(request.bus_id)
            with adapter_lock, self._bus_operation_lock, self._registry_lock:
                adapter = resolve_commissioning_adapter(request.bus_id, topology=self.rs485_topology)
                if canonical_serial_identifier(adapter.stable_path) != canonical_serial_identifier(request.stable_transport_identifier):
                    raise ValueError("Commissioning adapter identity changed")
                bus = CommissionedBus(
                    request.bus_id, canonical_serial_identifier(adapter.stable_path),
                    profile.baudrate, profile.parity, profile.stopbits,
                    profile.timeout_seconds, profile.retries,
                )
                protected = {binding.serial_device for binding in self.rs485_topology.bindings}
                state = self._commissioned_bus_store.prepare(bus, activation_id=request.activation_id, protected_paths=protected)
                extended = self.rs485_topology.with_commissioned_buses((bus,))
                binding = extended.binding(bus.bus_id)
                client = ModbusRTUClient(
                    binding.serial_device, baudrate=binding.baudrate, parity=binding.parity,
                    stopbits=binding.stopbits, timeout=binding.timeout_seconds, retries=binding.retries,
                    request_observer=self._logical_bus_observer(bus.bus_id), exclusive=True,
                )
                current = self._registry
                current = self._registry_store.enroll_commissioned_bus(
                    current, bus_id=bus.bus_id, expected_revision=current.revision,
                    actor=f"commissioning:{request.activation_id}",
                )
                self._registry = current
                if state == "prepared":
                    self._commissioned_bus_store.activate(bus, activation_id=request.activation_id)
                self._bus_clients[bus.bus_id] = client
                self._bus_xjp60d_readers[bus.bus_id] = XJP60DReader(client, scale=self.settings.xjp60d_scale, unit="degC")
                self._bus_le01mp_readers[bus.bus_id] = LE01MPReader(client)
                self._bus_sdm120_readers[bus.bus_id] = SDM120Reader(client)
                self._bus_waveshare_8ai_readers[bus.bus_id] = Waveshare8AIReader(client)
                self._bus_embraco_readers[bus.bus_id] = EmbracoSyncReader(
                    client, temperature_scale=self.settings.embraco_temperature_scale,
                    control_scale=self.settings.embraco_control_scale,
                )
                self.scheduler.register_bus_lock(bus.bus_id, adapter_lock)
                self._bus_operation_lock.register(bus.bus_id, adapter_lock)
                self.rs485_topology = extended

    def preflight_unit_owner(
        self,
        unit_id: int,
        bus_id: str | None = None,
    ) -> str | None:
        configured_owners = set(self.rs485_topology.buses_for_unit(unit_id))
        persisted_owners = {
            device.bus_id
            for device in self._registry_snapshot().document.devices
            if device.unit_id == unit_id
        }
        owners = configured_owners | persisted_owners
        if bus_id is not None:
            if bus_id in owners:
                return bus_id
            # Unit addresses are local to the requested physical bus. The bus
            # and stable adapter are validated separately before this lookup.
            return None
        if len(owners) > 1:
            rendered = ", ".join(sorted(owners))
            raise PreflightExecutionError(
                "unit_id_conflict",
                f"Unit ID {unit_id} has multiple physical bus owners ({rendered}); "
                "bus-scoped identity is required",
            )
        return next(iter(owners)) if owners else None

    def validate_section_claim(self, bus_id: str, base: int, version: str) -> None:
        requested = set(section_units(base))
        for device in self._registry_snapshot().document.devices:
            if device.bus_id != bus_id:
                continue
            occupied = set(section_units(device.unit_id)) if connected_count(device.profile_version) is not None else {device.unit_id}
            if not requested & occupied:
                continue
            same_instrument = device.unit_id == base and (
                device.profile_version == version
                # #2236: more probes were attached to the same instrument; its range and identity stay.
                # A paused instrument is not taken for the controller that answers at its address now.
                or (device.lifecycle != "disabled" and is_attached_count_increase(device.profile_version, version))
            )
            if not same_instrument:
                raise ValueError("Overlapping Modbus section ownership")

    def preflight_registry_identity(
        self,
        bus_id: str,
        unit_id: int,
    ) -> tuple[str, str] | None:
        matches = [
            device
            for device in self._registry_snapshot().document.devices
            if device.bus_id == bus_id and device.unit_id == unit_id
        ]
        if len(matches) > 1:
            raise PreflightExecutionError(
                "unit_id_conflict",
                f"Unit ID {unit_id} has multiple acquisition registry identities",
            )
        if not matches:
            return None
        device = matches[0]
        return device.device_family, device.profile_version

    def preflight_read_profile(
        self,
        profile: PreflightProfile,
        *,
        bus_id: str,
        unit_id: int,
        deadline_monotonic: float,
        commissioning_only: bool = False,
    ) -> tuple[PreflightObservation, ...]:
        topology = self.rs485_topology
        temporary_client: ModbusRTUClient | None = None
        if topology.explicit:
            try:
                binding = topology.binding(bus_id)
            except ValueError:
                try:
                    adapter = resolve_commissioning_adapter(bus_id, topology=topology, isolated_search=commissioning_only)
                except ValueError as error:
                    raise PreflightExecutionError("bus_unavailable", str(error)) from error
                temporary_client = ModbusRTUClient(
                    adapter.runtime_path,
                    baudrate=profile.baudrate,
                    parity=profile.parity,
                    stopbits=profile.stopbits,
                    timeout=profile.timeout_seconds,
                    retries=profile.retries,
                    request_observer=self._logical_bus_observer(bus_id),
                    exclusive=True,
                )
                client = temporary_client
                lock = self._commissioning_adapter_lock(bus_id)
                xjp60d = XJP60DReader(client, scale=self.settings.xjp60d_scale, unit="degC")
                le01mp = LE01MPReader(client)
                embraco = EmbracoSyncReader(
                    client,
                    temperature_scale=self.settings.embraco_temperature_scale,
                    control_scale=self.settings.embraco_control_scale,
                )
            else:
                if commissioning_only:
                    raise PreflightExecutionError("bus_unavailable", "Search cannot use a production-owned bus")
                if bus_id in topology.commissioned_bus_ids and (
                    binding.baudrate, binding.parity, binding.stopbits
                ) != (profile.baudrate, profile.parity, profile.stopbits):
                    raise PreflightExecutionError("serial_profile_mismatch", "Serial settings differ from the commissioned bus profile")
                if profile.profile_id == "eastron-sdm120m" and (
                    binding.baudrate, binding.parity, binding.stopbits
                ) != (profile.baudrate, profile.parity, profile.stopbits):
                    raise PreflightExecutionError("serial_profile_mismatch", "Configured serial settings do not match the meter profile")
                client = self._bus_clients.get(bus_id)
                lock = self._bus_operation_locks.get(bus_id)
                xjp60d = self._bus_xjp60d_readers.get(bus_id)
                le01mp = self._bus_le01mp_readers.get(bus_id)
                embraco = self._bus_embraco_readers.get(bus_id)
        else:
            if commissioning_only:
                raise PreflightExecutionError("bus_unavailable", "Search requires an unowned commissioning adapter")
            if bus_id != topology.bindings[0].bus_id:
                raise PreflightExecutionError("bus_unavailable", f"Unknown RS-485 bus {bus_id}")
            client = self.modbus_client
            lock = self._bus_operation_lock
            xjp60d = self.xjp60d_reader
            le01mp = self.le01mp_reader
            embraco = self.embraco_reader
        if client is None or lock is None:
            raise PreflightExecutionError("bus_unavailable", f"RS-485 bus {bus_id} has no active transport")

        observations: list[PreflightObservation] = []
        remaining = deadline_monotonic - time.monotonic()
        if remaining <= 0 or not lock.acquire(timeout=remaining):
            raise PreflightExecutionError(
                "bus_busy",
                f"RS-485 bus {bus_id} did not become available before the preflight deadline",
            )
        try:
            if temporary_client is None:
                try:
                    self._assert_unique_physical_bus(bus_id)
                except OSError as error:
                    raise PreflightExecutionError("adapter_unavailable", "Adapter is unavailable or aliases another bus") from error
            with client.instrumentation_scope(
                device_family=profile.device_family,
                target_id=f"commissioning-preflight:{unit_id}",
                operation="commissioning_preflight",
                deadline_monotonic=deadline_monotonic,
            ):
                if connected_count(profile.profile_version) is not None:
                    count = connected_count(profile.profile_version)
                    if xjp60d is None:
                        xjp60d = XJP60DReader(client, scale=self.settings.xjp60d_scale, unit="degC")
                    for channel, section_unit in enumerate(section_units(unit_id), 1):
                        reading = xjp60d.read_channel(section_unit, 1)
                        if channel <= count and reading.quality != "valid":
                            raise PreflightExecutionError("section_sensor_unavailable", f"Attached probe {channel} is not valid")
                        observations.append(PreflightObservation(key=f"section-{channel:02d}", quality=reading.quality, semantic=reading.alarm))
                elif profile.profile_id == "dixell-xjp60d":
                    if xjp60d is None:
                        xjp60d = XJP60DReader(client, scale=self.settings.xjp60d_scale, unit="degC")
                    reading = xjp60d.read_channel(unit_id, 1)
                    observations.append(
                        PreflightObservation(
                            key="channel-01",
                            quality=reading.quality,
                            semantic=reading.alarm,
                        )
                    )
                elif profile.profile_id == "f-and-f-le01mp":
                    if le01mp is None:
                        le01mp = LE01MPReader(client)
                    reading = le01mp.read_metric(unit_id, "voltage")
                    observations.append(PreflightObservation(key="voltage", quality=reading.quality))
                elif profile.profile_id == "eastron-sdm120m":
                    reader = SDM120Reader(client)
                    for key in ("voltage", "frequency"):
                        try:
                            reading = reader.read_metric(unit_id, key)
                        except ModbusError:
                            raise
                        except RuntimeError as error:
                            raise PreflightExecutionError("malformed_response", "Meter returned an invalid value") from error
                        observations.append(PreflightObservation(key=key, quality=reading.quality))
                elif profile.profile_id == "waveshare-8ai-b-v3":
                    reader = Waveshare8AIReader(client)
                    try:
                        reading = reader.read_channel(unit_id, 1)
                    except ModbusError:
                        raise
                    except RuntimeError as error:
                        raise PreflightExecutionError("malformed_response", "Analog module returned an invalid mode or value") from error
                    if (reading.mode in {0, 1} and reading.raw_value > 10000) or (reading.mode in {2, 3} and reading.raw_value > 20000):
                        raise PreflightExecutionError("profile_mismatch", "Analog value exceeds the selected electrical input range")
                    observations.append(PreflightObservation(key="channel-01", quality=reading.quality, semantic=reading.mode_label))
                elif profile.profile_id == "embraco-sync":
                    if embraco is None:
                        embraco = EmbracoSyncReader(client, temperature_scale=self.settings.embraco_temperature_scale, control_scale=self.settings.embraco_control_scale)
                    for key in ("control_state", "relay_state_bits", "compressor_speed", "alarm_state_bits"):
                        reading = embraco.read_metric(unit_id, key)
                        observations.append(
                            PreflightObservation(
                                key=key,
                                quality=reading.quality,
                                semantic=reading.semantic,
                            )
                        )
                elif profile.profile_id == "danfoss-ak-cc25-pro":
                    reader = AKCC25ProReader(client)
                    for key in (
                        "control_state",
                        "compressor_state",
                        "compressor_speed",
                        "fan_state",
                        "defrost_state",
                        "network_status",
                        "alarm_status",
                        "network_address",
                        "baudrate_setting",
                        "parity_setting",
                    ):
                        reading = reader.read_metric(unit_id, key)
                        observations.append(
                            PreflightObservation(
                                key=key,
                                quality=reading.quality,
                                semantic=reading.semantic,
                            )
                        )
                else:
                    raise PreflightExecutionError("unsupported_profile", "Preflight profile is unsupported")
        except ModbusTimeoutError as error:
            raise PreflightExecutionError("timeout", "Bounded profile preflight timed out") from error
        except ModbusExceptionResponse as error:
            raise PreflightExecutionError(
                "profile_mismatch",
                "Target rejected the fixed profile-approved verification read",
            ) from error
        except ModbusProtocolError as error:
            raise PreflightExecutionError("malformed_response", "Target returned a malformed read response") from error
        except OSError as error:
            raise PreflightExecutionError("adapter_unavailable", "RS-485 adapter became unavailable") from error
        except ModbusError as error:
            raise PreflightExecutionError("read_failed", "Profile-approved verification read failed") from error
        finally:
            lock.release()
            if temporary_client is not None:
                temporary_client.close()
        return tuple(observations)

    def commissioning_activation(self, request: CommissioningActivationRequest) -> dict[str, Any]:
        fingerprint = activation_fingerprint(request)
        journal = self._commissioning_activation_journal.load(request.activation_id)
        if journal is not None and journal["fingerprint_sha256"] != fingerprint:
            raise ValueError("activation_id was already used for a different commissioning identity")
        if request.action == "rollback":
            return self._rollback_commissioning_activation(request, journal, fingerprint)
        if journal is not None and journal["state"] in {"active", "rolled_back", "recovery_required"}:
            return self._activation_response(request, journal)

        if request.node_id != self.settings.node_id:
            raise ValueError("activation node does not match this Device Agent")
        profile = PROFILES.get(request.profile_id)
        if profile is None or profile.profile_version != request.profile_version:
            raise ValueError("activation profile/version is unsupported")
        if not profile.activation_supported:
            raise ValueError("activation profile is discovery-only")
        bus = self.preflight_bus(request.bus_id)
        if canonical_serial_identifier(bus.serial_device) != canonical_serial_identifier(request.stable_transport_identifier):
            raise ValueError("activation stable adapter identity does not match configured bus")
        if not bus.path_present:
            raise ValueError("activation stable serial adapter is unavailable")
        owner = self.preflight_unit_owner(request.unit_id, request.bus_id)
        if owner is not None and owner != request.bus_id:
            raise ValueError("activation Unit ID belongs to another physical bus")

        self._enroll_commissioning_bus(request, profile)

        actor = f"commissioning:{request.activation_id}"
        reason = "Activate repository-owned read-only commissioning target"
        enrolled_profile: str | None = None
        with self._bus_operation_lock, self._registry_lock:
            current = self._registry
            # #2236: read again under the locks. A concurrent request with the same identifier may have
            # journaled this activation meanwhile; deciding on the earlier read would overwrite its record,
            # the count to return to included.
            journal = self._commissioning_activation_journal.load(request.activation_id)
            if journal is not None:
                if journal["fingerprint_sha256"] != fingerprint:
                    raise ValueError("activation_id was already used for a different commissioning identity")
                if journal["state"] in {"active", "rolled_back", "recovery_required"}:
                    return self._activation_response(request, journal)
                self._require_activation_not_superseded(request)
            if journal is not None and journal["state"] == "prepared":
                state = self._prepared_activation_state(current, journal)
                if state == "active":
                    completed = {**journal, "registry_revision_after": current.revision}
                    self._commissioning_activation_journal.save(request.activation_id, fingerprint, "active", completed)
                    return self._activation_response(request, {**completed, "state": "active"})
                if state != "rollback":
                    recovery = {**journal, "reason": "affected registry lifecycle changed after prepared activation"}
                    self._commissioning_activation_journal.save(request.activation_id, fingerprint, "recovery_required", recovery)
                    return self._activation_response(request, {**recovery, "state": "recovery_required"})
            else:
                recorded = journal.get("reprofile") if journal is not None else None
                enrolled_profile = (
                    str(recorded.get("from"))
                    if isinstance(recorded, dict)
                    else self._enrolled_profile_version(current, request)
                )
                if journal is None and enrolled_profile is not None and is_attached_count_increase(
                    enrolled_profile, request.profile_version
                ):
                    # #2236: the earlier count is recorded before the registry changes, so a stop between the
                    # two writes still leaves a journal that a rollback can restore from
                    journal = {
                        "reprofile": {"from": enrolled_profile, "to": request.profile_version},
                        "profile_id": request.profile_id,
                        "profile_version": request.profile_version,
                        "bus_id": request.bus_id,
                        "unit_id": request.unit_id,
                    }
                    self._commissioning_activation_journal.save(
                        request.activation_id, fingerprint, "reprofiling", journal
                    )
                current = self._ensure_commissioning_inventory(current, request, profile.device_family, actor)
                self._registry = current

            device = self._commissioning_device(current, request, profile.device_family)
            count = connected_count(request.profile_version)
            targets = tuple(target for target in current.document.targets if target.device_id == device.device_id
                            and (count is None or int(target.key.split("-")[-1]) <= count))
            # A section controller without probes is registered with no polling target at all.
            if not targets and count != 0:
                raise ValueError("activation profile has no repository-owned acquisition targets")
            rollback = {
                "device_lifecycle": device.lifecycle,
                "target_lifecycles": {target.target_id: target.lifecycle for target in targets},
            }
            prepared = {
                "device_id": device.device_id,
                "target_ids": [target.target_id for target in targets],
                "rollback": rollback,
                "registry_revision_before": current.revision,
                "profile_id": request.profile_id,
                "profile_version": request.profile_version,
                "bus_id": request.bus_id,
                "unit_id": request.unit_id,
            }
            if journal is not None and isinstance(journal.get("reprofile"), dict):
                # #2236: the instrument was enrolled with fewer attached probes; a rollback restores that count
                prepared["reprofile"] = journal["reprofile"]
            self._commissioning_activation_journal.save(request.activation_id, fingerprint, "prepared", prepared)
            device_mutations = () if device.lifecycle == "active" else (DeviceLifecycleMutation(device.device_id, "active"),)
            target_mutations = tuple(
                LifecycleMutation(target.target_id, "active") for target in targets if target.lifecycle != "active"
            )
            if device_mutations or target_mutations:
                candidate_document, _ = current.with_mutations(
                    device_mutations=device_mutations, target_mutations=target_mutations
                )
                candidate = AcquisitionRegistry(candidate_document)
                self._validate_new_eligibility(current, candidate)
                current = self._registry_store.update(
                    current,
                    expected_revision=current.revision,
                    actor=actor,
                    reason=reason,
                    device_mutations=device_mutations,
                    target_mutations=target_mutations,
                )
                self._registry = current
                self._sync_legacy_xjp60d_state(current)

        self.scheduler.reconcile(self._registry_snapshot())
        completed = {**prepared, "registry_revision_after": current.revision}
        self._commissioning_activation_journal.save(request.activation_id, fingerprint, "active", completed)
        return self._activation_response(request, {**completed, "state": "active"})

    def _ensure_commissioning_inventory(self, current: AcquisitionRegistry, request: CommissioningActivationRequest, family: str, actor: str) -> AcquisitionRegistry:
        matches = [
            device
            for device in current.document.devices
            if device.unit_id == request.unit_id and device.bus_id == request.bus_id
        ]
        if matches:
            if len(matches) != 1:
                raise ValueError("activation bus/Unit identity has ambiguous acquisition inventory")
            device = matches[0]
            if connected_count(device.profile_version) is not None and device.lifecycle == "disabled":
                # A paused section instrument still owns this address and its channels. A new activation here
                # may be another controller (К.116 at the former address of К.120): neither a new enrolment nor
                # «more probes» may read it into the paused instrument's channels.
                raise ValueError(
                    "activation address is held by a paused section instrument; move it or resume it in the registry"
                )
            if device.device_family == family and is_attached_count_increase(
                device.profile_version, request.profile_version
            ):
                # #2236: the same instrument with more attached probes. Its identifiers stay; the newly declared
                # inputs become non-polling candidates and are activated like those of a new instrument.
                return self._registry_store.reprofile_xjp60d_sections(
                    current,
                    expected_revision=current.revision,
                    bus_id=request.bus_id,
                    unit_id=request.unit_id,
                    profile_version=request.profile_version,
                    actor=actor,
                    reason="Raise the attached-probe count of an enrolled section instrument",
                )
            if device.device_family != family or device.profile_version != request.profile_version:
                raise ValueError("activation identity conflicts with acquisition registry")
            return current
        kwargs = dict(
            expected_revision=current.revision,
            unit_ids=(request.unit_id,),
            actor=actor,
            reason="Enroll verified commissioning target in safe non-polling state",
            bus_for_unit=lambda _unit_id: request.bus_id,
        )
        if family == "xjp60d":
            return self._registry_store.enroll_xjp60d(current, profile_version=request.profile_version, **kwargs)
        if family == "le01mp":
            return self._registry_store.enroll_le01mp(current, **kwargs)
        if family == "sdm120":
            return self._registry_store.enroll_sdm120(current, scoped=request.bus_id.startswith("commissioning-"), **kwargs)
        if family == "waveshare_8ai":
            return self._registry_store.enroll_waveshare_8ai(current, scoped=request.bus_id.startswith("commissioning-"), **kwargs)
        if family == "embraco":
            return self._registry_store.enroll_embraco(current, **kwargs)
        raise ValueError("unsupported commissioning activation family")

    @staticmethod
    def _commissioning_device(current: AcquisitionRegistry, request: CommissioningActivationRequest, family: str):
        matches = [
            device for device in current.document.devices
            if device.unit_id == request.unit_id and device.bus_id == request.bus_id
            and device.device_family == family and device.profile_version == request.profile_version
        ]
        if len(matches) != 1:
            raise ValueError("activation registry device identity is unavailable or ambiguous")
        return matches[0]

    @staticmethod
    def _enrolled_profile_version(
        current: AcquisitionRegistry, request: CommissioningActivationRequest
    ) -> str | None:
        """The profile the registry holds for this bus and first address before the activation touches it."""
        for device in current.document.devices:
            if device.bus_id == request.bus_id and device.unit_id == request.unit_id:
                return device.profile_version
        return None

    @staticmethod
    def _require_rollback_profile(
        current: AcquisitionRegistry, request: CommissioningActivationRequest, journal: dict[str, Any]
    ) -> None:
        """#2236: refuse the rollback of an activation whose count a later activation has raised again.

        Checked before anything is changed: undoing the older step would stop inputs that the newer
        activation polls. The newer activation is rolled back first.
        """
        reprofile = journal.get("reprofile")
        recorded = str(journal.get("profile_version") or "")
        for device in current.document.devices:
            if device.bus_id != request.bus_id or device.unit_id != request.unit_id:
                continue
            if isinstance(reprofile, dict):
                superseded = device.profile_version not in {
                    str(reprofile.get("from", "")),
                    str(reprofile.get("to", "")),
                }
            else:
                # the activation that enrolled the instrument: it is superseded as soon as the count was raised
                superseded = is_attached_count_increase(recorded, device.profile_version)
            if superseded:
                raise ValueError(
                    "a later activation changed the attached-probe count; roll that activation back first"
                )

    def _require_activation_not_superseded(self, request: CommissioningActivationRequest) -> None:
        """#2236: an interrupted activation of a section instrument is not resumed after a later one completed.

        It would become active with its old place in the journal, behind the activation that owns the
        instrument now, and that one's rollback would then stop inputs the resumed one reports active. The
        operator starts a new activation instead; the interrupted one can be rolled back in its turn.
        """
        if connected_count(request.profile_version) is None:
            return
        mine = self._commissioning_activation_journal.sequence(request.activation_id)
        if mine is None:
            return
        for other in self._commissioning_activation_journal.holding():
            if (
                other["sequence"] > mine
                and other.get("bus_id") == request.bus_id
                and other.get("unit_id") == request.unit_id
            ):
                raise ValueError(
                    "a later activation of this instrument completed since this one was started; "
                    "start a new activation"
                )

    def _require_rollback_owner(self, request: CommissioningActivationRequest, journal: dict[str, Any]) -> None:
        """#2236: refuse the rollback of a section instrument's activation while a later one of it is active.

        Neither the profile nor the registry revision tells them apart: two activations can declare the same
        count and change nothing in the registry. The journal's own order does — activations are journaled
        one at a time under the bus lock. Undoing an earlier one would stop inputs that a later one reports
        active; the newest one can always be rolled back.
        """
        if connected_count(str(journal.get("profile_version") or "")) is None:
            return
        mine = self._commissioning_activation_journal.sequence(request.activation_id)
        if mine is None:
            return
        # a later one that is journaled but not finished holds the instrument too: between its registry work and
        # its «active» record an earlier rollback would undo what it is about to report
        for other in self._commissioning_activation_journal.holding():
            if (
                other["sequence"] > mine
                and other.get("bus_id") == request.bus_id
                and other.get("unit_id") == request.unit_id
            ):
                raise ValueError(
                    "a later activation of this instrument is active or not finished; "
                    "roll that activation back first"
                )

    @staticmethod
    def _section_reprofile_reverted(
        current: AcquisitionRegistry, request: CommissioningActivationRequest, journal: dict[str, Any]
    ) -> bool:
        """True when this activation raised a section instrument's count and that count is already restored."""
        reprofile = journal.get("reprofile")
        if not isinstance(reprofile, dict):
            return False
        return any(
            device.bus_id == request.bus_id
            and device.unit_id == request.unit_id
            and device.profile_version == str(reprofile.get("from", ""))
            for device in current.document.devices
        )

    def _revert_section_reprofile(
        self, current: AcquisitionRegistry, request: CommissioningActivationRequest, journal: dict[str, Any]
    ) -> AcquisitionRegistry:
        """#2236: put the previous attached-probe count back after the lifecycles were rolled back.

        The inputs that the activation added are no longer polled at this point, so they return to `reserve`;
        the inputs that were polled before stay polled under the same identifiers.
        """
        reprofile = journal.get("reprofile")
        if not isinstance(reprofile, dict):
            return current
        previous = str(reprofile.get("from", ""))
        device = next(
            (
                item
                for item in current.document.devices
                if item.bus_id == request.bus_id and item.unit_id == request.unit_id
            ),
            None,
        )
        if device is None or device.profile_version == previous:
            return current
        if device.profile_version != str(reprofile.get("to", "")):
            raise ValueError("section profile changed after the activation; rollback needs a manual review")
        current = self._registry_store.reprofile_xjp60d_sections(
            current,
            expected_revision=current.revision,
            bus_id=request.bus_id,
            unit_id=request.unit_id,
            profile_version=previous,
            actor=f"commissioning:{request.activation_id}",
            reason="Rollback the attached-probe count of a section instrument to its prior value",
        )
        self._registry = current
        return current

    @staticmethod
    def _prepared_activation_state(current: AcquisitionRegistry, journal: dict[str, Any]) -> str:
        device_id = str(journal.get("device_id", ""))
        if device_id.startswith("xjp60d-sections:"):
            device = next((row for row in current.document.devices if row.device_id == device_id), None)
            if device is None or (device.bus_id, device.unit_id) != (journal.get("bus_id"), journal.get("unit_id")):
                return "conflict"
        target_ids = tuple(str(value) for value in journal.get("target_ids", []))
        rollback = journal.get("rollback", {})
        devices = {item.device_id: item.lifecycle for item in current.document.devices}
        targets = {item.target_id: item.lifecycle for item in current.document.targets}
        if devices.get(device_id) == "active" and all(targets.get(item) == "active" for item in target_ids):
            return "active"
        expected_device = rollback.get("device_lifecycle") if isinstance(rollback, dict) else None
        expected_targets = rollback.get("target_lifecycles", {}) if isinstance(rollback, dict) else {}
        if devices.get(device_id) == expected_device and all(targets.get(item) == expected_targets.get(item) for item in target_ids):
            return "rollback"
        return "conflict"

    def _rollback_commissioning_activation(
        self, request: CommissioningActivationRequest, journal: dict[str, Any] | None, fingerprint: str
    ) -> dict[str, Any]:
        if journal is None:
            raise ValueError("activation rollback journal was not found")
        if journal["state"] == "rolled_back":
            return self._activation_response(request, journal)
        if journal["state"] == "recovery_required":
            return self._activation_response(request, journal)
        with self._bus_operation_lock, self._registry_lock:
            # #2236: read again under the locks. A retry of this activation may have completed meanwhile; the
            # earlier read would then lack the lifecycles to return to.
            journal = self._commissioning_activation_journal.load(request.activation_id)
            if journal is None:
                raise ValueError("activation rollback journal was not found")
            if journal["fingerprint_sha256"] != fingerprint:
                raise ValueError("activation_id was already used for a different commissioning identity")
            if journal["state"] in {"rolled_back", "recovery_required"}:
                return self._activation_response(request, journal)
            state, document, registry_changed = self._rollback_under_locks(request, journal)
            # #2236: the outcome is recorded before the locks are released. A retry of this activation that
            # takes the locks next must find it rolled back, not resume it from «reprofiling» or «prepared».
            self._commissioning_activation_journal.save(request.activation_id, fingerprint, state, document)
        # the scheduler takes the registry lock itself, so it is reconciled only after the locks are released
        if registry_changed:
            self.scheduler.reconcile(self._registry_snapshot())
        return self._activation_response(request, {**document, "state": state})

    def _rollback_under_locks(
        self, request: CommissioningActivationRequest, journal: dict[str, Any]
    ) -> tuple[str, dict[str, Any], bool]:
        """The journal state to record, its document, and whether the registry changed."""
        current = self._registry
        # #2236: checked before anything is changed
        self._require_rollback_profile(current, request, journal)
        self._require_rollback_owner(request, journal)
        if self._section_reprofile_reverted(current, request, journal):
            # the earlier count is already back, so the added inputs are in reserve again and no longer match
            # the lifecycles recorded for them; the rollback is complete, not in conflict
            return "rolled_back", {**journal, "registry_revision_rollback": current.revision}, False
        state = self._prepared_activation_state(current, journal)
        if state == "rollback":
            reverted = self._revert_section_reprofile(current, request, journal)
            return (
                "rolled_back",
                {**journal, "registry_revision_rollback": reverted.revision},
                reverted is not current,
            )
        if state != "active":
            return (
                "recovery_required",
                {**journal, "reason": "affected registry lifecycle changed before rollback"},
                False,
            )
        rollback = journal.get("rollback", {})
        target_lifecycles = rollback.get("target_lifecycles", {}) if isinstance(rollback, dict) else {}
        device_id = str(journal["device_id"])
        device_lifecycle = str(rollback.get("device_lifecycle", "reserve"))
        device_mutations = () if device_lifecycle == "active" else (DeviceLifecycleMutation(device_id, device_lifecycle),)
        target_mutations = tuple(
            LifecycleMutation(str(target_id), str(lifecycle))
            for target_id, lifecycle in target_lifecycles.items()
            if lifecycle != "active"
        )
        if device_mutations or target_mutations:
            current = self._registry_store.update(
                current,
                expected_revision=current.revision,
                actor=f"commissioning:{request.activation_id}",
                reason="Rollback incomplete commissioning activation to prior non-polling lifecycle",
                device_mutations=device_mutations,
                target_mutations=target_mutations,
            )
            self._registry = current
            self._sync_legacy_xjp60d_state(current)
        current = self._revert_section_reprofile(current, request, journal)
        return "rolled_back", {**journal, "registry_revision_rollback": current.revision}, True

    @staticmethod
    def _activation_response(request: CommissioningActivationRequest, journal: dict[str, Any]) -> dict[str, Any]:
        profile = PROFILES[request.profile_id]
        source = {"xjp60d": "dixell-xjp60d", "le01mp": "f-and-f-le-01mp", "embraco": "embraco-sync", "sdm120": "eastron-sdm120m", "waveshare_8ai": "waveshare-analog-input-8ch-b-v3"}[profile.device_family]
        equipment_id = {"xjp60d": f"K{request.unit_id}", "le01mp": f"LE01MP-{request.unit_id}", "embraco": f"EMBRACO-{request.unit_id}", "sdm120": f"SDM120M:{request.bus_id}:{request.unit_id}" if request.bus_id.startswith("commissioning-") else f"SDM120M-{request.unit_id}", "waveshare_8ai": f"WAVESHARE-8AI:{request.bus_id}:{request.unit_id}" if request.bus_id.startswith("commissioning-") else f"WAVESHARE-8AI-{request.unit_id}"}[profile.device_family]
        if connected_count(request.profile_version) is not None:
            source = SECTION_SOURCE
            device_id = str(journal.get("device_id", ""))
            identity = device_id.removeprefix(f"xjp60d-sections:{request.bus_id}:")
            equipment_id = section_equipment_id(
                request.bus_id, identity if identity and identity != device_id else request.unit_id,
            )
        return {
            "schema_version": 1,
            "activation_id": request.activation_id,
            "state": journal["state"],
            "node_id": request.node_id,
            "bus_id": request.bus_id,
            "stable_transport_identifier": request.stable_transport_identifier,
            "unit_id": request.unit_id,
            "profile_id": request.profile_id,
            "profile_version": request.profile_version,
            "device_id": journal.get("device_id"),
            "target_ids": list(journal.get("target_ids", [])),
            "registry_revision": journal.get("registry_revision_after") or journal.get("registry_revision_rollback") or journal.get("registry_revision_before"),
            "telemetry_source": source,
            "telemetry_equipment_id": equipment_id,
            "polling_mode": "read_only_fc03_fc04" if profile.device_family == "waveshare_8ai" else "read_only_fc04" if profile.device_family == "sdm120" else "read_only_fc03",
            "modbus_writes": "none",
            "hardware_writes": "none",
            "reason": journal.get("reason"),
        }

    def commissioning_preflight(self, request: CommissioningPreflightRequest) -> dict[str, Any]:
        return execute_preflight(request, self)

    def update_registry(self, payload: dict[str, Any], *, actor: str) -> dict[str, Any]:
        if "section_address_change" not in payload:
            return super().update_registry(payload, actor=actor)
        change = payload["section_address_change"]
        expected_revision = payload.get("expected_revision")
        reason = payload.get("reason")
        if (
            set(payload) != {"section_address_change", "expected_revision", "reason"}
            or not isinstance(change, dict)
            or not {"device_id", "previous_address", "new_address"} <= set(change) <= {"device_id", "previous_address", "new_address", "rollback"}
            or not isinstance(change["device_id"], str)
            or type(change["previous_address"]) is not int
            or type(change["new_address"]) is not int
            or type(change.get("rollback", False)) is not bool
            or type(expected_revision) is not int
            or not isinstance(reason, str)
            or not reason.strip()
        ):
            raise ValueError("A section address change requires one device, both addresses, a revision and a reason")
        device_id = change["device_id"]
        previous_address = change["previous_address"]
        new_address = change["new_address"]
        rollback = change.get("rollback", False)
        registry = self._registry_snapshot()
        device = next((item for item in registry.document.devices if item.device_id == device_id), None)
        last = self._registry_store.last_section_address_change(device_id)
        # A repeated request after an interruption: the move is already committed, nothing changes.
        if (
            device is not None
            and device.unit_id == new_address
            and last == {"from": str(previous_address), "to": str(new_address)}
        ):
            return self.registry_configuration()
        if registry.revision != expected_revision:
            raise RegistryRevisionConflict("Registry changed before XJP60D address verification")
        # Reject an active source and an occupied destination before making any wire requests.
        registry.with_section_address_change(device_id, previous_address=previous_address, new_address=new_address)
        topology = getattr(self, "rs485_topology", None)
        if topology is not None and topology.explicit and device.bus_id not in topology.commissioned_bus_ids:
            # Startup binds a statically configured address to its configured bus. A move onto an
            # address configured only for another bus would put the instrument on that bus after a
            # restart, under channels of this one.
            candidates = tuple(topology.buses_for_unit(new_address))
            if candidates and device.bus_id not in candidates:
                raise ValueError("The new XJP60D address is configured for another RS-485 bus")
        open_activations = self._commissioning_activation_journal.open_for_device(
            device_id, bus_id=device.bus_id, unit_id=device.unit_id
        )
        if open_activations:
            raise ValueError("Finish or roll back the open commissioning activation of this instrument first")
        if rollback:
            # Return to the address the instrument had before its last move, without reading it:
            # another controller may answer there. The instrument stays paused; polling resumes
            # only through a separate lifecycle change after the physical address is confirmed.
            if last != {"from": str(new_address), "to": str(previous_address)}:
                raise ValueError("A rollback can only return the instrument to the address of its last move")
        else:
            count = connected_count(device.profile_version)
            profile = PROFILES[f"dixell-xjp60d-sections-{count}"]
            try:
                self.preflight_read_profile(
                    profile, bus_id=device.bus_id, unit_id=new_address,
                    deadline_monotonic=time.monotonic() + 10.0,
                )
            except PreflightExecutionError as error:
                raise ValueError(f"XJP60D address verification failed: {error}") from error

        with self._bus_operation_lock, self._registry_lock:
            self._registry = self._registry_store.change_section_address(
                self._registry, device_id, expected_revision=expected_revision,
                previous_address=previous_address, new_address=new_address, actor=actor, reason=reason,
            )
            self._sync_legacy_xjp60d_state(self._registry)
        self.scheduler.reconcile(self._registry_snapshot())
        return self.registry_configuration()

    def acquisition_snapshot(self) -> dict[str, Any]:
        payload = super().acquisition_snapshot()
        topology = getattr(self, "rs485_topology", None)
        if topology is None:
            return payload
        scheduler = payload.get("scheduler")
        buses = topology.diagnostics(
            self._registry_snapshot(),
            scheduler_snapshot=(scheduler if isinstance(scheduler, dict) else None),
        )
        if topology.explicit:
            for bus in buses:
                bus["requests"] = self.rs485_bus_metrics.snapshot(bus["bus_id"])
        payload["rs485_buses"] = buses
        return payload

    def health_snapshot(self) -> dict[str, Any]:
        payload = super().health_snapshot()
        topology = getattr(self, "rs485_topology", None)
        if topology is None or not topology.explicit:
            return payload
        acquisition = payload.get("acquisition")
        buses = (
            acquisition.get("rs485_buses", [])
            if isinstance(acquisition, dict)
            else []
        )
        missing_active = [
            item["bus_id"]
            for item in buses
            if isinstance(item, dict)
            and item.get("active_target_count", 0) > 0
            and item.get("device_path_present") is False
        ]
        if missing_active:
            payload["status"] = "error"
            bus_error = (
                "active RS-485 bus device unavailable: "
                + ", ".join(sorted(missing_active))
            )
            current_error = payload.get("last_error")
            payload["last_error"] = "; ".join(
                dict.fromkeys(
                    value
                    for value in (bus_error, current_error)
                    if isinstance(value, str) and value
                )
            )
        return payload

    def _read_scheduled_target(
        self,
        target: SchedulerTarget,
    ) -> ScheduledResult:
        topology = getattr(self, "rs485_topology", None)
        if topology is None or not topology.explicit:
            return super()._read_scheduled_target(target)

        client = self._bus_clients.get(target.bus_id)
        if client is None:
            raise RuntimeError(
                f"RS-485 bus {target.bus_id} has no configured transport"
            )
        captured_at = datetime.now(timezone.utc).isoformat()
        source = self._source_for(target)
        equipment_id = self._equipment_for(target)

        try:
            self._assert_unique_physical_bus(target.bus_id)
            with client.instrumentation_scope(
                device_family=target.device_family,
                target_id=target.target_id,
                operation="normal",
            ):
                if target.device_family == "xjp60d":
                    reader = self._bus_xjp60d_readers.get(target.bus_id)
                    if reader is None:
                        raise RuntimeError(
                            f"XJP60D reader is unavailable for {target.bus_id}"
                        )
                    section = target.key.startswith("section-")
                    channel = int(target.key.split("-")[-1])
                    reading = read_section(reader, target.unit_id, channel) if section else reader.read_channel(target.unit_id, channel)
                    record = TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric="temperature.probe",
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source=source,
                        equipment_id=equipment_id,
                        channel_id=target.telemetry_channel_id,
                        alarm=reading.alarm,
                        raw_value=reading.raw_value,
                        raw_status=reading.raw_status,
                    )
                elif target.device_family == "le01mp":
                    reader = self._bus_le01mp_readers.get(target.bus_id)
                    if reader is None:
                        raise RuntimeError(
                            f"LE-01MP reader is unavailable for {target.bus_id}"
                        )
                    reading = reader.read_metric(target.unit_id, target.key)
                    record = TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric=reading.metric,
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source=source,
                        equipment_id=equipment_id,
                        channel_id=target.telemetry_channel_id,
                        raw_value=reading.raw_value,
                    )
                elif target.device_family == "sdm120":
                    reader = self._bus_sdm120_readers.get(target.bus_id)
                    if reader is None:
                        raise RuntimeError(
                            f"SDM120 reader is unavailable for {target.bus_id}"
                        )
                    reading = reader.read_metric(target.unit_id, target.key)
                    record = TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric=reading.metric,
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source=source,
                        equipment_id=equipment_id,
                        channel_id=target.telemetry_channel_id,
                        raw_value=reading.raw_value,
                    )
                elif target.device_family == "waveshare_8ai":
                    reader = self._bus_waveshare_8ai_readers.get(target.bus_id)
                    if reader is None:
                        raise RuntimeError(
                            f"Waveshare 8AI reader is unavailable for {target.bus_id}"
                        )
                    channel = int(target.key.removeprefix("ai-"))
                    reading = reader.read_channel(target.unit_id, channel)
                    record = TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric=target.metric,
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source=source,
                        equipment_id=equipment_id,
                        channel_id=target.telemetry_channel_id,
                        raw_value=reading.raw_value,
                        raw_status=reading.mode,
                    )
                elif target.device_family == "embraco":
                    reader = self._bus_embraco_readers.get(target.bus_id)
                    if reader is None:
                        raise RuntimeError(
                            f"Embraco Sync reader is unavailable for {target.bus_id}"
                        )
                    reading = reader.read_metric(target.unit_id, target.key)
                    record = TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric=reading.metric,
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source=source,
                        equipment_id=equipment_id,
                        channel_id=target.telemetry_channel_id,
                        raw_value=reading.raw_value,
                    )
                else:
                    raise RuntimeError(
                        "Unsupported scheduled device family: "
                        f"{target.device_family}"
                    )
        except (ModbusError, OSError, RuntimeError) as error:
            LOG.warning(
                "Scheduled read failed for %s on %s: %s",
                target.target_id,
                target.bus_id,
                error,
            )
            return ScheduledResult(
                record=TelemetryRecord(
                    event_id=str(uuid.uuid4()),
                    node_id=self.settings.node_id,
                    captured_at=captured_at,
                    metric=target.metric,
                    value=None,
                    unit=target.unit,
                    quality="communication_error",
                    source=source,
                    equipment_id=equipment_id,
                    channel_id=target.telemetry_channel_id,
                ),
                communication_failed=True,
                error=f"{target.telemetry_channel_id}: {error}"[:500],
            )

        return ScheduledResult(
            record=record,
            communication_failed=False,
        )

    @staticmethod
    def _responsive_bus_assignments(
        discovery: dict[str, Any],
    ) -> dict[int, str]:
        assignments: dict[int, str] = {}
        for key in ("available_points", "unavailable_points"):
            points = discovery.get(key, [])
            if not isinstance(points, list):
                continue
            for point in points:
                if not isinstance(point, dict):
                    continue
                unit_id = point.get("unit_id")
                bus_id = point.get("bus_id")
                raw_status = point.get("raw_status")
                if (
                    not isinstance(unit_id, int)
                    or isinstance(unit_id, bool)
                    or not isinstance(bus_id, str)
                    or not bus_id
                    or raw_status is None
                ):
                    continue
                previous = assignments.get(unit_id)
                if previous is not None and previous != bus_id:
                    raise ValueError(
                        f"Discovery returned Unit ID {unit_id} on multiple buses"
                    )
                assignments[unit_id] = bus_id
        return assignments

    def discover_xjp60d(self) -> dict[str, Any]:
        if not self.rs485_topology.explicit:
            return super().discover_xjp60d()
        if not mode_uses_xjp60d(self.settings.device_mode):
            raise RuntimeError("XJP60D discovery is unavailable in this device mode")
        if not self._discovery_lock.acquire(blocking=False):
            raise DiscoveryAlreadyRunningError

        started = time.monotonic()
        scanned_at = datetime.now(timezone.utc).isoformat()
        available_points: list[dict[str, Any]] = []
        unavailable_points: list[dict[str, Any]] = []
        controller_errors: list[dict[str, Any]] = []
        bus_results: list[dict[str, Any]] = []
        try:
            for binding in self.rs485_topology.bindings:
                units = tuple(
                    unit_id
                    for unit_id in self.discovery_units
                    if unit_id in binding.unit_ids
                )
                if not units:
                    continue
                client = self._bus_clients[binding.bus_id]
                reader = self._bus_xjp60d_readers[binding.bus_id]
                with self._bus_operation_locks[binding.bus_id]:
                    with client.instrumentation_scope(
                        device_family="xjp60d",
                        target_id=f"catalog-discovery:{binding.bus_id}",
                        operation="discovery",
                    ):
                        result = XJP60DDiscoveryScanner(reader, units).scan()

                bus_available = [
                    {**item, "bus_id": binding.bus_id}
                    for item in result["available_points"]
                ]
                bus_unavailable = [
                    {**item, "bus_id": binding.bus_id}
                    for item in result["unavailable_points"]
                ]
                bus_errors = [
                    {**item, "bus_id": binding.bus_id}
                    for item in result["controller_errors"]
                ]
                available_points.extend(bus_available)
                unavailable_points.extend(bus_unavailable)
                controller_errors.extend(bus_errors)
                bus_results.append(
                    {
                        "bus_id": binding.bus_id,
                        "controller_count": result["controller_count"],
                        "reachable_controller_count": result[
                            "reachable_controller_count"
                        ],
                        "duration_ms": result["duration_ms"],
                    }
                )

            result = {
                "scanned_at": scanned_at,
                "duration_ms": round((time.monotonic() - started) * 1000),
                "controller_count": sum(
                    item["controller_count"] for item in bus_results
                ),
                "reachable_controller_count": len(
                    {
                        (item["bus_id"], item["unit_id"])
                        for item in available_points + unavailable_points
                    }
                ),
                "available_points": available_points,
                "unavailable_points": unavailable_points,
                "controller_errors": controller_errors,
                "buses": bus_results,
            }
            self._point_store.save_last_discovery(result)

            assignments = self._responsive_bus_assignments(result)
            changed = False
            enrollment_store = self._topology_enrollment_store
            if assignments and enrollment_store is not None:
                with self._bus_operation_lock, self._registry_lock:
                    current = self._registry
                    enrolled = enrollment_store.enroll_xjp60d(
                        current,
                        expected_revision=current.revision,
                        unit_ids=tuple(sorted(assignments)),
                        actor="service:xjp60d-discovery",
                        reason=(
                            "Enroll responsive XJP60D units on explicit read-only RS-485 buses"
                        ),
                        bus_for_unit=lambda unit_id: assignments[unit_id],
                    )
                    changed = enrolled.revision != current.revision
                    if changed:
                        self._registry = enrolled
                        self._sync_legacy_xjp60d_state(enrolled)
            if changed:
                self.scheduler.reconcile(self._registry_snapshot())
            return {**self.configuration(), "last_discovery": result}
        finally:
            self._discovery_lock.release()

    def run(self) -> None:
        try:
            super().run()
        finally:
            for client in self._bus_clients.values():
                client.close()


class DualBusAdaptiveRegistryHealthHandler(AdaptiveRegistryHealthHandler):
    agent: DualBusAdaptiveRegistryDeviceAgent

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", maxsplit=1)[0]
        if path == "/api/v1/commissioning/connections":
            self._send_json(HTTPStatus.OK, self.agent.commissioning_connections())
            return
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", maxsplit=1)[0]
        if path == "/api/v1/commissioning/address-search":
            try:
                payload = self._read_json_body()
                request = parse_search_request(payload)
                if request.first_unit_id != request.last_unit_id or request.deadline_seconds != 2.0:
                    raise ValueError("Address search accepts one address with a two-second deadline")
                result = run_search(request, self.agent, cancelled=threading.Event())
                self._send_json(200, {
                    "schema_version": 1, "node_id": request.node_id, "bus_id": request.bus_id,
                    "stable_transport_identifier": request.stable_transport_identifier,
                    "unit_id": request.first_unit_id, "profile_id": request.profile_id,
                    "profile_version": request.profile_version, **asdict(result),
                    "modbus_writes": "none", "hardware_writes": "none",
                })
            except (ValueError, TypeError) as error:
                self._send_json(422, {"detail": {"code": "search_request_invalid", "message": str(error)}})
            return
        if path == "/api/v1/commissioning/preflight":
            try:
                request = parse_preflight_request(self._read_json_body())
                result = self.agent.commissioning_preflight(request)
            except (ValueError, TypeError) as error:
                self._send_json(422, {"detail": {"code": "preflight_request_invalid", "message": str(error)}})
                return
            self._send_json(200, result)
            return
        if path == "/api/v1/commissioning/activation":
            try:
                request = parse_activation_request(self._read_json_body())
                result = self.agent.commissioning_activation(request)
            except (ValueError, TypeError) as error:
                self._send_json(422, {"detail": {"code": "activation_request_invalid", "message": str(error)}})
                return
            self._send_json(200, result)
            return
        super().do_POST()


def main() -> None:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    settings = Settings.from_env()
    agent = DualBusAdaptiveRegistryDeviceAgent(settings)
    DualBusAdaptiveRegistryHealthHandler.agent = agent
    server = ThreadingHTTPServer(
        (settings.health_host, settings.health_port),
        DualBusAdaptiveRegistryHealthHandler,
    )

    def stop(signum: int, frame: Any) -> None:
        del frame
        LOG.info("Received signal %s", signum)
        agent.stop_event.set()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    run_agent_with_health_server(
        agent,
        server,
        endpoint_label="Dual-bus adaptive health endpoint",
    )


if __name__ == "__main__":
    main()
