import unittest

from xjp60d import XJP60DReader
from xjp60d_sections import connected_count, read_section, section_equipment_id


class Xjp60dSectionTests(unittest.TestCase):
    def test_section_two_reads_next_unit_not_next_register(self):
        class Client:
            def __init__(self): self.calls = []
            def read_holding_register(self, unit, address):
                self.calls.append((unit, address))
                if address not in (256, 257): raise AssertionError("unsupported register")
                return 219 if address == 256 else 0x1100
        client = Client()
        reading = read_section(XJP60DReader(client), 7, 2)
        assert client.calls == [(8, 256), (8, 257)]
        assert reading.quality == "valid"
        self.assertAlmostEqual(reading.value, 21.9)


    def test_section_identity_is_distinct_from_old_k_and_other_bus(self):
        assert section_equipment_id("bus-a", 1) != section_equipment_id("bus-b", 1)
        assert section_equipment_id("bus-a", 1) != "K1"


    def test_connected_count_is_strict_and_bounds_checked(self):
        assert connected_count("dixell-xjp60d-sections-v1-2") == 2
        assert connected_count("dixell-xjp60d-fc03-v1") is None
        for bad in ["dixell-xjp60d-sections-v1-0", "dixell-xjp60d-sections-v1-7"]:
            with self.assertRaises(ValueError): connected_count(bad)


    def test_section_group_registry_range_and_reserved_inputs(self):
        from test_acquisition_registry import settings
        from acquisition_registry import AcquisitionRegistry, build_initial_document
        registry = AcquisitionRegistry(build_initial_document(settings(), discovery_units=(), legacy_active_points=()))
        doc, _ = registry.with_xjp60d_enrollment([1], profile_version="dixell-xjp60d-sections-v1-2")
        device = next(d for d in doc.devices if d.unit_id == 1)
        targets = [t for t in doc.targets if t.device_id == device.device_id]
        assert len(targets) == 6
        assert [t.lifecycle for t in targets] == ["discovery_only"] * 2 + ["reserve"] * 4
        assert all(t.addresses == (256, 257) for t in targets)
        with self.assertRaisesRegex(ValueError, "[Oo]verlap|[Cc]onflict"):
            AcquisitionRegistry(doc).with_xjp60d_enrollment([6], profile_version="dixell-xjp60d-sections-v1-6")
        with self.assertRaises(ValueError):
            registry.with_xjp60d_enrollment([243], profile_version="dixell-xjp60d-sections-v1-2")
        # Existing one-address layout keeps its six register pairs.
        legacy, _ = registry.with_xjp60d_enrollment([7])
        assert [t.addresses for t in legacy.targets if t.device_id == "xjp60d-7"] == [(256+2*i,257+2*i) for i in range(6)]


    def test_active_section_targets_stay_out_of_legacy_point_compatibility(self):
        from test_acquisition_registry import settings
        from acquisition_registry import AcquisitionRegistry, build_initial_document, DeviceLifecycleMutation, LifecycleMutation
        registry = AcquisitionRegistry(build_initial_document(settings(), discovery_units=(), legacy_active_points=()))
        doc, _ = registry.with_xjp60d_enrollment([7], profile_version="dixell-xjp60d-sections-v1-2")
        device = next(d for d in doc.devices if d.unit_id == 7)
        registry = AcquisitionRegistry(doc)
        doc, _ = registry.with_mutations(device_mutations=[DeviceLifecycleMutation(device.device_id, "active")],
            target_mutations=[LifecycleMutation(t.target_id,"active") for t in doc.targets if t.device_id==device.device_id and t.lifecycle!="reserve"])
        registry = AcquisitionRegistry(doc)
        assert len(registry.eligible_targets("xjp60d")) == 2
        assert registry.eligible_xjp60d_points() == ()

    def test_readdress_keeps_targets_and_never_reuses_the_moved_identity(self):
        from test_acquisition_registry import settings
        from acquisition_registry import AcquisitionRegistry, build_initial_document, DeviceLifecycleMutation

        profile = "dixell-xjp60d-sections-v1-2"
        registry = AcquisitionRegistry(build_initial_document(settings(), discovery_units=(), legacy_active_points=()))
        enrolled, _ = registry.with_xjp60d_enrollment([7, 37], profile_version=profile)
        old = next(device for device in enrolled.devices if device.unit_id == 7)
        registry = AcquisitionRegistry(enrolled)
        with self.assertRaisesRegex(ValueError, "Pause"):
            registry.with_section_address_change(old.device_id, previous_address=7, new_address=31)

        paused, _ = registry.with_mutations(
            device_mutations=[DeviceLifecycleMutation(old.device_id, "disabled")],
            target_mutations=[],
        )
        registry = AcquisitionRegistry(paused)
        with self.assertRaisesRegex(ValueError, "changed since preparation"):
            registry.with_section_address_change(old.device_id, previous_address=13, new_address=31)
        with self.assertRaisesRegex(ValueError, "Duplicate Modbus"):
            registry.with_section_address_change(old.device_id, previous_address=7, new_address=32)

        moved, audit = registry.with_section_address_change(old.device_id, previous_address=7, new_address=31)
        assert moved.targets == paused.targets
        assert moved.cadence == paused.cadence
        assert audit == [{"entity": "device_address", "id": old.device_id, "from": "7", "to": "31"}]
        moved_device = next(device for device in moved.devices if device.device_id == old.device_id)
        assert moved_device.unit_id == 31 and moved_device.lifecycle == "disabled"

        registry = AcquisitionRegistry(moved)
        same, changes = registry.with_xjp60d_enrollment([31], profile_version=profile)
        assert same == moved and changes == []
        new, _ = registry.with_xjp60d_enrollment([7], profile_version=profile)
        replacement = next(device for device in new.devices if device.unit_id == 7)
        assert replacement.device_id != old.device_id
        assert {t.telemetry_channel_id for t in new.targets if t.device_id == replacement.device_id} == {
            f"{old.bus_id}:7.2-S{channel:02d}" for channel in range(1, 7)
        }


    def test_actual_scheduled_section_dispatch_preserves_physical_group(self):
        from contextlib import nullcontext
        from types import SimpleNamespace
        from unittest.mock import Mock
        from dual_bus_main import DualBusAdaptiveRegistryDeviceAgent
        from scheduler_policy import SchedulerTarget
        agent = object.__new__(DualBusAdaptiveRegistryDeviceAgent)
        agent.settings = SimpleNamespace(node_id="edge-01")
        agent.rs485_topology = SimpleNamespace(explicit=True, commissioned_bus_ids=frozenset())
        register = Mock(side_effect=lambda unit, address: 217 if address == 256 else 0x1100)
        reader = XJP60DReader(SimpleNamespace(read_holding_register=register))
        client = SimpleNamespace(instrumentation_scope=lambda **kw: nullcontext())
        agent._bus_clients = {"rs485-test":client}
        agent._bus_xjp60d_readers = {"rs485-test":reader}
        target = SchedulerTarget("sections:7:2","rs485-test","group7","xjp60d",31,"section-02","rs485-test:7-S02","temperature.probe","degC","high",60)
        result = agent._read_scheduled_target(target)
        assert not result.communication_failed
        assert result.record.quality == "valid"
        assert result.record.equipment_id == "XJP60D-S:rs485-test:7"
        assert result.record.channel_id == "rs485-test:7-S02"
        assert result.record.source == "dixell-xjp60d-sections"
        assert [call.args for call in register.call_args_list] == [(32, 256), (32, 257)]
        self.assertAlmostEqual(result.record.value, 21.7)


    def test_section_activation_is_idempotent_and_reserves_survive_restart(self):
        from test_dual_bus_main import CommissioningActivationRuntimeTests, settings
        from commissioning_activation import CommissioningActivationRequest
        from dual_bus_main import DualBusAdaptiveRegistryDeviceAgent
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        restarted = None
        try:
            case._allow_activation_adapter()
            request = CommissioningActivationRequest("section-test", "activate", "edge-01", "rs485-kk1",
                "/dev/serial/by-id/usb-kk1", 7, "dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2")
            result = case.agent.commissioning_activation(request)
            assert result["state"] == "active" and len(result["target_ids"]) == 2
            assert result["telemetry_equipment_id"] == "XJP60D-S:rs485-kk1:7"
            assert case.agent.commissioning_activation(request) == result
            restarted = DualBusAdaptiveRegistryDeviceAgent(settings(case.database_path))
            registry = restarted._registry_snapshot()
            device = next(d for d in registry.document.devices if d.profile_version==request.profile_version)
            assert device.bus_id == "rs485-kk1"
            targets = [t for t in registry.document.targets if t.device_id==device.device_id]
            assert [t.lifecycle for t in targets] == ["active"]*2+["reserve"]*4
            assert all(t.device_id != device.device_id or int(t.key.split("-")[-1])<=2 for t in registry.eligible_targets())
        finally:
            if restarted:
                for client in restarted._bus_clients.values(): client.close()
            case.tearDown()

    def test_address_change_requires_preflight_and_keeps_the_record_paused(self):
        from unittest.mock import patch
        from commissioning_activation import CommissioningActivationRequest
        from commissioning_preflight import PreflightExecutionError
        from test_dual_bus_main import CommissioningActivationRuntimeTests

        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            agent = case.agent
            activation = CommissioningActivationRequest(
                "section-move-test", "activate", "edge-01", "rs485-kk1",
                "/dev/serial/by-id/usb-kk1", 7, "dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2",
            )
            result = agent.commissioning_activation(activation)
            device_id = result["device_id"]
            registry = agent.update_registry(
                {"expected_revision": result["registry_revision"], "reason": "Pause", "devices": [
                    {"device_id": device_id, "lifecycle": "disabled"},
                ]},
                actor="operator:test",
            )
            move = {
                "expected_revision": registry["revision"],
                "reason": "Confirmed wiring",
                "section_address_change": {"device_id": device_id, "previous_address": 7, "new_address": 31},
            }
            with patch.object(agent, "preflight_read_profile", side_effect=PreflightExecutionError("no_answer", "No reply")):
                with self.assertRaisesRegex(ValueError, "No reply"):
                    agent.update_registry(move, actor="operator:test")
            assert agent._registry_snapshot().revision == registry["revision"]
            with patch.object(agent, "preflight_read_profile") as read:
                updated = agent.update_registry(move, actor="operator:test")
            read.assert_called_once()
            assert read.call_args.kwargs["unit_id"] == 31
            assert read.call_args.kwargs["bus_id"] == "rs485-kk1"
            device = next(row for row in updated["devices"] if row["device_id"] == device_id)
            assert (device["unit_id"], device["lifecycle"], device["poll_eligible_targets"]) == (31, "disabled", 0)
            new_controller = agent.commissioning_activation(
                CommissioningActivationRequest(
                    "new-controller", "activate", "edge-01", "rs485-kk1",
                    "/dev/serial/by-id/usb-kk1", 7, "dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2",
                )
            )
            assert new_controller["telemetry_equipment_id"] == "XJP60D-S:rs485-kk1:7.2"
            assert set(new_controller["target_ids"]).isdisjoint(result["target_ids"])
        finally:
            case.tearDown()

    def test_address_move_replays_rolls_back_unread_and_refuses_open_activations(self):
        from unittest.mock import patch
        from commissioning_activation import CommissioningActivationRequest
        from test_dual_bus_main import CommissioningActivationRuntimeTests

        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            agent = case.agent

            def request(activation_id, unit=7):
                return CommissioningActivationRequest(
                    activation_id, "activate", "edge-01", "rs485-kk1",
                    "/dev/serial/by-id/usb-kk1", unit, "dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2",
                )

            first = agent.commissioning_activation(request("k120"))
            device_id = first["device_id"]
            paused = agent.update_registry(
                {"expected_revision": first["registry_revision"], "reason": "Pause before the move",
                 "devices": [{"device_id": device_id, "lifecycle": "disabled"}]},
                actor="operator:test",
            )

            # a paused section instrument keeps its address: a new activation there is refused,
            # so another controller at the same address is never read into its channels
            with self.assertRaisesRegex(ValueError, "paused section instrument"):
                agent.commissioning_activation(request("k116-too-early"))
            assert agent._registry_snapshot().revision == paused["revision"]

            def move(revision, previous, new, **extra):
                return {"expected_revision": revision, "reason": "Owner re-addressed the controller",
                        "section_address_change": {"device_id": device_id, "previous_address": previous,
                                                   "new_address": new, **extra}}

            # an undecided activation of the instrument blocks the move
            journal = agent._commissioning_activation_journal
            journal.save("k120-open", "f" * 64, "prepared", {"device_id": device_id})
            with patch.object(agent, "preflight_read_profile") as read:
                with self.assertRaisesRegex(ValueError, "open commissioning activation"):
                    agent.update_registry(move(paused["revision"], 7, 31), actor="operator:test")
            read.assert_not_called()
            journal.save("k120-open", "f" * 64, "rolled_back", {"device_id": device_id})

            # a rollback without a recorded move is refused
            with self.assertRaisesRegex(ValueError, "address of its last move"):
                agent.update_registry(move(paused["revision"], 7, 31, rollback=True), actor="operator:test")

            with patch.object(agent, "preflight_read_profile") as read:
                moved = agent.update_registry(move(paused["revision"], 7, 31), actor="operator:test")
            read.assert_called_once()
            assert moved["revision"] == paused["revision"] + 1

            # the same request after an interruption changes nothing and reads nothing
            with patch.object(agent, "preflight_read_profile") as read:
                again = agent.update_registry(move(paused["revision"], 7, 31), actor="operator:test")
            read.assert_not_called()
            assert again["revision"] == moved["revision"]

            # the rollback returns the address without reading it and leaves polling paused
            with patch.object(agent, "preflight_read_profile") as read:
                back = agent.update_registry(move(moved["revision"], 31, 7, rollback=True), actor="operator:test")
                repeated = agent.update_registry(move(moved["revision"], 31, 7, rollback=True), actor="operator:test")
            read.assert_not_called()
            assert repeated["revision"] == back["revision"] == moved["revision"] + 1
            device = next(row for row in back["devices"] if row["device_id"] == device_id)
            assert (device["unit_id"], device["lifecycle"], device["poll_eligible_targets"]) == (7, "disabled", 0)
            targets = [t for t in agent._registry_snapshot().document.targets if t.device_id == device_id]
            assert [t.telemetry_channel_id for t in targets] == [f"rs485-kk1:7-S{n:02d}" for n in range(1, 7)]
        finally:
            case.tearDown()

    def test_address_move_is_refused_onto_an_address_configured_for_another_bus(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        from commissioning_activation import CommissioningActivationRequest
        from test_dual_bus_main import CommissioningActivationRuntimeTests

        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            agent = case.agent
            first = agent.commissioning_activation(CommissioningActivationRequest(
                "k120", "activate", "edge-01", "rs485-kk1",
                "/dev/serial/by-id/usb-kk1", 7, "dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2",
            ))
            paused = agent.update_registry(
                {"expected_revision": first["registry_revision"], "reason": "Pause",
                 "devices": [{"device_id": first["device_id"], "lifecycle": "disabled"}]},
                actor="operator:test",
            )
            agent.rs485_topology = SimpleNamespace(
                explicit=True, commissioned_bus_ids=frozenset(),
                buses_for_unit=lambda unit: ("rs485-other",) if unit == 31 else (),
            )
            move = {"expected_revision": paused["revision"], "reason": "Owner re-addressed",
                    "section_address_change": {"device_id": first["device_id"],
                                               "previous_address": 7, "new_address": 31}}
            with patch.object(agent, "preflight_read_profile") as read:
                with self.assertRaisesRegex(ValueError, "another RS-485 bus"):
                    agent.update_registry(move, actor="operator:test")
            read.assert_not_called()
            assert agent._registry_snapshot().revision == paused["revision"]
        finally:
            case.tearDown()


if __name__ == "__main__":
    unittest.main()
