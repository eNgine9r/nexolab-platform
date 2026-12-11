from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator


EquipmentHealthStatus = Literal["normal", "warning", "alarm", "offline"]
EquipmentLifecycleStatus = Literal["active", "maintenance", "retired"]
SensorSide = Literal["front", "rear"]
DEFAULT_SENSOR_SLOT_CAPACITY = 48


class RefrigerationEquipmentCreate(BaseModel):
    code: Annotated[str, Field(min_length=1, max_length=128)]
    name: Annotated[str, Field(min_length=1, max_length=255)]
    location: Annotated[str, Field(min_length=1, max_length=255)]
    laboratory: Annotated[str | None, Field(max_length=128)] = None
    zone: Annotated[str | None, Field(max_length=128)] = None
    climate_chamber_id: Annotated[str | None, Field(max_length=36)] = None
    node_id: Annotated[str | None, Field(max_length=64)] = None
    equipment_type: Annotated[str, Field(min_length=1, max_length=128)] = "Холодильна вітрина"
    manufacturer: Annotated[str, Field(min_length=1, max_length=128)]
    model: Annotated[str, Field(min_length=1, max_length=128)]
    serial_number: Annotated[str, Field(min_length=1, max_length=128)]
    temperature_class: Annotated[str, Field(min_length=1, max_length=128)]
    installed_at: date | None = None
    serviced_at: date | None = None
    lifecycle_status: EquipmentLifecycleStatus = "active"
    total_sensors: Annotated[int, Field(ge=1, le=48)] = DEFAULT_SENSOR_SLOT_CAPACITY

    @field_validator(
        "code",
        "name",
        "location",
        "equipment_type",
        "manufacturer",
        "model",
        "serial_number",
        "temperature_class",
    )
    @classmethod
    def normalize_text(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("value must not be blank")
        return normalized

    @field_validator("laboratory", "zone", "climate_chamber_id", "node_id")
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split())
        return normalized or None

    @field_validator("total_sensors", mode="before")
    @classmethod
    def normalize_sensor_slot_capacity(cls, value: object) -> object:
        if value in (None, "", 0, "0"):
            return DEFAULT_SENSOR_SLOT_CAPACITY
        return value

    @model_validator(mode="after")
    def validate_location_hierarchy(self) -> "RefrigerationEquipmentCreate":
        if self.zone is not None and self.laboratory is None:
            raise ValueError("laboratory is required when zone is selected")
        return self


class RefrigerationEquipmentUpdate(RefrigerationEquipmentCreate):
    """Complete, idempotent replacement of editable equipment passport fields."""


class RefrigerationEquipmentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    code: str
    name: str
    location: str
    laboratory: str | None
    zone: str | None
    climate_chamber_id: str | None
    node_id: str | None
    equipment_type: str
    manufacturer: str
    model: str
    serial_number: str
    temperature_class: str
    installed_at: date | None
    serviced_at: date | None
    lifecycle_status: EquipmentLifecycleStatus
    status: EquipmentHealthStatus
    average_temperature_c: float
    min_temperature_c: float
    max_temperature_c: float
    online_sensors: int
    assigned_sensors: int | None = None
    sensor_summary_valid_until: datetime | None = None
    total_sensors: int
    active_alarms: int
    last_seen_at: datetime | None
    # #2239: UTC end of the operator-declared «Поза роботою» window; null when not declared.
    out_of_service_until: datetime | None = None
    version: int
    created_at: datetime
    updated_at: datetime


class EquipmentOutOfServiceUpdate(BaseModel):
    """#2239: declare or end the «Поза роботою» window of one cabinet.

    `until` is the timezone-aware end of the window; null ends the mode at once.
    """

    model_config = ConfigDict(extra="forbid")

    until: AwareDatetime | None


class RefrigerationEquipmentListResponse(BaseModel):
    items: list[RefrigerationEquipmentResponse]


