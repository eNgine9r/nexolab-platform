from __future__ import annotations

import json
import tempfile
from dataclasses import replace
import unittest
from pathlib import Path

from acquisition_registry import (
    AcquisitionRegistry,
    AcquisitionRegistryStore,
    DeviceLifecycleMutation,
    LifecycleMutation,
    build_initial_document,
)
from main import Settings
from rs485_buses import BUS_CONFIG_ENV, LEGACY_BUS_ID, RS485BusTopology
from commissioning_buses import CommissionedBus
from commissioning_connections import commissioning_bus_id


def settings(database_path: Path) -> Settings:
    return Settings(
        node_id="edge-01",
        organization_id=None,
        mqtt_host="mqtt",
        mqtt_port=1883,
        mqtt_topic="nexolab/telemetry",
        health_interval_seconds=30,
        software_version="test",
        sample_interval_seconds=5,
        database_path=database_path,
        health_host="127.0.0.1",
        health_port=8081,
        device_mode="modbus",
        serial_device="/dev/serial/by-id/legacy-test",
        serial_baudrate=9600,
        serial_parity="N",
        serial_stopbits=1,
        serial_timeout_seconds=0.3,
        serial_retries=1,
        xjp60d_points=((106, 3), (126, 3)),
        xjp60d_scale=0.1,
        le01mp_unit_ids=(200,),
    )


def registry(database_path: Path) -> AcquisitionRegistry:
    value = settings(database_path)
    return AcquisitionRegistry(
        build_initial_document(
            value,
            discovery_units=(106, 126),
            legacy_active_points=value.xjp60d_points,
        )
    )


def explicit_payload() -> list[dict[str, object]]:
    return [
        {
            "bus_id": "rs485-kk1",
            "serial_device": "/host/dev/serial/by-id/usb-kk1",
            "unit_ids": [126, 200],
            "baudrate": 9600,
            "parity": "N",
            "stopbits": 1,
            "timeout_seconds": 0.4,
            "retries": 2,
        },
        {
            "bus_id": "rs485-kk2",
            "serial_device": "/host/dev/serial/by-id/usb-kk2",
            "unit_ids": [106],
        },
    ]


