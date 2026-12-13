import {
  COMMISSIONING_CONNECTION_FAILED,
  COMMISSIONING_INVALID_RESPONSE,
  commissioningErrorText,
} from "./commissioning-operator-copy";

export type CommissioningLifecycle =
  | "draft"
  | "ready_for_preflight"
  | "verified"
  | "pending_activation"
  | "active"
  | "activation_failed"
  | "rolled_back"
  | "blocked"
  | "unsupported"
  | "cancelled";

export type SupportedDeviceProfile = {
  id: string;
  version: string;
  deviceFamily: string;
  deviceClass: string;
  manufacturer: string;
  models: string[];
  displayName: string;
  transportKind: "modbus_rtu";
  capabilityStatus: "repository_supported" | "repository_supported_hardware_evidenced";
  evidenceNote: string;
  readOnly: true;
  activationSupported: boolean;
};

export type CommissioningConnectionOwnership = "production_bus" | "available_commissioning";

export type CommissioningConnectionSerial = {
  baudrate: number;
  parity: "N" | "E" | "O";
  stopbits: 1 | 2;
  timeoutSeconds: number;
  retries: number;
};

export type CommissioningConnection = {
  busId: string;
  stableTransportIdentifier: string;
  ownership: CommissioningConnectionOwnership;
  present: boolean;
  availableForPreflight: boolean;
  availableForIsolatedSearch?: boolean;
  availableForReadSearch?: boolean;
  serial: CommissioningConnectionSerial | null;
};

export type CommissioningConnectionInventory = {
  schemaVersion: 1;
  nodeId: string;
  connections: CommissioningConnection[];
};

export type CommissioningSession = {
  displayName?: string | null;
  id: string;
  lifecycle: CommissioningLifecycle;
  deviceClass: string;
  manufacturer: string;
  model: string;
  profileId: string | null;
  profileVersion: string | null;
  transportKind: string | null;
  nodeId: string | null;
  busId: string | null;
  stableTransportIdentifier: string | null;
  unitId: number | null;
  ipAddress: string | null;
  targetEquipmentKey: string | null;
  blockedReason: string | null;
  unsupportedReason: string | null;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  /** Identity reported by the Device Agent at activation; the address alone no longer names it (#2261). */
  telemetryEquipmentId?: string | null;
};

export type CommissioningSessionWrite = {
  displayName?: string | null;
  deviceClass: string;
  manufacturer: string;
  model: string;
  profileId: string | null;
  nodeId: string | null;
  busId: string | null;
  stableTransportIdentifier: string | null;
  unitId: number | null;
  ipAddress: string | null;
  targetEquipmentKey: string | null;
};

export type CommissioningSessionPatch = Partial<CommissioningSessionWrite>;

export type CommissioningPreflightEvidenceLevel =
  "hardware_verified" | "partially_verified" | "unsupported" | "unverified";

export type CommissioningPreflightCheck = {
  key: string;
  state: "passed" | "failed";
  detail: string;
};

export type CommissioningPreflightObservation = {
  key: string;
  quality: string;
  semantic: string | null;
};

export type CommissioningPreflightEvidence = {
  schemaVersion: 1;
  result: "passed" | "failed";
  code: string;
  evidenceLevel: CommissioningPreflightEvidenceLevel;
  nodeId: string;
  busId: string;
  stableTransportIdentifier: string;
  unitId: number;
  profileId: string;
  profileVersion: string;
  readMethod: "modbus_rtu_fc03" | "modbus_rtu_fc04" | "modbus_rtu_fc03_fc04";
  functionCodes: [3] | [4] | [3, 4];
  checks: CommissioningPreflightCheck[];
  observations: CommissioningPreflightObservation[];
  warnings: string[];
  durationMs: number;
  modbusWrites: "none";
  hardwareWrites: "none";
};

export type CommissioningPreflightAttempt = {
  id: string;
  sessionId: string;
  sessionVersion: number;
  state: "running" | "completed";
  result: "passed" | "failed" | null;
  code: string | null;
  evidenceLevel: CommissioningPreflightEvidenceLevel | null;
  evidence: CommissioningPreflightEvidence | null;
  actorSubject: string;
  startedAt: string;
  completedAt: string | null;
};

