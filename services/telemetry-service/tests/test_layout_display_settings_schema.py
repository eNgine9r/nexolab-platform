"""#2274 (Smart Layout SL-02/SL-03): validation and defaults of a scheme's marker display settings."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.refrigeration.schemas import (
    LayoutDisplaySettings,
    LayoutDraftWrite,
    SensorConfigurationWrite,
    display_settings_response,
)


@pytest.mark.parametrize("size", [50, 55, 75, 100, 125, 145, 150])
def test_marker_size_accepts_50_to_150_in_steps_of_5(size: int) -> None:
    assert LayoutDisplaySettings(marker_size_percent=size).marker_size_percent == size


@pytest.mark.parametrize("size", [0, 45, 49, 51, 99, 151, 155, 1000, -100])
def test_marker_size_outside_the_range_or_step_is_refused(size: int) -> None:
    with pytest.raises(ValidationError):
        LayoutDisplaySettings(marker_size_percent=size)


def test_individual_sizes_follow_the_same_rule_and_are_bounded() -> None:
    settings = LayoutDisplaySettings(marker_size_overrides={" sensor-1 ": 120})
    assert settings.marker_size_overrides == {"sensor-1": 120}
    with pytest.raises(ValidationError):
        LayoutDisplaySettings(marker_size_overrides={"sensor-1": 160})
    with pytest.raises(ValidationError):
        LayoutDisplaySettings(marker_size_overrides={"  ": 100})
    with pytest.raises(ValidationError):
        LayoutDisplaySettings(marker_size_overrides={f"s-{index}": 100 for index in range(121)})


def test_only_the_compact_mode_and_known_fields_are_accepted() -> None:
    with pytest.raises(ValidationError):
        LayoutDisplaySettings(marker_mode="large")
    with pytest.raises(ValidationError):
        LayoutDisplaySettings.model_validate({"marker_size_percent": 100, "image_zoom": 150})


def test_a_scheme_saved_before_the_setting_reads_as_the_defaults() -> None:
    defaults = display_settings_response(None)
    assert (defaults.marker_mode, defaults.marker_size_percent, defaults.marker_size_overrides) == ("compact", 100, {})
    assert display_settings_response({}).marker_size_percent == 100
    # a damaged stored value never breaks the scheme; it falls back to the defaults
    assert display_settings_response({"marker_size_percent": 7}).marker_size_percent == 100
    assert display_settings_response({"marker_size_percent": 85}).marker_size_percent == 85


def test_writes_without_display_keep_the_stored_settings() -> None:
    assert LayoutDraftWrite(image_id=None, placements=[]).display is None
    assert SensorConfigurationWrite(expected_draft_version=1, bindings=[]).display is None
    write = LayoutDraftWrite.model_validate({"placements": [], "display": {"marker_size_percent": 65}})
    assert write.display is not None and write.display.marker_size_percent == 65
