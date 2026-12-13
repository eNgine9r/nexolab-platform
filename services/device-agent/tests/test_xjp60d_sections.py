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
        assert connected_count("dixell-xjp60d-sections-v1-0") == 0
        assert connected_count("dixell-xjp60d-fc03-v1") is None
        for bad in ["dixell-xjp60d-sections-v1-7", "dixell-xjp60d-sections-v1-", "dixell-xjp60d-sections-v1-00", "dixell-xjp60d-sections-v1--1"]:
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
            # a count increase being written names the instrument by bus and first address only (#2236)
            journal.save("k120-more", "e" * 64, "reprofiling", {"bus_id": "rs485-kk1", "unit_id": 7,
                                                               "reprofile": {"from": "a", "to": "b"}})
            with patch.object(agent, "preflight_read_profile") as read:
                with self.assertRaisesRegex(ValueError, "open commissioning activation"):
                    agent.update_registry(move(paused["revision"], 7, 31), actor="operator:test")
            read.assert_not_called()
            journal.save("k120-more", "e" * 64, "rolled_back", {"bus_id": "rs485-kk1", "unit_id": 7})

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


    # ---------------------------------------------------------------- #2236: more probes on an enrolled instrument

    def test_attached_count_increase_is_recognised_only_between_section_profiles(self):
        from xjp60d_sections import is_attached_count_increase
        assert is_attached_count_increase("dixell-xjp60d-sections-v1-2", "dixell-xjp60d-sections-v1-6")
        assert not is_attached_count_increase("dixell-xjp60d-sections-v1-6", "dixell-xjp60d-sections-v1-2")
        assert not is_attached_count_increase("dixell-xjp60d-sections-v1-2", "dixell-xjp60d-sections-v1-2")
        assert not is_attached_count_increase("dixell-xjp60d-fc03-v1", "dixell-xjp60d-sections-v1-6")
        assert not is_attached_count_increase("dixell-xjp60d-sections-v1-2", "dixell-xjp60d-fc03-v1")

    def test_registry_raises_the_attached_count_in_place_and_keeps_every_identifier(self):
        from test_acquisition_registry import settings
        from acquisition_registry import AcquisitionRegistry, LifecycleMutation, DeviceLifecycleMutation, build_initial_document
        registry = AcquisitionRegistry(build_initial_document(settings(), discovery_units=(), legacy_active_points=()))
        doc, _ = registry.with_xjp60d_enrollment([7], profile_version="dixell-xjp60d-sections-v1-2")
        before_device = next(d for d in doc.devices if d.unit_id == 7)
        active_doc, _ = AcquisitionRegistry(doc).with_mutations(
            device_mutations=(DeviceLifecycleMutation(before_device.device_id, "active"),),
            target_mutations=tuple(
                LifecycleMutation(t.target_id, "active")
                for t in doc.targets if t.device_id == before_device.device_id and t.lifecycle == "discovery_only"
            ),
        )
        before = [t for t in active_doc.targets if t.device_id == before_device.device_id]
        assert [t.lifecycle for t in before] == ["active"] * 2 + ["reserve"] * 4

        raised, changes = AcquisitionRegistry(active_doc).with_xjp60d_section_profile(
            before_device.bus_id, 7, profile_version="dixell-xjp60d-sections-v1-6"
        )

        device = next(d for d in raised.devices if d.unit_id == 7)
        after = [t for t in raised.targets if t.device_id == device.device_id]
        # the same instrument and the same channels: bindings and history keep pointing at them
        assert device.device_id == before_device.device_id and device.lifecycle == "active"
        assert [t.target_id for t in after] == [t.target_id for t in before]
        assert [t.telemetry_channel_id for t in after] == [t.telemetry_channel_id for t in before]
        assert device.profile_version == "dixell-xjp60d-sections-v1-6"
        assert all(t.profile_version == "dixell-xjp60d-sections-v1-6" for t in after)
        # the two polled inputs stay polled; the four new ones are candidates, not polled yet
        assert [t.lifecycle for t in after] == ["active"] * 2 + ["discovery_only"] * 4
        assert raised.revision == active_doc.revision + 1
        assert changes[0] == {
            "entity": "device_profile", "id": device.device_id,
            "from": "dixell-xjp60d-sections-v1-2", "to": "dixell-xjp60d-sections-v1-6",
        }
        assert len([c for c in changes if c["entity"] == "target"]) == 4
        polled = {t.target_id for t in AcquisitionRegistry(raised).eligible_targets() if t.device_id == device.device_id}
        assert polled == {t.target_id for t in after[:2]}

        # no change, no revision
        same, none = AcquisitionRegistry(raised).with_xjp60d_section_profile(
            device.bus_id, 7, profile_version="dixell-xjp60d-sections-v1-6"
        )
        assert none == [] and same.revision == raised.revision

    def test_registry_lowers_the_count_only_for_inputs_that_are_not_polled(self):
        from test_acquisition_registry import settings
        from acquisition_registry import AcquisitionRegistry, LifecycleMutation, DeviceLifecycleMutation, build_initial_document
        registry = AcquisitionRegistry(build_initial_document(settings(), discovery_units=(), legacy_active_points=()))
        doc, _ = registry.with_xjp60d_enrollment([7], profile_version="dixell-xjp60d-sections-v1-4")
        device = next(d for d in doc.devices if d.unit_id == 7)

        # candidates that were never activated return to reserve
        lowered, changes = AcquisitionRegistry(doc).with_xjp60d_section_profile(
            device.bus_id, 7, profile_version="dixell-xjp60d-sections-v1-2"
        )
        targets = [t for t in lowered.targets if t.device_id == device.device_id]
        assert [t.lifecycle for t in targets] == ["discovery_only"] * 2 + ["reserve"] * 4
        assert len([c for c in changes if c["entity"] == "target"]) == 2

        # an input that is polled is never silently dropped
        active_doc, _ = AcquisitionRegistry(doc).with_mutations(
            device_mutations=(DeviceLifecycleMutation(device.device_id, "active"),),
            target_mutations=tuple(
                LifecycleMutation(t.target_id, "active")
                for t in doc.targets if t.device_id == device.device_id and t.lifecycle == "discovery_only"
            ),
        )
        with self.assertRaisesRegex(ValueError, "polled section input"):
            AcquisitionRegistry(active_doc).with_xjp60d_section_profile(
                device.bus_id, 7, profile_version="dixell-xjp60d-sections-v1-2"
            )

    def test_registry_refuses_a_profile_change_without_an_enrolled_section_instrument(self):
        from test_acquisition_registry import settings
        from acquisition_registry import AcquisitionRegistry, build_initial_document
        registry = AcquisitionRegistry(build_initial_document(settings(), discovery_units=(), legacy_active_points=()))
        doc, _ = registry.with_xjp60d_enrollment([7], profile_version="dixell-xjp60d-sections-v1-2")
        bus = next(d for d in doc.devices if d.unit_id == 7).bus_id
        with self.assertRaisesRegex(ValueError, "No enrolled section instrument"):
            AcquisitionRegistry(doc).with_xjp60d_section_profile(bus, 13, profile_version="dixell-xjp60d-sections-v1-6")
        with self.assertRaisesRegex(ValueError, "section profile is required"):
            AcquisitionRegistry(doc).with_xjp60d_section_profile(bus, 7, profile_version="dixell-xjp60d-fc03-v1")

    def test_activation_raises_the_count_of_a_polled_instrument_and_rollback_restores_it(self):
        from test_dual_bus_main import CommissioningActivationRuntimeTests, settings
        from commissioning_activation import CommissioningActivationRequest
        from dual_bus_main import DualBusAdaptiveRegistryDeviceAgent
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        restarted = None
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                targets = [t for t in registry.document.targets if t.device_id == device.device_id]
                polled = sorted(t.target_id for t in registry.eligible_targets() if t.device_id == device.device_id)
                return device, targets, polled

            first = case.agent.commissioning_activation(request("k120-two", 2))
            assert first["state"] == "active"
            device, targets, polled = state()
            ids = [t.target_id for t in targets]
            channels = [t.telemetry_channel_id for t in targets]
            assert [t.lifecycle for t in targets] == ["active"] * 2 + ["reserve"] * 4 and polled == sorted(ids[:2])

            # the preflight accepts the same instrument with more attached probes, and nothing else
            case.agent.validate_section_claim("rs485-kk1", 7, "dixell-xjp60d-sections-v1-6")
            with self.assertRaisesRegex(ValueError, "Overlapping"):
                case.agent.validate_section_claim("rs485-kk1", 8, "dixell-xjp60d-sections-v1-6")
            with self.assertRaisesRegex(ValueError, "Overlapping"):
                case.agent.validate_section_claim("rs485-kk1", 7, "dixell-xjp60d-sections-v1-1")

            second = case.agent.commissioning_activation(request("k120-six", 6))
            assert second["state"] == "active" and len(second["target_ids"]) == 6
            assert second["telemetry_equipment_id"] == first["telemetry_equipment_id"]
            raised_device, raised, polled = state()
            assert raised_device.device_id == device.device_id
            assert raised_device.profile_version == "dixell-xjp60d-sections-v1-6"
            assert [t.target_id for t in raised] == ids and [t.telemetry_channel_id for t in raised] == channels
            assert [t.lifecycle for t in raised] == ["active"] * 6 and polled == sorted(ids)
            # repeating the same request changes nothing
            assert case.agent.commissioning_activation(request("k120-six", 6)) == second

            # the state survives a restart
            restarted = DualBusAdaptiveRegistryDeviceAgent(settings(case.database_path))
            again = next(d for d in restarted._registry_snapshot().document.devices
                         if d.bus_id == "rs485-kk1" and d.unit_id == 7)
            assert again.profile_version == "dixell-xjp60d-sections-v1-6"

            # rollback of the second activation: two inputs polled as before, four back in reserve
            rolled = case.agent.commissioning_activation(request("k120-six", 6, action="rollback"))
            assert rolled["state"] == "rolled_back"
            back_device, back, polled = state()
            assert back_device.device_id == device.device_id and back_device.lifecycle == "active"
            assert back_device.profile_version == "dixell-xjp60d-sections-v1-2"
            assert [t.target_id for t in back] == ids and [t.telemetry_channel_id for t in back] == channels
            assert [t.lifecycle for t in back] == ["active"] * 2 + ["reserve"] * 4 and polled == sorted(ids[:2])
            assert case.agent.commissioning_activation(request("k120-six", 6, action="rollback")) == rolled
        finally:
            if restarted:
                for client in restarted._bus_clients.values(): client.close()
            case.tearDown()

    def test_rollback_of_a_superseded_count_increase_is_refused_before_any_change(self):
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                targets = [t.lifecycle for t in registry.document.targets if t.device_id == device.device_id]
                return device.profile_version, targets, registry.revision

            for activation_id, count in (("two", 2), ("four", 4), ("six", 6)):
                assert case.agent.commissioning_activation(request(activation_id, count))["state"] == "active"
            before = state()
            assert before[:2] == ("dixell-xjp60d-sections-v1-6", ["active"] * 6)

            # the four-probe step is no longer the newest: undoing it would stop inputs the six-probe step polls
            with self.assertRaisesRegex(ValueError, "later activation changed the attached-probe count"):
                case.agent.commissioning_activation(request("four", 4, action="rollback"))
            assert state() == before

            # newest first, then the older one
            assert case.agent.commissioning_activation(request("six", 6, action="rollback"))["state"] == "rolled_back"
            assert state()[:2] == ("dixell-xjp60d-sections-v1-4", ["active"] * 4 + ["reserve"] * 2)
            assert case.agent.commissioning_activation(request("four", 4, action="rollback"))["state"] == "rolled_back"
            assert state()[:2] == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
        finally:
            case.tearDown()

    def test_rollback_of_the_enrolling_activation_is_refused_after_the_count_was_raised(self):
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                targets = [t.lifecycle for t in registry.document.targets if t.device_id == device.device_id]
                return device.lifecycle, device.profile_version, targets, registry.revision

            assert case.agent.commissioning_activation(request("two", 2))["state"] == "active"
            assert case.agent.commissioning_activation(request("six", 6))["state"] == "active"
            before = state()
            assert before[:3] == ("active", "dixell-xjp60d-sections-v1-6", ["active"] * 6)

            # the journal of the first activation has no count change of its own; it is superseded all the same
            with self.assertRaisesRegex(ValueError, "later activation changed the attached-probe count"):
                case.agent.commissioning_activation(request("two", 2, action="rollback"))
            assert state() == before

            assert case.agent.commissioning_activation(request("six", 6, action="rollback"))["state"] == "rolled_back"
            assert state()[:3] == ("active", "dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
            assert case.agent.commissioning_activation(request("two", 2, action="rollback"))["state"] == "rolled_back"
            lifecycle, profile, targets, _ = state()
            assert profile == "dixell-xjp60d-sections-v1-2" and "active" not in targets and lifecycle != "active"
        finally:
            case.tearDown()

    def test_rollback_is_refused_while_a_later_activation_with_the_same_count_is_active(self):
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                targets = [t.lifecycle for t in registry.document.targets if t.device_id == device.device_id]
                return device.profile_version, targets, registry.revision

            # the last two change nothing in the registry: only the journal's own order tells them apart
            for activation_id, count in (("two", 2), ("four-a", 4), ("four-b", 4), ("four-c", 4)):
                assert case.agent.commissioning_activation(request(activation_id, count))["state"] == "active"
            before = state()
            assert before[:2] == ("dixell-xjp60d-sections-v1-4", ["active"] * 4 + ["reserve"] * 2)
            with self.assertRaisesRegex(ValueError, "later activation of this instrument is active"):
                case.agent.commissioning_activation(request("four-b", 4, action="rollback"))
            assert state() == before
            # the newest one can always be rolled back
            assert case.agent.commissioning_activation(request("four-c", 4, action="rollback"))["state"] == "rolled_back"
            assert state()[:2] == before[:2]

            # the first four-probe activation failed its check later, the second one is confirmed: undoing the
            # first would stop inputs 3 and 4 that the second reports active
            with self.assertRaisesRegex(ValueError, "later activation of this instrument is active"):
                case.agent.commissioning_activation(request("four-a", 4, action="rollback"))
            assert state() == before

            # newest first: its own rollback changes nothing, then the earlier one restores two probes
            assert case.agent.commissioning_activation(request("four-b", 4, action="rollback"))["state"] == "rolled_back"
            assert state()[:2] == before[:2]
            assert case.agent.commissioning_activation(request("four-a", 4, action="rollback"))["state"] == "rolled_back"
            assert state()[:2] == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
        finally:
            case.tearDown()

    def test_an_interrupted_count_increase_is_not_resumed_after_a_later_activation_completed(self):
        from unittest.mock import patch
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                targets = [t.lifecycle for t in registry.document.targets if t.device_id == device.device_id]
                return device.profile_version, targets

            assert case.agent.commissioning_activation(request("two", 2))["state"] == "active"
            journal = case.agent._commissioning_activation_journal
            real_save = journal.save

            def failing_save(activation_id, fingerprint, journal_state, document):
                if journal_state == "prepared":
                    raise RuntimeError("stopped before the prepared record was written")
                return real_save(activation_id, fingerprint, journal_state, document)

            # «first» is interrupted after it was journaled; «second» then completes for the same instrument
            with patch.object(journal, "save", side_effect=failing_save):
                with self.assertRaisesRegex(RuntimeError, "stopped before"):
                    case.agent.commissioning_activation(request("first", 4))
            assert case.agent.commissioning_activation(request("second", 4))["state"] == "active"
            owned = state()
            assert owned == ("dixell-xjp60d-sections-v1-4", ["active"] * 4 + ["reserve"] * 2)

            # the interrupted one is neither resumed nor allowed to undo what the later one owns
            with self.assertRaisesRegex(ValueError, "later activation of this instrument completed"):
                case.agent.commissioning_activation(request("first", 4))
            assert journal.load("first")["state"] == "reprofiling"
            with self.assertRaisesRegex(ValueError, "later activation of this instrument is active"):
                case.agent.commissioning_activation(request("first", 4, action="rollback"))
            assert state() == owned

            # newest first; then the interrupted one restores the count it started from
            assert case.agent.commissioning_activation(request("second", 4, action="rollback"))["state"] == "rolled_back"
            assert state()[0] == "dixell-xjp60d-sections-v1-4" and state()[1][:2] == ["active"] * 2
            assert "active" not in state()[1][2:]
            assert case.agent.commissioning_activation(request("first", 4, action="rollback"))["state"] == "rolled_back"
            assert state() == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
        finally:
            case.tearDown()

    def test_a_repeated_request_that_read_the_journal_too_early_does_not_overwrite_the_rollback_record(self):
        from unittest.mock import patch
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                return device.profile_version, [
                    t.lifecycle for t in registry.document.targets if t.device_id == device.device_id
                ]

            assert case.agent.commissioning_activation(request("two", 2))["state"] == "active"
            first = case.agent.commissioning_activation(request("six", 6))
            assert first["state"] == "active"
            journal = case.agent._commissioning_activation_journal
            recorded = journal.load("six")
            assert recorded["reprofile"]["from"] == "dixell-xjp60d-sections-v1-2"

            # an overlapping request with the same identifier read the journal before the first one wrote it
            real_load = journal.load
            stale = {"left": 1}

            def early_read(activation_id):
                if activation_id == "six" and stale["left"]:
                    stale["left"] -= 1
                    return None
                return real_load(activation_id)

            with patch.object(journal, "load", side_effect=early_read):
                again = case.agent.commissioning_activation(request("six", 6))

            assert again["state"] == "active"
            assert journal.load("six") == recorded
            # so the rollback still knows the count to return to
            assert case.agent.commissioning_activation(request("six", 6, action="rollback"))["state"] == "rolled_back"
            assert state() == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
        finally:
            case.tearDown()

    def test_rollback_is_refused_while_a_later_activation_is_between_its_registry_work_and_its_record(self):
        from unittest.mock import patch
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                return device.profile_version, [
                    t.lifecycle for t in registry.document.targets if t.device_id == device.device_id
                ]

            assert case.agent.commissioning_activation(request("two", 2))["state"] == "active"
            assert case.agent.commissioning_activation(request("four-a", 4))["state"] == "active"
            journal = case.agent._commissioning_activation_journal
            real_save = journal.save

            def stop_before_active(activation_id, fingerprint, journal_state, document):
                if activation_id == "four-b" and journal_state == "active":
                    raise RuntimeError("stopped before the active record was written")
                return real_save(activation_id, fingerprint, journal_state, document)

            # «four-b» has done its registry work and is journaled as prepared, but has not reported yet
            with patch.object(journal, "save", side_effect=stop_before_active):
                with self.assertRaisesRegex(RuntimeError, "stopped before the active record"):
                    case.agent.commissioning_activation(request("four-b", 4))
            assert journal.load("four-b")["state"] == "prepared"
            owned = state()
            assert owned == ("dixell-xjp60d-sections-v1-4", ["active"] * 4 + ["reserve"] * 2)

            with self.assertRaisesRegex(ValueError, "later activation of this instrument is active or not finished"):
                case.agent.commissioning_activation(request("four-a", 4, action="rollback"))
            assert state() == owned

            # it then reports success, and what it reports is true
            assert case.agent.commissioning_activation(request("four-b", 4))["state"] == "active"
            assert state() == owned
        finally:
            case.tearDown()

    def test_a_rollback_that_read_the_journal_before_a_retry_completed_uses_the_current_record(self):
        from unittest.mock import patch
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                return device.profile_version, [
                    t.lifecycle for t in registry.document.targets if t.device_id == device.device_id
                ]

            assert case.agent.commissioning_activation(request("two", 2))["state"] == "active"
            journal = case.agent._commissioning_activation_journal
            real_save, real_load = journal.save, journal.load

            def failing_save(activation_id, fingerprint, journal_state, document):
                if journal_state == "prepared":
                    raise RuntimeError("stopped before the prepared record was written")
                return real_save(activation_id, fingerprint, journal_state, document)

            with patch.object(journal, "save", side_effect=failing_save):
                with self.assertRaisesRegex(RuntimeError, "stopped before"):
                    case.agent.commissioning_activation(request("four", 4))
            early = real_load("four")
            assert early["state"] == "reprofiling"
            # the retry completes the activation ...
            assert case.agent.commissioning_activation(request("four", 4))["state"] == "active"
            assert state() == ("dixell-xjp60d-sections-v1-4", ["active"] * 4 + ["reserve"] * 2)

            # ... while a rollback had read the journal before that
            stale = {"left": 1}

            def early_read(activation_id):
                if activation_id == "four" and stale["left"]:
                    stale["left"] -= 1
                    return early
                return real_load(activation_id)

            with patch.object(journal, "load", side_effect=early_read):
                rolled = case.agent.commissioning_activation(request("four", 4, action="rollback"))

            assert rolled["state"] == "rolled_back"
            assert state() == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
        finally:
            case.tearDown()

    def test_a_rolled_back_interrupted_count_increase_is_not_resumed_by_a_retry(self):
        from unittest.mock import patch
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                return device.profile_version, [
                    t.lifecycle for t in registry.document.targets if t.device_id == device.device_id
                ]

            assert case.agent.commissioning_activation(request("two", 2))["state"] == "active"
            journal = case.agent._commissioning_activation_journal
            real_save = journal.save

            def failing_save(activation_id, fingerprint, journal_state, document):
                if journal_state == "prepared":
                    raise RuntimeError("stopped before the prepared record was written")
                return real_save(activation_id, fingerprint, journal_state, document)

            with patch.object(journal, "save", side_effect=failing_save):
                with self.assertRaisesRegex(RuntimeError, "stopped before"):
                    case.agent.commissioning_activation(request("six", 6))
            assert case.agent.commissioning_activation(request("six", 6, action="rollback"))["state"] == "rolled_back"
            restored = state()
            assert restored == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
            # the record says what happened last, not what an earlier read of it said
            assert journal.load("six")["state"] == "rolled_back"

            # a retry of the rolled-back request is answered from the record and changes nothing
            again = case.agent.commissioning_activation(request("six", 6))
            assert again["state"] == "rolled_back"
            assert state() == restored
        finally:
            case.tearDown()

    def test_a_stop_between_the_count_increase_and_its_journal_can_still_be_rolled_back(self):
        from unittest.mock import patch
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = case.agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                return device.profile_version, [
                    t.lifecycle for t in registry.document.targets if t.device_id == device.device_id
                ]

            assert case.agent.commissioning_activation(request("two", 2))["state"] == "active"
            journal = case.agent._commissioning_activation_journal
            real_save = journal.save

            def failing_save(activation_id, fingerprint, journal_state, document):
                if journal_state == "prepared":
                    raise RuntimeError("stopped before the prepared record was written")
                return real_save(activation_id, fingerprint, journal_state, document)

            with patch.object(journal, "save", side_effect=failing_save):
                with self.assertRaisesRegex(RuntimeError, "stopped before"):
                    case.agent.commissioning_activation(request("six", 6))
            # the registry already holds the higher count; the new inputs are candidates, not polled
            assert state() == ("dixell-xjp60d-sections-v1-6", ["active"] * 2 + ["discovery_only"] * 4)
            # ... and the earlier count was recorded before that change
            recorded = journal.load("six")
            assert recorded["state"] == "reprofiling"
            assert recorded["reprofile"] == {
                "from": "dixell-xjp60d-sections-v1-2", "to": "dixell-xjp60d-sections-v1-6",
            }

            rolled = case.agent.commissioning_activation(request("six", 6, action="rollback"))
            assert rolled["state"] == "rolled_back"
            assert state() == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)

            # a retry after the same stop completes the activation and still knows the earlier count
            with patch.object(journal, "save", side_effect=failing_save):
                with self.assertRaisesRegex(RuntimeError, "stopped before"):
                    case.agent.commissioning_activation(request("six-again", 6))
            done = case.agent.commissioning_activation(request("six-again", 6))
            assert done["state"] == "active" and state() == ("dixell-xjp60d-sections-v1-6", ["active"] * 6)
            assert journal.load("six-again")["reprofile"]["from"] == "dixell-xjp60d-sections-v1-2"
            assert case.agent.commissioning_activation(request("six-again", 6, action="rollback"))["state"] == "rolled_back"
            assert state() == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
        finally:
            case.tearDown()

    def test_activation_still_refuses_another_family_or_a_lower_count_at_an_enrolled_address(self):
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            four = CommissioningActivationRequest("k-four", "activate", "edge-01", "rs485-kk1",
                "/dev/serial/by-id/usb-kk1", 7, "dixell-xjp60d-sections-4", "dixell-xjp60d-sections-v1-4")
            assert case.agent.commissioning_activation(four)["state"] == "active"
            lower = CommissioningActivationRequest("k-two", "activate", "edge-01", "rs485-kk1",
                "/dev/serial/by-id/usb-kk1", 7, "dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2")
            with self.assertRaisesRegex(ValueError, "conflicts with acquisition registry"):
                case.agent.commissioning_activation(lower)
            registry = case.agent._registry_snapshot()
            device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
            assert device.profile_version == "dixell-xjp60d-sections-v1-4"
        finally:
            case.tearDown()

    def test_more_probes_are_refused_for_a_paused_instrument_at_the_same_address(self):
        from commissioning_activation import CommissioningActivationRequest
        from test_dual_bus_main import CommissioningActivationRuntimeTests

        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            agent = case.agent

            def request(activation_id, count):
                return CommissioningActivationRequest(
                    activation_id, "activate", "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            first = agent.commissioning_activation(request("k120", 2))
            paused = agent.update_registry(
                {"expected_revision": first["registry_revision"], "reason": "К.120 re-addressed at the cabinet",
                 "devices": [{"device_id": first["device_id"], "lifecycle": "disabled"}]},
                actor="operator:test",
            )
            # another controller now answers at 7: it is neither «К.120 with more probes» nor К.120 again
            with self.assertRaisesRegex(ValueError, "Overlapping"):
                agent.validate_section_claim("rs485-kk1", 7, "dixell-xjp60d-sections-v1-6")
            for activation_id, count in (("k116-six", 6), ("k116-two", 2)):
                with self.assertRaisesRegex(ValueError, "paused section instrument"):
                    agent.commissioning_activation(request(activation_id, count))
            registry = agent._registry_snapshot()
            device = next(d for d in registry.document.devices if d.device_id == first["device_id"])
            assert registry.revision == paused["revision"]
            assert (device.lifecycle, device.profile_version) == ("disabled", "dixell-xjp60d-sections-v1-2")
        finally:
            case.tearDown()

    def test_a_retry_right_after_the_rollback_releases_the_locks_finds_it_rolled_back(self):
        """Codex P2 on PR #2245: the rollback's outcome is recorded before the operation locks are released."""
        from unittest.mock import patch
        from test_dual_bus_main import CommissioningActivationRuntimeTests
        from commissioning_activation import CommissioningActivationRequest
        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            agent = case.agent

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 7,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            def state():
                registry = agent._registry_snapshot()
                device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 7)
                return device.profile_version, [
                    t.lifecycle for t in registry.document.targets if t.device_id == device.device_id
                ]

            assert agent.commissioning_activation(request("two", 2))["state"] == "active"
            journal = agent._commissioning_activation_journal
            real_save = journal.save

            def failing_save(activation_id, fingerprint, journal_state, document):
                if journal_state == "prepared":
                    raise RuntimeError("stopped before the prepared record was written")
                return real_save(activation_id, fingerprint, journal_state, document)

            with patch.object(journal, "save", side_effect=failing_save):
                with self.assertRaisesRegex(RuntimeError, "stopped before"):
                    agent.commissioning_activation(request("four", 4))
            assert journal.load("four")["state"] == "reprofiling"

            # the scheduler is reconciled after the rollback released its locks; a retry of the same request
            # arrives exactly then
            retries = []
            real_reconcile = agent.scheduler.reconcile

            def reconcile_with_a_retry(snapshot):
                real_reconcile(snapshot)
                if not retries:
                    retries.append(agent.commissioning_activation(request("four", 4)))

            with patch.object(agent.scheduler, "reconcile", side_effect=reconcile_with_a_retry):
                rolled = agent.commissioning_activation(request("four", 4, action="rollback"))

            assert rolled["state"] == "rolled_back"
            assert retries and retries[0]["state"] == "rolled_back"
            # nothing was reactivated behind the rollback's back, and the record says so
            assert state() == ("dixell-xjp60d-sections-v1-2", ["active"] * 2 + ["reserve"] * 4)
            assert journal.load("four")["state"] == "rolled_back"
        finally:
            case.tearDown()

    # ---------------------------------------------------------------- #2265: a controller with no probe yet

    def _preflight_agent(self, answers):
        import threading
        from contextlib import nullcontext
        from types import SimpleNamespace
        from dual_bus_main import DualBusAdaptiveRegistryDeviceAgent
        from modbus_rtu import ModbusTimeoutError

        agent = object.__new__(DualBusAdaptiveRegistryDeviceAgent)
        agent.settings = SimpleNamespace(node_id="edge-01", xjp60d_scale=0.1)
        agent.rs485_topology = SimpleNamespace(explicit=False, bindings=(SimpleNamespace(bus_id="rs485-test"),))
        agent._bus_operation_lock = threading.Lock()
        agent._assert_unique_physical_bus = lambda bus_id: None
        calls = []

        def read(unit, address):
            calls.append((unit, address))
            if unit not in answers:
                raise ModbusTimeoutError("no reply")
            return answers[unit] if address == 256 else 0x1100

        agent.modbus_client = SimpleNamespace(read_holding_register=read, instrumentation_scope=lambda **kw: nullcontext())
        agent.xjp60d_reader = XJP60DReader(agent.modbus_client)
        agent.le01mp_reader = agent.embraco_reader = None
        return agent, calls

    def test_preflight_without_probes_requires_six_answers_but_no_valid_reading(self):
        import time
        from commissioning_preflight import PROFILES, PreflightExecutionError

        profile = PROFILES["dixell-xjp60d-sections-0"]
        assert profile.profile_version == "dixell-xjp60d-sections-v1-0"
        assert any("No probe is attached" in warning for warning in profile.warnings)
        missing_probe = 0x7FFF  # what an XJP60D returns for an input without a probe in the reserve test
        agent, calls = self._preflight_agent({unit: missing_probe for unit in range(13, 19)})
        observations = agent.preflight_read_profile(profile, bus_id="rs485-test", unit_id=13,
                                                    deadline_monotonic=time.monotonic() + 5)
        assert [item.key for item in observations] == [f"section-{n:02d}" for n in range(1, 7)]
        assert sorted({unit for unit, _ in calls}) == list(range(13, 19))
        assert all(address in (256, 257) for _, address in calls)

        # one silent address: the controller is not there as declared
        agent, _ = self._preflight_agent({unit: missing_probe for unit in range(13, 18)})
        with self.assertRaises(PreflightExecutionError) as refused:
            agent.preflight_read_profile(profile, bus_id="rs485-test", unit_id=13,
                                         deadline_monotonic=time.monotonic() + 5)
        assert refused.exception.code != "section_sensor_unavailable"

    def test_controller_without_probes_is_registered_with_no_polling_target(self):
        from commissioning_activation import CommissioningActivationRequest
        from test_dual_bus_main import CommissioningActivationRuntimeTests

        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            agent = case.agent
            request = CommissioningActivationRequest(
                "k117-no-probes", "activate", "edge-01", "rs485-kk1",
                "/dev/serial/by-id/usb-kk1", 13, "dixell-xjp60d-sections-0", "dixell-xjp60d-sections-v1-0",
            )
            before = len(agent._registry_snapshot().eligible_targets())
            result = agent.commissioning_activation(request)
            assert result["state"] == "active" and result["target_ids"] == []
            assert result["telemetry_equipment_id"] == "XJP60D-S:rs485-kk1:13"
            registry = agent._registry_snapshot()
            device = next(d for d in registry.document.devices if d.bus_id == "rs485-kk1" and d.unit_id == 13)
            targets = [t for t in registry.document.targets if t.device_id == device.device_id]
            assert device.lifecycle == "active" and device.profile_version == "dixell-xjp60d-sections-v1-0"
            assert [t.lifecycle for t in targets] == ["reserve"] * 6
            assert len(registry.eligible_targets()) == before
            row = next(r for r in agent.registry_configuration()["devices"] if r["device_id"] == device.device_id)
            assert row["poll_eligible_targets"] == 0 and row["inventory_targets"] == 6
            # repeating the same request changes nothing
            assert agent.commissioning_activation(request) == result

            # the six addresses are reserved: a neighbouring block that overlaps is refused
            with self.assertRaisesRegex(ValueError, "Overlapping"):
                agent.validate_section_claim("rs485-kk1", 16, "dixell-xjp60d-sections-v1-2")

            # rollback takes the controller back out of the registry's active set
            rolled = agent.commissioning_activation(CommissioningActivationRequest(
                "k117-no-probes", "rollback", "edge-01", "rs485-kk1",
                "/dev/serial/by-id/usb-kk1", 13, "dixell-xjp60d-sections-0", "dixell-xjp60d-sections-v1-0",
            ))
            assert rolled["state"] == "rolled_back"
            device = next(d for d in agent._registry_snapshot().document.devices if d.device_id == device.device_id)
            assert device.lifecycle != "active"
        finally:
            case.tearDown()

    def test_a_controller_registered_without_probes_gets_its_first_probes_in_place(self):
        """#2265 + #2236: 0 → 2 probes keeps the instrument and its identifiers; only the new probes are polled."""
        from commissioning_activation import CommissioningActivationRequest
        from test_dual_bus_main import CommissioningActivationRuntimeTests

        case = CommissioningActivationRuntimeTests()
        case.setUp()
        try:
            case._allow_activation_adapter()
            agent = case.agent

            def request(activation_id, count, action="activate"):
                return CommissioningActivationRequest(
                    activation_id, action, "edge-01", "rs485-kk1", "/dev/serial/by-id/usb-kk1", 13,
                    f"dixell-xjp60d-sections-{count}", f"dixell-xjp60d-sections-v1-{count}",
                )

            empty = agent.commissioning_activation(request("k117-none", 0))
            assert empty["state"] == "active" and empty["target_ids"] == []
            before = [t for t in agent._registry_snapshot().document.targets if t.device_id == empty["device_id"]]

            probes = agent.commissioning_activation(request("k117-two", 2))
            assert probes["state"] == "active" and probes["device_id"] == empty["device_id"]
            assert probes["telemetry_equipment_id"] == empty["telemetry_equipment_id"] == "XJP60D-S:rs485-kk1:13"
            registry = agent._registry_snapshot()
            after = [t for t in registry.document.targets if t.device_id == empty["device_id"]]
            assert [t.telemetry_channel_id for t in after] == [t.telemetry_channel_id for t in before]
            assert [t.lifecycle for t in after] == ["active"] * 2 + ["reserve"] * 4

            # the rollback returns it to «no probes», nothing polled
            assert agent.commissioning_activation(request("k117-two", 2, action="rollback"))["state"] == "rolled_back"
            device = next(d for d in agent._registry_snapshot().document.devices if d.device_id == empty["device_id"])
            targets = [t for t in agent._registry_snapshot().document.targets if t.device_id == empty["device_id"]]
            assert device.profile_version == "dixell-xjp60d-sections-v1-0"
            assert [t.lifecycle for t in targets] == ["reserve"] * 6
        finally:
            case.tearDown()


if __name__ == "__main__":
    unittest.main()