export type CommissioningActivationPlan = {
  schemaVersion: 1;
  sessionId: string;
  sessionVersion: number;
  preflightAttemptId: string;
  preflightCompletedAt: string;
  preflightEvidenceLevel: CommissioningPreflightEvidenceLevel;
  deviceClass: string;
  manufacturer: string;
  model: string;
  profileId: string;
  profileVersion: string;
  deviceFamily: string;
  nodeId: string;
  busId: string;
  stableTransportIdentifier: string;
  unitId: number;
  targetEquipmentKey: string | null;
  telemetrySource: string;
  telemetryEquipmentId: string;
  pollingMode: "read_only_fc03" | "read_only_fc04" | "read_only_fc03_fc04";
  bindingKind: "refrigeration_controller" | "commissioning_target" | "standalone_instrument";
  warnings: string[];
  willNotPerform: string[];
};

export type CommissioningActivationAttempt = {
  id: string;
  sessionId: string;
  preflightAttemptId: string;
  sessionVersion: number;
  state: "pending_activation" | "active" | "activation_failed" | "rolled_back" | "recovery_required";
  plan: CommissioningActivationPlan;
  evidence: Record<string, unknown> | null;
  actorSubject: string;
  startedAt: string;
  completedAt: string | null;
};

export function createCommissioningIdempotencyKey(source?: {
  randomUUID?: () => string;
  getRandomValues?: (bytes: Uint8Array) => Uint8Array;
}): string {
  let random: string | undefined;
  try {
    random = source ? source.randomUUID?.() : globalThis.crypto?.randomUUID?.();
  } catch {
    random = undefined;
  }
  const bytes = new Uint8Array(16);
  if (!random && source?.getRandomValues) {
    random = Array.from(source.getRandomValues(bytes), hexadecimalByte).join("");
  } else if (!random && globalThis.crypto?.getRandomValues) {
    random = Array.from(globalThis.crypto.getRandomValues(bytes), hexadecimalByte).join("");
  }
  random ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `commissioning-${random}`;
}

export type AddressSearchInput = {
  profileId?: string;
  profileVersion?: string;
  nodeId: string;
  busId: string;
  stableTransportIdentifier: string;
  unitId: number;
};

export type AddressSearchResult = {
  state: "completed" | "failed" | "cancelled" | "timed_out";
  candidates: number[];
  exceptionAddresses: number[];
  errorCode: string | null;
};

export interface CommissioningRepository {
  searchAddress?(input: AddressSearchInput, signal: AbortSignal): Promise<AddressSearchResult>;
  listProfiles(signal?: AbortSignal): Promise<SupportedDeviceProfile[]>;
  listConnections(signal?: AbortSignal): Promise<CommissioningConnectionInventory>;
  getProfile(profileId: string, signal?: AbortSignal): Promise<SupportedDeviceProfile>;
  listSessions(signal?: AbortSignal): Promise<CommissioningSession[]>;
  getSession(sessionId: string, signal?: AbortSignal): Promise<CommissioningSession>;
  createSession(input: CommissioningSessionWrite, idempotencyKey: string): Promise<CommissioningSession>;
  updateSession(
    sessionId: string,
    input: CommissioningSessionPatch,
    expectedVersion: number,
  ): Promise<CommissioningSession>;
  cancelSession(sessionId: string, expectedVersion: number): Promise<CommissioningSession>;
  getLatestPreflight(sessionId: string, signal?: AbortSignal): Promise<CommissioningPreflightAttempt>;
  runPreflight(
    sessionId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<CommissioningPreflightAttempt>;
  getActivationPlan(sessionId: string, signal?: AbortSignal): Promise<CommissioningActivationPlan>;
  getLatestActivation(sessionId: string, signal?: AbortSignal): Promise<CommissioningActivationAttempt>;
  runActivation(
    sessionId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<CommissioningActivationAttempt>;
}

export class CommissioningRepositoryError extends Error {
  constructor(
    /** The operator text (#2192); never the server's own sentence. */
    message: string,
    readonly code: string,
    readonly status: number | null = null,
    /** The server's own sentence, for diagnostics only. */
    readonly technical: string | null = null,
  ) {
    super(message);
    this.name = "CommissioningRepositoryError";
  }
}

export class HttpCommissioningRepository implements CommissioningRepository {
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { apiBaseUrl: string; fetchImpl?: typeof fetch }) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
  }

