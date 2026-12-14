from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any, Literal, Self
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    ModelWrapValidatorHandler,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic.json_schema import SkipJsonSchema

from app.sessions.domain import SessionState


DOOR_PROGRAM_KEY = "iso23953_door_program"


def _editable_metadata(value: dict[str, Any]) -> dict[str, Any]:
    if DOOR_PROGRAM_KEY in value:
        raise ValueError("use the versioned door_program patch for this field")
    return value


EditableMetadata = Annotated[dict[str, Any], AfterValidator(_editable_metadata)]


class DoorProgramReview(BaseModel):
    """Passive kiosk review data. Saving it never schedules a test or starts a timer."""

    model_config = ConfigDict(extra="forbid", strict=True)

    debug_10x: bool
    start_local: str = Field(
        pattern=r"^(?:20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2})?$",
        description="Empty or an unambiguous Europe/Kyiv wall time in YYYY-MM-DDTHH:mm.",
    )
    light_delay_minutes: int | None = Field(ge=0, le=72 * 60 + 59)

    @field_validator("start_local")
    @classmethod
    def validate_wall_time(cls, value: str) -> str:
        if not value:
            return value
        try:
            local = datetime.fromisoformat(value).replace(tzinfo=ZoneInfo("Europe/Kyiv"))
        except ZoneInfoNotFoundError as error:
            raise ValueError("Europe/Kyiv time zone data is unavailable") from error
        # ZoneInfo gives the two adjacent offsets for both clock gaps and repeated minutes.
        if local.utcoffset() != local.replace(fold=1).utcoffset():
            raise ValueError("start_local must identify a unique Europe/Kyiv minute")
        return value

    @model_validator(mode="after")
    def require_active_option(self) -> Self:
        if not self.debug_10x and not self.start_local and self.light_delay_minutes is None:
            raise ValueError("omit review when all options are disabled")
        return self


class DoorProgram(BaseModel):
    """A pre-test plan only. No commands or automatic scheduling."""

    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)

    mode: Literal["MT", "LT"]
    door_count: int = Field(ge=1, le=5)
    test_duration_hours: int = Field(ge=1, le=168)
    door_open_time_sec: float = Field(ge=0, le=60, multiple_of=0.1)
    door_close_time_sec: float = Field(ge=0, le=60, multiple_of=0.1)
    # Optional in the patch and OpenAPI, but explicit null is not a programme option.
    review: DoorProgramReview | SkipJsonSchema[None] = Field(default_factory=lambda: None)

    @field_validator("review")
    @classmethod
    def require_review_object(cls, value: DoorProgramReview | None) -> DoorProgramReview:
        if value is None:
            raise ValueError("omit review or supply all review fields")
        return value

    @field_validator("door_open_time_sec", "door_close_time_sec")
    @classmethod
    def exact_tenths(cls, value: float) -> float:
        # The floating-point multiple_of check alone admits near-multiples.
        if round(value, 1) != value:
            raise ValueError("travel times must use tenths of a second")
        return value


def _persisted_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


class SessionCreate(BaseModel):
    session_number: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=256)
    test_object: str = Field(min_length=1, max_length=256)
    node_id: str = Field(default="edge-01", min_length=1, max_length=128)
    customer: str | None = Field(default=None, max_length=256)
    model: str | None = Field(default=None, max_length=128)
    serial_number: str | None = Field(default=None, max_length=128)
    standard: str | None = Field(default=None, max_length=256)
    method: str | None = Field(default=None, max_length=256)
    operator_id: str | None = Field(default=None, max_length=128)
    responsible_engineer_id: str | None = Field(default=None, max_length=128)
    metadata_payload: EditableMetadata = Field(default_factory=dict)
    actor_id: str = Field(min_length=1, max_length=128)
    actor_source: str = Field(default="dashboard", min_length=1, max_length=64)
    occurred_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    reason: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="before")
    @classmethod
    def reject_program_at_creation(cls, data: Any) -> Any:
        if isinstance(data, dict) and ("door_program" in data or DOOR_PROGRAM_KEY in data):
            raise ValueError("save the door programme after creating the session")
        return data

    @field_validator(
        "session_number",
        "title",
        "test_object",
        "node_id",
        "actor_id",
        "actor_source",
    )
    @classmethod
    def normalize_required_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("value must not be blank")
        return normalized

    @field_validator(
        "reason",
        "customer",
        "model",
        "serial_number",
        "standard",
        "method",
        "operator_id",
        "responsible_engineer_id",
    )
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None

    @field_validator("occurred_at")
    @classmethod
    def require_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("occurred_at must be timezone-aware")
        return value


class SessionPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=256)
    customer: str | None = Field(default=None, max_length=256)
    test_object: str | None = Field(default=None, min_length=1, max_length=256)
    model: str | None = Field(default=None, max_length=128)
    serial_number: str | None = Field(default=None, max_length=128)
    standard: str | None = Field(default=None, max_length=256)
    method: str | None = Field(default=None, max_length=256)
    operator_id: str | None = Field(default=None, max_length=128)
    responsible_engineer_id: str | None = Field(default=None, max_length=128)
    metadata_payload: EditableMetadata = Field(default_factory=dict)
    door_program: DoorProgram | None = None
    expected_lock_version: int | None = Field(default=None, strict=True, ge=1)

    @model_validator(mode="wrap")
    @classmethod
    def validate_patch(cls, data: Any, handler: ModelWrapValidatorHandler[Self]) -> Self:
        try:
            return handler(data)
        except ValidationError as error:
            if not isinstance(data, dict) or "door_program" not in data:
                raise
            # FastAPI echoes invalid inputs. An overflowing JSON number (1e999)
            # would make that error response itself fail JSON serialization.
            raise ValidationError.from_exception_data(
                cls.__name__, error.errors(include_input=False)
            ) from None

    @model_validator(mode="after")
    def require_versioned_program_patch(self) -> Self:
        # An explicit null clears the programme. Omitting it leaves the programme alone.
        fields = {"door_program", "expected_lock_version"}
        if self.model_fields_set & fields and (
            self.model_fields_set != fields or self.expected_lock_version is None
        ):
            raise ValueError("send only door_program and its expected_lock_version together")
        return self

    @field_validator(
        "title",
        "customer",
        "test_object",
        "model",
        "serial_number",
        "standard",
        "method",
        "operator_id",
        "responsible_engineer_id",
    )
    @classmethod
    def normalize_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None


class SessionTransitionRequest(BaseModel):
    actor_id: str = Field(min_length=1, max_length=128)
    actor_source: str = Field(default="dashboard", min_length=1, max_length=64)
    occurred_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    # #1930: set by the API from the submitted occurred_at, which is replaced by the server time
    client_occurred_at: datetime | None = None
    reason: str | None = Field(default=None, max_length=2000)

    @field_validator("actor_id", "actor_source")
    @classmethod
    def normalize_required_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("value must not be blank")
        return normalized

    @field_validator("reason")
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None

    @field_validator("occurred_at")
    @classmethod
    def require_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("occurred_at must be timezone-aware")
        return value


class SessionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    organization_id: str
    session_number: str
    node_id: str
    state: SessionState
    title: str
    customer: str | None
    test_object: str
    model: str | None
    serial_number: str | None
    standard: str | None
    method: str | None
    operator_id: str | None
    responsible_engineer_id: str | None
    metadata_payload: dict[str, Any]
    current_stage_id: str | None
    active_config_snapshot_id: str | None
    active_limit_version: int | None
    lock_version: int
    prepared_at: datetime | None
    started_at: datetime | None
    paused_at: datetime | None
    completed_at: datetime | None
    cancelled_at: datetime | None
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @field_validator(
        "prepared_at",
        "started_at",
        "paused_at",
        "completed_at",
        "cancelled_at",
        "archived_at",
        "created_at",
        "updated_at",
        mode="before",
    )
    @classmethod
    def normalize_persisted_timestamps(
        cls,
        value: datetime | None,
    ) -> datetime | None:
        return _persisted_utc(value)


class SessionEventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    session_id: str
    event_type: str
    previous_state: SessionState | None
    next_state: SessionState | None
    actor_id: str
    actor_source: str
    reason: str | None
    payload: dict[str, Any]
    idempotency_key: str
    occurred_at: datetime
    inserted_at: datetime

    @field_validator("occurred_at", "inserted_at", mode="before")
    @classmethod
    def normalize_persisted_timestamps(cls, value: datetime) -> datetime:
        normalized = _persisted_utc(value)
        assert normalized is not None
        return normalized


class SessionPage(BaseModel):
    items: list[SessionRead]
    count: int
    limit: int
    offset: int
    next_offset: int | None


class SessionTransitionResponse(BaseModel):
    session: SessionRead
    event: SessionEventRead
    replayed: bool


class SessionEventsPage(BaseModel):
    items: list[SessionEventRead]
    count: int
    limit: int
    offset: int
    next_offset: int | None
