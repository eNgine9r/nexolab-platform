from copy import deepcopy

import pytest

from app.sessions.commissioned_profiles import profile_candidates


BUS = "commissioning-0123456789abcdef"
NODE = "test-edge"


def registry(family="xjp60d", bus=BUS, unit_id=11, count=6, identity="11"):
    if family == "xjp60d":
        device = f"xjp60d-sections:{bus}:{identity}"
        version = f"dixell-xjp60d-sections-v1-{count}"
        prefix, kind, function = "xjp60d-sections", "channel", 3
        rows = [
            (f"{identity}-S0{i}", f"section-0{i}", "temperature.probe", "degC", [256, 257])
            for i in range(1, 7)
        ]
    elif family == "sdm120":
        device = f"sdm120-{bus}-{unit_id}"
        version = "eastron-sdm120m-fc04-v1"
        prefix, kind, function = "sdm120", "metric", 4
        rows = [
            (f"{unit_id}-{key.replace('_', '-')}", key, metric, unit, [addr, addr + 1])
            for key, metric, unit, addr in (
                ("voltage", "electrical.voltage", "V", 0),
                ("current", "electrical.current", "A", 6),
                ("active_power", "electrical.power.active", "W", 12),
                ("apparent_power", "electrical.power.apparent", "VA", 18),
                ("reactive_power", "electrical.power.reactive", "var", 24),
                ("power_factor", "electrical.power_factor", "ratio", 30),
                ("frequency", "electrical.frequency", "Hz", 70),
                ("import_active_energy", "electrical.energy.active", "kWh", 72),
            )
        ]
    else:
        device = f"waveshare-8ai-{bus}-{unit_id}"
        version = "waveshare-modbus-rtu-analog-input-8ch-b-v3-readonly-v1"
        prefix, kind, function = "waveshare_8ai", "channel", 4
        rows = [
            (f"{unit_id}-ai-{i}", f"ai-{i}", "analog.input", "raw", [i - 1])
            for i in range(1, 9)
        ]
    return {
        "schema_version": 2,
        "revision": 8,
        "buses": [{"bus_id": bus, "protocol": "modbus_rtu", "read_only": True}],
        "devices": [{
            "device_id": device, "device_family": family, "profile_version": version,
            "bus_id": bus, "unit_id": unit_id, "lifecycle": "active",
        }],
        "targets": [
            {
                "target_id": f"{prefix}:{bus}:{suffix}", "device_id": device,
                "telemetry_channel_id": f"{bus}:{suffix}", "kind": kind,
                "key": key, "metric": metric, "unit": unit, "function": function,
                "addresses": addresses, "profile_version": version,
                "lifecycle": "active", "poll_eligible": True,
            }
            for suffix, key, metric, unit, addresses in rows
        ],
    }


@pytest.mark.parametrize("count", range(7))
def test_only_attached_sections_keep_original_identity_after_readdressing(count):
    # Even if an unattached target incorrectly claims eligibility, the profile
    # limits the attached count. Physical addresses move independently of IDs.
    snapshot = registry(unit_id=32, count=count, identity="11.2")
    before = deepcopy(snapshot)
    candidates = profile_candidates(snapshot, NODE)
    assert snapshot == before
    assert len(candidates) == count
    for index, item in enumerate(candidates, start=1):
        assert (item.bus_id, item.unit_id) == (BUS, 32)
        assert item.profile_id == f"dixell-xjp60d-sections-{count}"
        assert item.source == item.spec.device_type == "dixell-xjp60d-sections"
        assert item.spec.identity == (
            NODE, f"XJP60D-S:{BUS}:11.2", f"{BUS}:11.2-S0{index}", "temperature.probe"
        )
        assert item.spec.register_key == f"section-0{index}"
        assert item.spec.register_address == 256
        assert item.spec.unit == "degC"


@pytest.mark.parametrize("family", ["sdm120", "waveshare_8ai"])
def test_fc04_metadata_and_units(family):
    snapshot = registry(family)
    candidates = profile_candidates(snapshot, NODE)
    assert len(candidates) == 8
    for index, (item, target) in enumerate(zip(candidates, snapshot["targets"]), start=1):
        assert item.spec.identity == (
            NODE,
            f"SDM120M:{BUS}:11" if family == "sdm120" else f"WAVESHARE-8AI:{BUS}:11",
            target["telemetry_channel_id"],
            target["metric"],
        )
        assert item.spec.profile_version == target["profile_version"]
        assert item.spec.register_key == target["key"]
        assert item.spec.register_address == target["addresses"][0]
        assert item.spec.unit == target["unit"]
        assert item.spec.device_type == item.source
        if family == "sdm120":
            assert item.profile_id == item.source == "eastron-sdm120m"
            assert item.input_number is None
        else:
            assert item.profile_id == "waveshare-8ai-b-v3"
            assert item.source == "waveshare-analog-input-8ch-b-v3"
            assert item.input_number == index
            assert item.spec.unit == "raw"