class RefrigerationControllerBindingWrite(BaseModel):
    node_id: Annotated[str, Field(min_length=1, max_length=64)]
    controller_family: Literal["embraco"] = "embraco"
    controller_equipment_id: Annotated[str, Field(min_length=1, max_length=128)]
    unit_id: Annotated[int, Field(ge=1, le=247)]
    profile_version: Annotated[str, Field(min_length=1, max_length=64)]

    @field_validator("node_id", "controller_equipment_id", "profile_version")
    @classmethod
    def normalize_controller_binding_text(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("value must not be blank")
        return normalized

    @model_validator(mode="after")
    def validate_controller_identity(self) -> "RefrigerationControllerBindingWrite":
        expected = f"EMBRACO-{self.unit_id}"
        if self.controller_equipment_id != expected:
            raise ValueError(f"controller_equipment_id must be {expected}")
        if self.profile_version != "embraco-sync-fc03-v1.00.04":
            raise ValueError("unsupported Embraco controller profile")
        return self


class RefrigerationControllerBindingResponse(BaseModel):
    id: str
    equipment_id: str
    node_id: str
    controller_family: Literal["embraco"]
    controller_equipment_id: str
    unit_id: int
    profile_version: str
    bound_at: datetime
    verified_from_telemetry: bool


class RefrigerationControllerSummaryResponse(BaseModel):
    equipment_id: str
    controller_family: Literal["embraco"]
    controller_equipment_id: str
    unit_id: int
    profile_version: str
    control_state: int | None
    compressor_speed_rpm: float | None
    last_seen_at: datetime | None


class RefrigerationControllerSummaryListResponse(BaseModel):
    items: list[RefrigerationControllerSummaryResponse]


class EquipmentNodeOptionResponse(BaseModel):
    node_id: str
    display_name: str
    state: str
    last_seen_at: datetime | None


class EquipmentNodeOptionsResponse(BaseModel):
    items: list[EquipmentNodeOptionResponse]


class SensorPlacementPayload(BaseModel):
    sensor_id: Annotated[str, Field(min_length=1, max_length=128)]
    x: Annotated[float, Field(ge=0.0, le=1.0)]
    y: Annotated[float, Field(ge=0.0, le=1.0)]

    @field_validator("sensor_id")
    @classmethod
    def normalize_sensor_id(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("sensor_id must not be blank")
        return normalized


MARKER_SIZE_MIN = 50
MARKER_SIZE_MAX = 150
MARKER_SIZE_STEP = 5
MARKER_SIZE_DEFAULT = 100
MARKER_SIZE_OVERRIDES_MAX = 120


def _marker_size(value: int) -> int:
    if not MARKER_SIZE_MIN <= value <= MARKER_SIZE_MAX or value % MARKER_SIZE_STEP:
        raise ValueError(
            f"marker size is {MARKER_SIZE_MIN}–{MARKER_SIZE_MAX} % in steps of {MARKER_SIZE_STEP} %"
        )
    return value


class LayoutDisplaySettings(BaseModel):
    """#2274 (Smart Layout SL-02/SL-03): how a scheme draws its markers. Presentation only."""

    model_config = ConfigDict(extra="forbid")

    marker_mode: Literal["compact"] = "compact"
    marker_size_percent: int = MARKER_SIZE_DEFAULT
    marker_size_overrides: dict[str, int] = Field(default_factory=dict)

    @field_validator("marker_size_percent")
    @classmethod
    def validate_size(cls, value: int) -> int:
        return _marker_size(value)

    @field_validator("marker_size_overrides")
    @classmethod
    def validate_overrides(cls, value: dict[str, int]) -> dict[str, int]:
        if len(value) > MARKER_SIZE_OVERRIDES_MAX:
            raise ValueError(f"at most {MARKER_SIZE_OVERRIDES_MAX} individual marker sizes")
        normalized: dict[str, int] = {}
        for sensor_id, size in value.items():
            key = sensor_id.strip()
            if not key or len(key) > 128:
                raise ValueError("an individual marker size needs a sensor id of 1–128 characters")
            normalized[key] = _marker_size(size)
        return normalized


def display_settings_response(stored: dict[str, Any] | None) -> "LayoutDisplaySettings":
    """Stored settings, or the defaults for a scheme saved before #2274."""
    if not stored:
        return LayoutDisplaySettings()
    try:
        return LayoutDisplaySettings.model_validate(stored)
    except ValueError:
        return LayoutDisplaySettings()


class LayoutDraftWrite(BaseModel):
    image_id: str | None = Field(default=None, max_length=36)
    placements: list[SensorPlacementPayload]
    # absent: keep the stored settings, so an older client never resets them (#2274)
    display: LayoutDisplaySettings | None = None


class PublishLayoutRequest(BaseModel):
    actor_id: str = Field(min_length=1, max_length=128)

    @field_validator("actor_id")
    @classmethod
    def normalize_actor_id(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("actor_id must not be blank")
        return normalized


class EquipmentImageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    equipment_id: str
    original_filename: str
    media_type: str
    size_bytes: int
    width_px: int
    height_px: int
    checksum_sha256: str
    object_etag: str | None
    created_by: str
    created_at: datetime
    retired_by: str | None = None
    retired_at: datetime | None = None
    content_url: str


class EquipmentImageListResponse(BaseModel):
    items: list[EquipmentImageResponse]


class LayoutDraftResponse(BaseModel):
    id: str
    equipment_id: str
    version: int
    image: EquipmentImageResponse | None
    placements: list[SensorPlacementPayload]
    display: LayoutDisplaySettings = Field(default_factory=LayoutDisplaySettings)
    created_at: datetime
    updated_at: datetime


class LayoutRevisionResponse(BaseModel):
    id: str
    equipment_id: str
    revision: int
    source_draft_version: int
    image: EquipmentImageResponse
    placements: list[SensorPlacementPayload]
    display: LayoutDisplaySettings = Field(default_factory=LayoutDisplaySettings)
    published_by: str
    published_at: datetime


class LayoutHistoryResponse(BaseModel):
    items: list[LayoutRevisionResponse]


class LayoutMutationResponse(BaseModel):
    draft: LayoutDraftResponse
    published: LayoutRevisionResponse | None = None


class SensorBindingWrite(BaseModel):
    channel_id: Annotated[str, Field(min_length=1, max_length=128)]
    label: Annotated[str, Field(min_length=1, max_length=128)]
    side: SensorSide
    shelf: Annotated[int, Field(ge=1, le=4)]
    position: Annotated[int, Field(ge=1, le=6)]

    @field_validator("channel_id", "label")
    @classmethod
    def normalize_binding_text(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("value must not be blank")
        return normalized


class SensorBindingConfigurationItem(SensorBindingWrite):
    slot_key: Annotated[str, Field(min_length=1, max_length=128)]
    x: Annotated[float, Field(ge=0.0, le=1.0)]
    y: Annotated[float, Field(ge=0.0, le=1.0)]

    @field_validator("slot_key")
    @classmethod
    def normalize_slot_key(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not normalized:
            raise ValueError("slot_key must not be blank")
        return normalized


class SensorConfigurationWrite(BaseModel):
    expected_draft_version: Annotated[int, Field(ge=1)]
    bindings: Annotated[list[SensorBindingConfigurationItem], Field(max_length=48)]
    # absent: keep the stored marker display settings (#2274)
    display: LayoutDisplaySettings | None = None

    @model_validator(mode="after")
    def validate_unique_bindings(self) -> "SensorConfigurationWrite":
        slot_keys = [item.slot_key for item in self.bindings]
        channel_ids = [item.channel_id for item in self.bindings]
        if len(slot_keys) != len(set(slot_keys)):
            raise ValueError("sensor configuration contains duplicate slot keys")
        if len(channel_ids) != len(set(channel_ids)):
            raise ValueError("sensor configuration contains duplicate channel ids")
        return self


class SensorBindingResponse(BaseModel):
    id: str
    equipment_id: str
    node_id: str
    channel_id: str
    slot_key: str
    label: str
    side: SensorSide
    shelf: int
    position: int
    version: int
    bound_by: str
    bound_at: datetime
    unbound_by: str | None
    unbound_at: datetime | None


class SensorBindingListResponse(BaseModel):
    items: list[SensorBindingResponse]


class SensorBindingMutationResponse(BaseModel):
    equipment: RefrigerationEquipmentResponse
    binding: SensorBindingResponse | None
    draft: LayoutDraftResponse


class SensorConfigurationMutationResponse(BaseModel):
    equipment: RefrigerationEquipmentResponse
    bindings: list[SensorBindingResponse]
    draft: LayoutDraftResponse


class AvailableSensorResponse(BaseModel):
    channel_id: str
    metric: str
    unit: str
    latest_value: float | None
    quality: str
    captured_at: datetime
    is_bound: bool
    bound_equipment_id: str | None = None
    bound_slot_key: str | None = None
    display_name: str | None = None


class AvailableSensorListResponse(BaseModel):
    node_id: str
    items: list[AvailableSensorResponse]


class ApiErrorDetail(BaseModel):
    code: str
    message: str
    expected_version: int | None = None
    actual_version: int | None = None
    issues: list[str] | None = None


class ApiErrorResponse(BaseModel):
    detail: ApiErrorDetail