class RS485BusTopologyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.database_path = Path(self.temporary.name) / "edge.db"
        self.settings = settings(self.database_path)
        self.registry = registry(self.database_path)

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def topology(self, payload: list[dict[str, object]]) -> RS485BusTopology:
        return RS485BusTopology.from_environment(
            self.settings,
            self.registry,
            environ={BUS_CONFIG_ENV: json.dumps(payload)},
        )

    def test_commissioned_bus_preserves_scoped_identity_even_with_shared_unit_id(self) -> None:
        path = "/dev/serial/by-id/usb-new"
        dynamic = CommissionedBus(commissioning_bus_id(path), path, 9600, "N", 1, 0.3, 1)
        configured = self.topology(explicit_payload())
        topology = configured.with_commissioned_buses((dynamic,))
        bound = topology.bind_registry(self.registry)
        document, _ = bound.with_sdm120_enrollment((106,), bus_for_unit=lambda _: dynamic.bus_id)
        restored = configured.with_commissioned_buses((dynamic,)).bind_registry(AcquisitionRegistry(document))
        devices = {item.device_id: item for item in restored.document.devices}
        self.assertEqual(devices["sdm120-106"].bus_id, dynamic.bus_id)
        self.assertEqual(devices["xjp60d-106"].bus_id, "rs485-kk2")
        self.assertEqual(topology.binding(dynamic.bus_id).serial_device, "/host" + path)
        self.assertEqual(configured.bindings, topology.bindings[:len(configured.bindings)])

    def test_commissioned_bus_cannot_duplicate_configured_identity(self) -> None:
        path = "/dev/serial/by-id/usb-kk1"
        dynamic = CommissionedBus(commissioning_bus_id(path), path, 9600, "N", 1, 0.3, 1)
        with self.assertRaises(ValueError):
            self.topology(explicit_payload()).with_commissioned_buses((dynamic,))

    def test_dynamic_meter_and_analog_lifecycles_survive_runtime_reconciliation(self) -> None:
        def descriptor(name: str) -> CommissionedBus:
            path = "/dev/serial/by-id/" + name
            return CommissionedBus(commissioning_bus_id(path), path, 9600, "N", 1, 0.3, 1)

        meter, analog = descriptor("usb-meter"), descriptor("usb-analog")
        topology = self.topology(explicit_payload()).with_commissioned_buses((meter, analog))
        initial = topology.bind_registry(self.registry)
        doc, _ = initial.with_sdm120_enrollment((1,), lifecycle="active", bus_for_unit=lambda _: meter.bus_id)
        doc, _ = AcquisitionRegistry(doc).with_waveshare_8ai_enrollment((1,), lifecycle="active", bus_for_unit=lambda _: analog.bus_id)
        store = AcquisitionRegistryStore(self.database_path, commissioned_bus_ids=lambda: {meter.bus_id, analog.bus_id})
        restored, _ = store._reconcile_sdm120_runtime_opt_in(AcquisitionRegistry(doc), ())
        restored, _ = store._reconcile_waveshare_8ai_runtime_opt_in(restored, ())
        device_states = {d.device_family: d.lifecycle for d in restored.document.devices}
        self.assertEqual(device_states["sdm120"], "active")
        self.assertEqual(device_states["waveshare_8ai"], "active")
        self.assertTrue(all(t.lifecycle == "active" for t in restored.document.targets if t.device_id in {"sdm120-1", "waveshare-8ai-1"}))

    def test_explicit_topology_rebinds_registry_devices_without_target_duplication(self) -> None:
        topology = self.topology(explicit_payload())
        rebound = topology.bind_registry(self.registry)

        self.assertTrue(topology.explicit)
        self.assertEqual(
            {item.bus_id for item in rebound.document.buses},
            {"rs485-kk1", "rs485-kk2"},
        )
        devices = {item.device_id: item for item in rebound.document.devices}
        self.assertEqual(devices["xjp60d-126"].bus_id, "rs485-kk1")
        self.assertEqual(devices["le01mp-200"].bus_id, "rs485-kk1")
        self.assertEqual(devices["xjp60d-106"].bus_id, "rs485-kk2")
        self.assertEqual(
            len(rebound.document.targets),
            len(self.registry.document.targets),
        )
        self.assertEqual(
            len({item.target_id for item in rebound.document.targets}),
            len(rebound.document.targets),
        )

    def test_a_device_persisted_on_a_configured_bus_is_never_moved_on_restart(self) -> None:
        """Pre-release review of 75ceb465..main: activation may place a unit on bus A while the static unit list
        names it on bus B (addresses are local to a bus). A restart must not silently re-poll it on B."""
        topology = self.topology(explicit_payload())
        first = topology.bind_registry(self.registry)
        devices = {item.device_id: item for item in first.document.devices}
        self.assertEqual(devices["xjp60d-106"].bus_id, "rs485-kk2")
        self.assertNotIn("rs485-kk1", topology.buses_for_unit(106))
        activated_on_kk1 = AcquisitionRegistry(replace(
            first.document,
            devices=tuple(
                replace(item, bus_id="rs485-kk1") if item.device_id == "xjp60d-106" else item
                for item in first.document.devices
            ),
        ))
        restarted = topology.bind_registry(activated_on_kk1)
        devices = {item.device_id: item for item in restarted.document.devices}
        self.assertEqual(devices["xjp60d-106"].bus_id, "rs485-kk1")
        # a device on the legacy single bus is still bound to its static owner
        self.assertEqual(devices["xjp60d-126"].bus_id, "rs485-kk1")

    def test_sdm120_unit_one_binds_to_its_dedicated_stable_bus(self) -> None:
        configured = replace(self.settings, sdm120_unit_ids=(1,))
        sdm_registry = AcquisitionRegistry(
            build_initial_document(
                configured,
                discovery_units=(106, 126),
                legacy_active_points=configured.xjp60d_points,
            )
        )
        payload = explicit_payload() + [
            {
                "bus_id": "rs485-sdm120",
                "serial_device": "/host/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A10Q34QC-if00-port0",
                "unit_ids": [1],
                "baudrate": 9600,
                "parity": "N",
                "stopbits": 1,
                "timeout_seconds": 0.3,
                "retries": 1,
            }
        ]
        topology = RS485BusTopology.from_environment(
            configured,
            sdm_registry,
            environ={BUS_CONFIG_ENV: json.dumps(payload)},
        )
        rebound = topology.bind_registry(sdm_registry)
        devices = {item.device_id: item for item in rebound.document.devices}
        self.assertEqual(devices["sdm120-1"].bus_id, "rs485-sdm120")
        self.assertEqual(
            topology.binding("rs485-sdm120").serial_device,
            "/host/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A10Q34QC-if00-port0",
        )
        self.assertEqual(devices["xjp60d-106"].bus_id, "rs485-kk2")
        self.assertEqual(devices["le01mp-200"].bus_id, "rs485-kk1")

    def test_same_explicit_config_rebinds_an_already_multi_bus_registry_after_restart(self) -> None:
        topology = self.topology(explicit_payload())
        first = topology.bind_registry(self.registry)
        restarted = RS485BusTopology.from_environment(
            self.settings,
            first,
            environ={BUS_CONFIG_ENV: json.dumps(explicit_payload())},
        ).bind_registry(first)

        self.assertEqual(restarted.document.buses, first.document.buses)
        self.assertEqual(restarted.document.devices, first.document.devices)

    def test_sdm120_unit_one_can_be_enrolled_on_dedicated_bus_when_unit_one_exists_elsewhere(self) -> None:
        payload = explicit_payload()
        payload[1]["unit_ids"] = [106, 1]
        payload.append(
            {
                "bus_id": "rs485-sdm120",
                "serial_device": (
                    "/host/dev/serial/by-id/"
                    "usb-FTDI_FT232R_USB_UART_A10Q34QC-if00-port0"
                ),
                "unit_ids": [1],
                "baudrate": 9600,
                "parity": "N",
                "stopbits": 1,
                "timeout_seconds": 0.3,
                "retries": 1,
            }
        )
        topology = RS485BusTopology.from_environment(
            self.settings,
            self.registry,
            environ={BUS_CONFIG_ENV: json.dumps(payload)},
        )
        rebound = topology.bind_registry(self.registry)
        enrolled, _changes = rebound.with_sdm120_enrollment(
            (1,),
            bus_for_unit=lambda unit_id: topology.bus_for_unit_on(
                unit_id,
                "rs485-sdm120",
            ),
        )
        devices = {item.device_id: item for item in enrolled.devices}

        with self.assertRaisesRegex(ValueError, "bus-scoped identity is required"):
            topology.bus_for_unit(1)
        self.assertEqual(devices["sdm120-1"].bus_id, "rs485-sdm120")
        self.assertEqual(devices["le01mp-200"].bus_id, "rs485-kk1")
        self.assertEqual(devices["xjp60d-106"].bus_id, "rs485-kk2")
        self.assertEqual(devices["xjp60d-126"].bus_id, "rs485-kk1")

    def test_opted_out_sdm_inventory_does_not_require_removed_runtime_bus(self) -> None:
        configured = replace(self.settings, sdm120_unit_ids=(1,))
        sdm_registry = AcquisitionRegistry(
            build_initial_document(
                configured,
                discovery_units=(106, 126),
                legacy_active_points=configured.xjp60d_points,
            )
        )
        payload = explicit_payload() + [
            {
                "bus_id": "rs485-sdm120",
                "serial_device": "/host/dev/serial/by-id/usb-sdm120",
                "unit_ids": [1],
            }
        ]
        topology = RS485BusTopology.from_environment(
            configured,
            sdm_registry,
            environ={BUS_CONFIG_ENV: json.dumps(payload)},
        )
        bound = topology.bind_registry(sdm_registry)
        sdm_device = next(
            device
            for device in bound.document.devices
            if device.device_family == "sdm120"
        )
        reserve_document, _ = bound.with_mutations(
            device_mutations=(DeviceLifecycleMutation(sdm_device.device_id, "reserve"),),
            target_mutations=tuple(
                LifecycleMutation(target.target_id, "reserve")
                for target in bound.document.targets
                if target.device_id == sdm_device.device_id
            ),
        )
        reserved = AcquisitionRegistry(reserve_document)
        opted_out = replace(self.settings, sdm120_unit_ids=())

        without_sdm_bus = RS485BusTopology.from_environment(
            opted_out,
            reserved,
            environ={BUS_CONFIG_ENV: json.dumps(explicit_payload())},
        ).bind_registry(reserved)

        self.assertEqual(without_sdm_bus.eligible_sdm120_metrics(), ())
        persisted = next(
            device
            for device in without_sdm_bus.document.devices
            if device.device_family == "sdm120"
        )
        self.assertEqual(persisted.lifecycle, "reserve")
        self.assertEqual(persisted.bus_id, "rs485-sdm120")
        self.assertIn(
            "rs485-sdm120",
            {bus.bus_id for bus in without_sdm_bus.document.buses},
        )

    def test_legacy_configuration_preserves_single_bus_contract(self) -> None:
        topology = RS485BusTopology.from_environment(
            self.settings,
            self.registry,
            environ={},
        )

        self.assertFalse(topology.explicit)
        self.assertEqual(topology.bindings[0].bus_id, LEGACY_BUS_ID)
        self.assertEqual(
            topology.bind_registry(self.registry).document,
            self.registry.document,
        )

    def test_missing_registry_device_assignment_fails_closed(self) -> None:
        payload = explicit_payload()
        payload[0]["unit_ids"] = [126]

        with self.assertRaisesRegex(ValueError, "missing Unit IDs: 200"):
            self.topology(payload)

    def test_duplicate_physical_path_fails_closed(self) -> None:
        payload = explicit_payload()
        payload[1]["serial_device"] = payload[0]["serial_device"]

        with self.assertRaisesRegex(ValueError, "same serial path"):
            self.topology(payload)

    def test_same_unit_id_may_exist_on_distinct_buses_but_requires_bus_scope(self) -> None:
        payload = explicit_payload()
        payload[1]["unit_ids"] = [106, 126]

        topology = RS485BusTopology.from_environment(
            self.settings,
            None,
            environ={BUS_CONFIG_ENV: json.dumps(payload)},
        )

        self.assertEqual(topology.buses_for_unit(126), ("rs485-kk1", "rs485-kk2"))
        with self.assertRaisesRegex(ValueError, "bus-scoped identity is required"):
            topology.bus_for_unit(126)
        self.assertEqual(topology.bus_for_unit_on(126, "rs485-kk1"), "rs485-kk1")
        self.assertEqual(topology.bus_for_unit_on(126, "rs485-kk2"), "rs485-kk2")

    def test_dynamic_same_address_on_other_bus_survives_topology_rebinding(self) -> None:
        payload = explicit_payload()
        payload[1]["unit_ids"].append(2)
        topology = RS485BusTopology.from_environment(
            self.settings, None, environ={BUS_CONFIG_ENV: json.dumps(payload)},
        )
        current = topology.bind_registry(self.registry)
        document, _ = current.with_embraco_enrollment((2,), bus_for_unit=lambda _: "rs485-kk2")
        document, _ = AcquisitionRegistry(document).with_xjp60d_enrollment((2,), bus_for_unit=lambda _: "rs485-kk1")
        rebound = topology.bind_registry(AcquisitionRegistry(document))
        devices = {item.device_id: item for item in rebound.document.devices}
        self.assertEqual(devices["xjp60d-2"].bus_id, "rs485-kk1")
        self.assertEqual(devices["embraco-2"].bus_id, "rs485-kk2")

    def test_unstable_ttyusb_path_is_rejected(self) -> None:
        payload = explicit_payload()
        payload[0]["serial_device"] = "/dev/ttyUSB0"

        with self.assertRaisesRegex(ValueError, "stable /dev/serial/by-id"):
            self.topology(payload)

    def test_persisted_multi_bus_registry_requires_explicit_runtime_bindings(self) -> None:
        topology = self.topology(explicit_payload())
        rebound = topology.bind_registry(self.registry)

        with self.assertRaisesRegex(ValueError, BUS_CONFIG_ENV):
            RS485BusTopology.from_environment(
                self.settings,
                rebound,
                environ={},
            )


if __name__ == "__main__":
    unittest.main()