@pytest.mark.parametrize("collection,field,value", [
    ("buses", "protocol", "modbus_tcp"), ("buses", "read_only", 1),
    ("devices", "unit_id", True), ("devices", "unit_id", 243),
    ("devices", "lifecycle", "retired"), ("devices", "device_family", "legacy"),
    ("devices", "profile_version", "dixell-xjp60d-sections-v1-7"),
    ("targets", "poll_eligible", 1), ("targets", "lifecycle", "reserve"),
    ("targets", "lifecycle", "disabled"), ("targets", "kind", "metric"),
    ("targets", "key", "section-02"), ("targets", "profile_version", "unknown"),
    ("targets", "target_id", "alias"), ("targets", "telemetry_channel_id", "106-03"),
    ("targets", "device_id", "other"), ("targets", "metric", "unknown"),
    ("targets", "unit", "C"), ("targets", "function", 3.0),
    ("targets", "function", 4), ("targets", "addresses", [256, 257.0]),
    ("targets", "addresses", [256]), ("targets", "addresses", [256, 258]),
])
def test_requires_exact_eligible_read_only_registry_identity(collection, field, value):
    snapshot = registry()
    snapshot["targets"] = snapshot["targets"][:1]
    snapshot[collection][0][field] = value
    assert profile_candidates(snapshot, NODE) == ()


@pytest.mark.parametrize("family", ["sdm120", "waveshare_8ai"])
def test_reject_unscoped_wrong_profile_and_invalid_fc04_rows(family):
    assert profile_candidates(registry(family, bus="rs485-main"), NODE) == ()
    snapshot = registry(family)
    target = snapshot["targets"][0]
    target["addresses"][0] = False  # False compares equal to address zero in Python.
    snapshot["targets"][1]["function"] = 3
    snapshot["targets"][2]["unit"] = "mV"
    snapshot["targets"][3]["key"] = "unknown"
    snapshot["targets"][4]["metric"] = "temperature.probe"
    assert len(profile_candidates(snapshot, NODE)) == 3
    for row in snapshot["devices"] + snapshot["targets"]:
        row["profile_version"] = "future-version"
    assert profile_candidates(snapshot, NODE) == ()


@pytest.mark.parametrize("patch", [
    {"schema_version": 2.0}, {"revision": True}, {"revision": 0},
    {"node_id": "other-edge"}, {"targets": None}, {"buses": [{}]},
])
def test_malformed_or_cross_node_snapshot_is_rejected(patch):
    with pytest.raises(ValueError):
        profile_candidates(registry() | patch, NODE)


@pytest.mark.parametrize("collection", ["buses", "devices", "targets"])
def test_duplicate_registry_ids_are_rejected(collection):
    snapshot = registry()
    snapshot[collection].append(snapshot[collection][0].copy())
    with pytest.raises(ValueError, match="ambiguous"):
        profile_candidates(snapshot, NODE)


def test_duplicate_telemetry_channel_is_rejected_even_with_a_unique_target_id():
    snapshot = registry()
    snapshot["targets"].append(dict(snapshot["targets"][0], target_id="alias"))
    with pytest.raises(ValueError, match="Ambiguous telemetry"):
        profile_candidates(snapshot, NODE)


def test_same_unit_on_another_bus_is_distinct_but_section_reserve_is_occupied():
    snapshot = registry(count=1)
    other = registry(bus="commissioning-ffffffffffffffff", count=1)
    for key in ("buses", "devices", "targets"):
        snapshot[key].extend(other[key])
    candidates = profile_candidates(snapshot, NODE)
    assert len(candidates) == 2
    assert candidates[0].spec.identity != candidates[1].spec.identity
    snapshot["devices"].extend(registry("sdm120", unit_id=16)["devices"])
    with pytest.raises(ValueError, match="Ambiguous Modbus"):
        profile_candidates(snapshot, NODE)