  async listProfiles(signal?: AbortSignal): Promise<SupportedDeviceProfile[]> {
    const value = record(await this.request("/api/v1/equipment/commissioning/profiles", { signal }));
    if (!value || !Array.isArray(value.items)) throw invalidResponse();
    return value.items.map(parseProfile);
  }

  async listConnections(signal?: AbortSignal): Promise<CommissioningConnectionInventory> {
    return parseConnectionInventory(
      await this.request("/api/v1/equipment/commissioning/connections", { signal, cache: "no-store" }),
    );
  }

  async searchAddress(input: AddressSearchInput, signal: AbortSignal): Promise<AddressSearchResult> {
    const payload = {
      node_id: input.nodeId,
      bus_id: input.busId,
      stable_transport_identifier: input.stableTransportIdentifier,
      unit_id: input.unitId,
      profile_id: input.profileId ?? "dixell-xjp60d",
      profile_version: input.profileVersion ?? "dixell-xjp60d-fc03-v1",
      read_only_confirmed: true,
    };
    const transport = new AbortController();
    const abort = () => transport.abort();
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) transport.abort();
    const timer = setTimeout(abort, 6000);
    let item: Record<string, unknown> | null;
    try {
      item = record(
        await this.request("/api/v1/equipment/commissioning/address-search", {
          method: "POST",
          signal: transport.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    if (
      !item ||
      Object.entries(payload).some(([key, value]) => key !== "read_only_confirmed" && item[key] !== value) ||
      item.schema_version !== 1 ||
      item.total !== 1 ||
      ![0, 1].includes(Number(item.attempted)) ||
      typeof item.attempted !== "number" ||
      !["completed", "failed", "cancelled", "timed_out"].includes(String(item.state)) ||
      item.modbus_writes !== "none" ||
      item.hardware_writes !== "none" ||
      !Array.isArray(item.candidates) ||
      item.candidates.length > 1 ||
      !Array.isArray(item.exception_addresses) ||
      item.exception_addresses.length > 1 ||
      [...item.candidates, ...item.exception_addresses].some((id) => id !== input.unitId) ||
      ((item.candidates.length > 0 || item.exception_addresses.length > 0) &&
        (item.state !== "completed" || item.attempted !== 1)) ||
      (item.candidates.length > 0 && item.exception_addresses.length > 0) ||
      (item.state === "completed" && (item.attempted !== 1 || item.error_code !== null)) ||
      !(item.error_code === null || typeof item.error_code === "string")
    )
      throw invalidResponse();
    return {
      state: item.state as AddressSearchResult["state"],
      candidates: item.candidates as number[],
      exceptionAddresses: item.exception_addresses as number[],
      errorCode: item.error_code as string | null,
    };
  }

  async getProfile(profileId: string, signal?: AbortSignal): Promise<SupportedDeviceProfile> {
    return parseProfile(
      await this.request(`/api/v1/equipment/commissioning/profiles/${encodeURIComponent(profileId)}`, {
        signal,
      }),
    );
  }

  async listSessions(signal?: AbortSignal): Promise<CommissioningSession[]> {
    const value = record(await this.request("/api/v1/equipment/commissioning/sessions", { signal }));
    if (!value || !Array.isArray(value.items)) throw invalidResponse();
    return value.items.map(parseSession);
  }

  async getSession(sessionId: string, signal?: AbortSignal): Promise<CommissioningSession> {
    return parseSession(
      await this.request(`/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}`, {
        signal,
      }),
    );
  }

  async createSession(
    input: CommissioningSessionWrite,
    idempotencyKey: string,
  ): Promise<CommissioningSession> {
    return parseSession(
      await this.request("/api/v1/equipment/commissioning/sessions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
          "X-Audit-Reason": "Create operator commissioning draft",
        },
        body: JSON.stringify(writePayload(input)),
      }),
    );
  }

  async updateSession(
    sessionId: string,
    input: CommissioningSessionPatch,
    expectedVersion: number,
  ): Promise<CommissioningSession> {
    return parseSession(
      await this.request(`/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "If-Match": etag(expectedVersion),
          "X-Audit-Reason": "Update operator commissioning draft",
        },
        body: JSON.stringify(writePayload(input)),
      }),
    );
  }

  async cancelSession(sessionId: string, expectedVersion: number): Promise<CommissioningSession> {
    return parseSession(
      await this.request(`/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}/cancel`, {
        method: "POST",
        headers: {
          "If-Match": etag(expectedVersion),
          "X-Audit-Reason": "Cancel operator commissioning draft",
        },
      }),
    );
  }

  async getLatestPreflight(sessionId: string, signal?: AbortSignal): Promise<CommissioningPreflightAttempt> {
    return parsePreflightAttempt(
      await this.request(
        `/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}/preflight`,
        { signal },
      ),
    );
  }

  async runPreflight(
    sessionId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<CommissioningPreflightAttempt> {
    return parsePreflightAttempt(
      await this.request(
        `/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}/preflight`,
        {
          method: "POST",
          headers: {
            "If-Match": etag(expectedVersion),
            "Idempotency-Key": idempotencyKey,
            "X-Audit-Reason": "Run bounded read-only commissioning preflight",
          },
        },
      ),
    );
  }

  async getActivationPlan(sessionId: string, signal?: AbortSignal): Promise<CommissioningActivationPlan> {
    return parseActivationPlan(
      await this.request(
        `/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}/activation-plan`,
        { signal },
      ),
    );
  }

  async getLatestActivation(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<CommissioningActivationAttempt> {
    return parseActivationAttempt(
      await this.request(
        `/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}/activation`,
        { signal },
      ),
    );
  }

  async runActivation(
    sessionId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<CommissioningActivationAttempt> {
    return parseActivationAttempt(
      await this.request(
        `/api/v1/equipment/commissioning/sessions/${encodeURIComponent(sessionId)}/activation`,
        {
          method: "POST",
          headers: {
            "If-Match": etag(expectedVersion),
            "Idempotency-Key": idempotencyKey,
            "X-Audit-Reason": "Activate verified read-only commissioning monitoring",
          },
        },
      ),
    );
  }

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
        ...init,
        credentials: init.credentials ?? "same-origin",
        headers: { Accept: "application/json", ...init.headers },
      });
    } catch {
      throw new CommissioningRepositoryError(COMMISSIONING_CONNECTION_FAILED, "request_failed");
    }
    const payload = await readJson(response);
    if (!response.ok) {
      const detail = record(record(payload)?.detail);
      const code = typeof detail?.code === "string" ? detail.code : "request_failed";
      throw new CommissioningRepositoryError(
        commissioningErrorText(code, response.status),
        code,
        response.status,
        typeof detail?.message === "string" ? detail.message : null,
      );
    }
    return payload;
  }
}

function etag(version: number): string {
  return `W/"commissioning-session-v${version}"`;
}

function hexadecimalByte(value: number): string {
  return value.toString(16).padStart(2, "0");
}

function writePayload(input: CommissioningSessionPatch): Record<string, unknown> {
  const mapping: Record<keyof CommissioningSessionWrite, string> = {
    displayName: "display_name",
    deviceClass: "device_class",
    manufacturer: "manufacturer",
    model: "model",
    profileId: "profile_id",
    nodeId: "node_id",
    busId: "bus_id",
    stableTransportIdentifier: "stable_transport_identifier",
    unitId: "unit_id",
    ipAddress: "ip_address",
    targetEquipmentKey: "target_equipment_key",
  };
  return Object.fromEntries(
    (Object.keys(mapping) as (keyof CommissioningSessionWrite)[])
      .filter((key) => Object.prototype.hasOwnProperty.call(input, key))
      .map((key) => [mapping[key], input[key]]),
  );
}

function parseProfile(value: unknown): SupportedDeviceProfile {
  const item = record(value);
  if (
    !item ||
    typeof item.id !== "string" ||
    typeof item.version !== "string" ||
    typeof item.device_family !== "string" ||
    typeof item.device_class !== "string" ||
    typeof item.manufacturer !== "string" ||
    !Array.isArray(item.models) ||
    !item.models.every((model) => typeof model === "string") ||
    typeof item.display_name !== "string" ||
    item.transport_kind !== "modbus_rtu" ||
    (item.capability_status !== "repository_supported" &&
      item.capability_status !== "repository_supported_hardware_evidenced") ||
    typeof item.evidence_note !== "string" ||
    item.read_only !== true ||
    typeof item.activation_supported !== "boolean"
  ) {
    throw invalidResponse();
  }
  return {
    id: item.id,
    version: item.version,
    deviceFamily: item.device_family,
    deviceClass: item.device_class,
    manufacturer: item.manufacturer,
    models: item.models as string[],
    displayName: item.display_name,
    transportKind: "modbus_rtu",
    capabilityStatus: item.capability_status,
    evidenceNote: item.evidence_note,
    readOnly: true,
    activationSupported: item.activation_supported,
  };
}

function parseConnectionInventory(value: unknown): CommissioningConnectionInventory {
  const item = record(value);
  if (
    !item ||
    item.schema_version !== 1 ||
    typeof item.node_id !== "string" ||
    item.node_id.length === 0 ||
    !Array.isArray(item.connections)
  )
    throw invalidResponse();
  return {
    schemaVersion: 1,
    nodeId: item.node_id,
    connections: item.connections.map(parseConnection),
  };
}

function parseConnection(value: unknown): CommissioningConnection {
  const item = record(value);
  const serial = item ? record(item.serial) : null;
  if (
    !item ||
    typeof item.bus_id !== "string" ||
    item.bus_id.length === 0 ||
    typeof item.stable_transport_identifier !== "string" ||
    !item.stable_transport_identifier.startsWith("/dev/serial/by-id/") ||
    !["production_bus", "available_commissioning"].includes(String(item.ownership)) ||
    typeof item.present !== "boolean" ||
    typeof item.available_for_preflight !== "boolean" ||
    (item.available_for_read_search !== undefined &&
      (typeof item.available_for_read_search !== "boolean" ||
        (item.available_for_read_search && !item.present))) ||
    (item.available_for_isolated_search !== undefined &&
      typeof item.available_for_isolated_search !== "boolean") ||
    (item.available_for_isolated_search === true &&
      (item.ownership !== "available_commissioning" || item.present !== true)) ||
    (item.serial !== null &&
      (!serial ||
        typeof serial.baudrate !== "number" ||
        !Number.isInteger(serial.baudrate) ||
        serial.baudrate <= 0 ||
        !["N", "E", "O"].includes(String(serial.parity)) ||
        typeof serial.stopbits !== "number" ||
        ![1, 2].includes(serial.stopbits) ||
        typeof serial.timeout_seconds !== "number" ||
        !Number.isFinite(serial.timeout_seconds) ||
        serial.timeout_seconds <= 0 ||
        typeof serial.retries !== "number" ||
        !Number.isInteger(serial.retries) ||
        serial.retries < 0))
  )
    throw invalidResponse();
  if (
    item.ownership === "available_commissioning" &&
    (!item.bus_id.startsWith("commissioning-") || item.serial !== null)
  )
    throw invalidResponse();
  return {
    busId: item.bus_id,
    stableTransportIdentifier: item.stable_transport_identifier,
    ownership: item.ownership as CommissioningConnectionOwnership,
    present: item.present,
    availableForPreflight: item.available_for_preflight,
    availableForReadSearch: item.available_for_read_search === true,
    ...(typeof item.available_for_isolated_search === "boolean"
      ? { availableForIsolatedSearch: item.available_for_isolated_search }
      : {}),
    serial:
      serial === null
        ? null
        : {
            baudrate: serial.baudrate as number,
            parity: serial.parity as "N" | "E" | "O",
            stopbits: serial.stopbits as 1 | 2,
            timeoutSeconds: serial.timeout_seconds as number,
            retries: serial.retries as number,
          },
  };
}

function parseSession(value: unknown): CommissioningSession {
  const item = record(value);
  const lifecycle = item?.lifecycle;
  if (
    !item ||
    typeof item.id !== "string" ||
    ![
      "draft",
      "ready_for_preflight",
      "verified",
      "pending_activation",
      "active",
      "activation_failed",
      "rolled_back",
      "blocked",
      "unsupported",
      "cancelled",
    ].includes(String(lifecycle)) ||
    typeof item.device_class !== "string" ||
    typeof item.manufacturer !== "string" ||
    typeof item.model !== "string" ||
    typeof item.version !== "number" ||
    typeof item.created_by !== "string" ||
    typeof item.updated_by !== "string" ||
    typeof item.created_at !== "string" ||
    typeof item.updated_at !== "string"
  ) {
    throw invalidResponse();
  }
  return {
    id: item.id,
    lifecycle: lifecycle as CommissioningLifecycle,
    displayName: item.display_name === undefined ? null : nullableString(item.display_name),
    deviceClass: item.device_class,
    manufacturer: item.manufacturer,
    model: item.model,
    profileId: nullableString(item.profile_id),
    profileVersion: nullableString(item.profile_version),
    transportKind: nullableString(item.transport_kind),
    nodeId: nullableString(item.node_id),
    busId: nullableString(item.bus_id),
    stableTransportIdentifier: nullableString(item.stable_transport_identifier),
    unitId: item.unit_id === null ? null : number(item.unit_id),
    ipAddress: nullableString(item.ip_address),
    targetEquipmentKey: nullableString(item.target_equipment_key),
    blockedReason: nullableString(item.blocked_reason),
    unsupportedReason: nullableString(item.unsupported_reason),
    version: item.version,
    createdBy: item.created_by,
    updatedBy: item.updated_by,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
    cancelledAt: nullableString(item.cancelled_at),
    telemetryEquipmentId:
      typeof item.telemetry_equipment_id === "string" && item.telemetry_equipment_id
        ? item.telemetry_equipment_id
        : null,
  };
}

function parsePreflightAttempt(value: unknown): CommissioningPreflightAttempt {
  const item = record(value);
  if (
    !item ||
    typeof item.id !== "string" ||
    typeof item.session_id !== "string" ||
    typeof item.session_version !== "number" ||
    !["running", "completed"].includes(String(item.state)) ||
    (item.result !== null && !["passed", "failed"].includes(String(item.result))) ||
    typeof item.actor_subject !== "string" ||
    typeof item.started_at !== "string"
  ) {
    throw invalidResponse();
  }
  const evidence = item.evidence === null ? null : parsePreflightEvidence(item.evidence);
  return {
    id: item.id,
    sessionId: item.session_id,
    sessionVersion: item.session_version,
    state: item.state as "running" | "completed",
    result: item.result as "passed" | "failed" | null,
    code: nullableString(item.code),
    evidenceLevel: nullableEvidenceLevel(item.evidence_level),
    evidence,
    actorSubject: item.actor_subject,
    startedAt: item.started_at,
    completedAt: nullableString(item.completed_at),
  };
}

function parsePreflightEvidence(value: unknown): CommissioningPreflightEvidence {
  const item = record(value);
  const checks = item?.checks;
  const observations = item?.observations;
  if (
    !item ||
    item.schema_version !== 1 ||
    !["passed", "failed"].includes(String(item.result)) ||
    typeof item.code !== "string" ||
    !evidenceLevel(item.evidence_level) ||
    typeof item.node_id !== "string" ||
    item.node_id.length === 0 ||
    typeof item.bus_id !== "string" ||
    item.bus_id.length === 0 ||
    typeof item.stable_transport_identifier !== "string" ||
    typeof item.unit_id !== "number" ||
    typeof item.profile_id !== "string" ||
    typeof item.profile_version !== "string" ||
    item.read_method !==
      (item.profile_id === "waveshare-8ai-b-v3" &&
      item.profile_version === "waveshare-modbus-rtu-analog-input-8ch-b-v3-readonly-v1"
        ? "modbus_rtu_fc03_fc04"
        : item.profile_id === "eastron-sdm120m" && item.profile_version === "eastron-sdm120m-fc04-v1"
          ? "modbus_rtu_fc04"
          : "modbus_rtu_fc03") ||
    !Array.isArray(item.function_codes) ||
    (item.read_method === "modbus_rtu_fc03_fc04"
      ? item.function_codes.length !== 2 || item.function_codes[0] !== 3 || item.function_codes[1] !== 4
      : item.function_codes.length !== 1 ||
        item.function_codes[0] !== (item.read_method === "modbus_rtu_fc04" ? 4 : 3)) ||
    !Array.isArray(checks) ||
    !Array.isArray(observations) ||
    !Array.isArray(item.warnings) ||
    !item.warnings.every((warning) => typeof warning === "string") ||
    typeof item.duration_ms !== "number" ||
    item.modbus_writes !== "none" ||
    item.hardware_writes !== "none"
  ) {
    throw invalidResponse();
  }
  return {
    schemaVersion: 1,
    result: item.result as "passed" | "failed",
    code: item.code,
    evidenceLevel: item.evidence_level as CommissioningPreflightEvidenceLevel,
    nodeId: item.node_id,
    busId: item.bus_id,
    stableTransportIdentifier: item.stable_transport_identifier,
    unitId: item.unit_id,
    profileId: item.profile_id,
    profileVersion: item.profile_version,
    readMethod: item.read_method as "modbus_rtu_fc03" | "modbus_rtu_fc04" | "modbus_rtu_fc03_fc04",
    functionCodes:
      item.read_method === "modbus_rtu_fc03_fc04"
        ? [3, 4]
        : item.read_method === "modbus_rtu_fc04"
          ? [4]
          : [3],
    checks: checks.map(parsePreflightCheck),
    observations: observations.map(parsePreflightObservation),
    warnings: item.warnings as string[],
    durationMs: item.duration_ms,
    modbusWrites: "none",
    hardwareWrites: "none",
  };
}

function parsePreflightCheck(value: unknown): CommissioningPreflightCheck {
  const item = record(value);
  if (
    !item ||
    typeof item.key !== "string" ||
    !["passed", "failed"].includes(String(item.state)) ||
    typeof item.detail !== "string"
  )
    throw invalidResponse();
  return { key: item.key, state: item.state as "passed" | "failed", detail: item.detail };
}

function parsePreflightObservation(value: unknown): CommissioningPreflightObservation {
  const item = record(value);
  if (!item || typeof item.key !== "string" || typeof item.quality !== "string") throw invalidResponse();
  return { key: item.key, quality: item.quality, semantic: nullableString(item.semantic) };
}

function evidenceLevel(value: unknown): value is CommissioningPreflightEvidenceLevel {
  return ["hardware_verified", "partially_verified", "unsupported", "unverified"].includes(String(value));
}

function nullableEvidenceLevel(value: unknown): CommissioningPreflightEvidenceLevel | null {
  if (value === null) return null;
  if (!evidenceLevel(value)) throw invalidResponse();
  return value;
}

function parseActivationPlan(value: unknown): CommissioningActivationPlan {
  const item = record(value);
  if (
    !item ||
    item.schema_version !== 1 ||
    typeof item.session_id !== "string" ||
    typeof item.session_version !== "number" ||
    typeof item.preflight_attempt_id !== "string" ||
    typeof item.preflight_completed_at !== "string" ||
    !evidenceLevel(item.preflight_evidence_level) ||
    typeof item.device_class !== "string" ||
    typeof item.manufacturer !== "string" ||
    typeof item.model !== "string" ||
    typeof item.profile_id !== "string" ||
    typeof item.profile_version !== "string" ||
    typeof item.device_family !== "string" ||
    typeof item.node_id !== "string" ||
    item.node_id.length === 0 ||
    typeof item.bus_id !== "string" ||
    item.bus_id.length === 0 ||
    typeof item.stable_transport_identifier !== "string" ||
    typeof item.unit_id !== "number" ||
    (item.target_equipment_key !== null && typeof item.target_equipment_key !== "string") ||
    typeof item.telemetry_source !== "string" ||
    typeof item.telemetry_equipment_id !== "string" ||
    item.polling_mode !==
      (item.profile_id === "waveshare-8ai-b-v3" &&
      item.profile_version === "waveshare-modbus-rtu-analog-input-8ch-b-v3-readonly-v1"
        ? "read_only_fc03_fc04"
        : item.profile_id === "eastron-sdm120m" && item.profile_version === "eastron-sdm120m-fc04-v1"
          ? "read_only_fc04"
          : "read_only_fc03") ||
    !["refrigeration_controller", "commissioning_target", "standalone_instrument"].includes(
      String(item.binding_kind),
    ) ||
    !stringArray(item.warnings) ||
    !stringArray(item.will_not_perform)
  )
    throw invalidResponse();
  return {
    schemaVersion: 1,
    sessionId: item.session_id,
    sessionVersion: item.session_version,
    preflightAttemptId: item.preflight_attempt_id,
    preflightCompletedAt: item.preflight_completed_at,
    preflightEvidenceLevel: item.preflight_evidence_level as CommissioningPreflightEvidenceLevel,
    deviceClass: item.device_class,
    manufacturer: item.manufacturer,
    model: item.model,
    profileId: item.profile_id,
    profileVersion: item.profile_version,
    deviceFamily: item.device_family,
    nodeId: item.node_id,
    busId: item.bus_id,
    stableTransportIdentifier: item.stable_transport_identifier,
    unitId: item.unit_id,
    targetEquipmentKey: nullableString(item.target_equipment_key),
    telemetrySource: item.telemetry_source,
    telemetryEquipmentId: item.telemetry_equipment_id,
    pollingMode: item.polling_mode as "read_only_fc03" | "read_only_fc04" | "read_only_fc03_fc04",
    bindingKind: item.binding_kind as "refrigeration_controller" | "commissioning_target",
    warnings: item.warnings as string[],
    willNotPerform: item.will_not_perform as string[],
  };
}

function parseActivationAttempt(value: unknown): CommissioningActivationAttempt {
  const item = record(value);
  if (
    !item ||
    typeof item.id !== "string" ||
    typeof item.session_id !== "string" ||
    typeof item.preflight_attempt_id !== "string" ||
    typeof item.session_version !== "number" ||
    !["pending_activation", "active", "activation_failed", "rolled_back", "recovery_required"].includes(
      String(item.state),
    ) ||
    typeof item.actor_subject !== "string" ||
    typeof item.started_at !== "string"
  )
    throw invalidResponse();
  return {
    id: item.id,
    sessionId: item.session_id,
    preflightAttemptId: item.preflight_attempt_id,
    sessionVersion: item.session_version,
    state: item.state as CommissioningActivationAttempt["state"],
    plan: parseActivationPlan(item.plan),
    evidence: item.evidence === null ? null : record(item.evidence),
    actorSubject: item.actor_subject,
    startedAt: item.started_at,
    completedAt: nullableString(item.completed_at),
  };
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nullableString(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw invalidResponse();
  return value;
}

function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalidResponse();
  return value;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function invalidResponse(): CommissioningRepositoryError {
  return new CommissioningRepositoryError(COMMISSIONING_INVALID_RESPONSE, "invalid_response");
}
