import type { RefrigerationEquipment } from "@/data/refrigeration";
import type {
  ChannelNameRepository,
  CommissionedChannel,
  CommissionedSectionController,
} from "@/features/equipment/channel-name-repository";
import { sectionProbeCount } from "@/features/equipment/xjp60d-sections";
import type {
  CommissioningRepository,
  CommissioningSession,
  SupportedDeviceProfile,
} from "@/features/equipment/commissioning-repository";
import type {
  ClimateCatalogRepository,
  ClimateChamber,
  ClimateChamberEquipment,
  MeasurementChannel,
  MeasurementDevice,
  PhysicalSensor,
} from "@/features/refrigeration/climate-catalog-repository";
import type { RefrigerationEquipmentRepository } from "@/features/refrigeration/equipment-repository";

export type EquipmentAssetCategory =
  "refrigeration-equipment" | "temperature-controller" | "energy-meter" | "physical-sensor";

export type EquipmentCalibrationStatus = "not-applicable" | "untracked" | "current" | "due" | "expired";

export type EquipmentRegistryFilters = {
  search: string;
  category: EquipmentAssetCategory | "all";
  chamber: string;
  manufacturer: string;
  status: string;
  calibration: EquipmentCalibrationStatus | "all";
};

export type EquipmentRegistryCommon = {
  key: string;
  id: string;
  category: EquipmentAssetCategory;
  primaryIdentifier: string;
  displayName: string;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  chamberId: string | null;
  chamberLabel: string | null;
  locationLabel: string | null;
  lifecycleStatus: string | null;
  healthStatus: string | null;
  connectionStatus: string | null;
  catalogStatus: string | null;
  calibrationStatus: EquipmentCalibrationStatus;
  statusKeys: string[];
  canonicalHref: string | null;
  searchText: string;
};

export type RefrigerationRegistryAsset = EquipmentRegistryCommon & {
  category: "refrigeration-equipment";
  source: RefrigerationEquipment;
};

export type MeasurementDeviceRegistryAsset = EquipmentRegistryCommon & {
  category: "temperature-controller" | "energy-meter";
  source: MeasurementDevice;
  chamber: ClimateChamber;
};

export type CommissionedControllerRegistryAsset = EquipmentRegistryCommon & {
  category: "temperature-controller";
  source: CommissioningSession;
  commissioningProfile: SupportedDeviceProfile;
  targetEquipment: RefrigerationEquipment;
  chamber: ClimateChamber | null;
};

export type ActiveCommissionedControllerRegistryAsset = EquipmentRegistryCommon & {
  category: "temperature-controller";
  commissionedController: true;
  source: CommissionedChannel[];
  nodeId: string;
  /** Present when the agent's registry lists the controller itself (#2265). */
  section?: CommissionedSectionController;
};

export type CommissionedInputRegistryAsset = EquipmentRegistryCommon & {
  category: "physical-sensor";
  commissionedInput: true;
  source: CommissionedChannel;
  nodeId: string;
};

export type PhysicalSensorRegistryAsset = EquipmentRegistryCommon & {
  category: "physical-sensor";
  source: PhysicalSensor;
  chamber: ClimateChamber;
  channel: MeasurementChannel;
  controller: MeasurementDevice | null;
};

export type EquipmentRegistryAsset =
  | RefrigerationRegistryAsset
  | MeasurementDeviceRegistryAsset
  | CommissionedControllerRegistryAsset
  | ActiveCommissionedControllerRegistryAsset
  | CommissionedInputRegistryAsset
  | PhysicalSensorRegistryAsset;

export type EditableEquipmentRegistryAsset = Exclude<
  EquipmentRegistryAsset,
  ActiveCommissionedControllerRegistryAsset | CommissionedInputRegistryAsset
>;

export type EquipmentRegistryFailure = {
  chamberId: string;
  chamberLabel: string;
  error: string;
};

export type EquipmentRegistryLoadResult = {
  assets: EquipmentRegistryAsset[];
  failures: EquipmentRegistryFailure[];
  commissionedState: "available" | "unavailable";
};

export type EquipmentRegistryLoadProgress = EquipmentRegistryLoadResult & {
  completedChambers: number;
  totalChambers: number;
};

export type EquipmentRegistryOptions = {
  chambers: Array<{ value: string; label: string }>;
  manufacturers: string[];
  statuses: string[];
};

export type EquipmentRegistrySummary = {
  total: number;
  refrigerationEquipment: number;
  measurementDevices: number;
  physicalSensors: number;
  calibrationRisk: number;
  calibrationUntracked: number;
};

export type LoadEquipmentRegistryOptions = {
  equipmentRepository: RefrigerationEquipmentRepository;
  climateCatalogRepository: ClimateCatalogRepository;
  commissioningRepository?: CommissioningRepository | null;
  channelNameRepository?: ChannelNameRepository | null;
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (progress: EquipmentRegistryLoadProgress) => void;
};

const DEFAULT_CONCURRENCY = 4;
const MAX_CONCURRENCY = 8;
const categoryOrder: Record<EquipmentAssetCategory, number> = {
  "refrigeration-equipment": 0,
  "temperature-controller": 1,
  "energy-meter": 2,
  "physical-sensor": 3,
};

export function defaultEquipmentRegistryFilters(): EquipmentRegistryFilters {
  return {
    search: "",
    category: "all",
    chamber: "all",
    manufacturer: "all",
    status: "all",
    calibration: "all",
  };
}

export async function loadEquipmentRegistry({
  equipmentRepository,
  climateCatalogRepository,
  commissioningRepository = null,
  channelNameRepository = null,
  concurrency = DEFAULT_CONCURRENCY,
  signal,
  onProgress,
}: LoadEquipmentRegistryOptions): Promise<EquipmentRegistryLoadResult> {
  throwIfAborted(signal);
  const [refrigerationEquipment, chambers, commissioning, active] = await Promise.all([
    equipmentRepository.list(),
    climateCatalogRepository.listChambers(),
    loadCommissioningInventory(commissioningRepository, signal),
    loadActiveCommissionedChannels(channelNameRepository, signal),
  ]);
  throwIfAborted(signal);

  const sortedChambers = [...chambers].sort(compareChambers);
  const catalogs = new Array<ClimateChamberEquipment | null>(sortedChambers.length).fill(null);
  const failures = new Array<EquipmentRegistryFailure | null>(sortedChambers.length).fill(null);
  const commissioningFailure: EquipmentRegistryFailure | null = commissioning.error
    ? {
        chamberId: "commissioning-inventory",
        chamberLabel: "Комісіоноване обладнання",
        error: commissioning.error,
      }
    : null;
  const commissionedFailure: EquipmentRegistryFailure | null = active.error
    ? { chamberId: "active-dixell", chamberLabel: "Активні Dixell", error: active.error }
    : null;
  const workerCount = Math.min(normalizeConcurrency(concurrency), Math.max(1, sortedChambers.length));
  let nextIndex = 0;
  let completedChambers = 0;

  const publishProgress = () => {
    if (!onProgress || signal?.aborted) return;
    onProgress({
      assets: normalizeEquipmentRegistry(
        refrigerationEquipment,
        sortedChambers,
        catalogs.filter((catalog): catalog is ClimateChamberEquipment => catalog !== null),
        commissioning.sessions,
        commissioning.profiles,
        active.items,
        active.controllers,
        active.nodeId,
      ),
      commissionedState: active.state,
      failures: [
        ...failures.filter((failure): failure is EquipmentRegistryFailure => failure !== null),
        ...(commissioningFailure ? [commissioningFailure] : []),
        ...(commissionedFailure ? [commissionedFailure] : []),
      ],
      completedChambers,
      totalChambers: sortedChambers.length,
    });
  };

  publishProgress();

  async function worker(): Promise<void> {
    while (true) {
      throwIfAborted(signal);
      const index = nextIndex;
      nextIndex += 1;
      if (index >= sortedChambers.length) return;

      const chamber = sortedChambers[index];
      try {
        catalogs[index] = await climateCatalogRepository.getEquipment(chamber.id);
      } catch (error) {
        failures[index] = {
          chamberId: chamber.id,
          chamberLabel: chamberDisplayLabel(chamber),
          error: registryErrorMessage(error),
        };
      }
      completedChambers += 1;
      throwIfAborted(signal);
      publishProgress();
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  throwIfAborted(signal);

  return {
    assets: normalizeEquipmentRegistry(
      refrigerationEquipment,
      sortedChambers,
      catalogs.filter((catalog): catalog is ClimateChamberEquipment => catalog !== null),
      commissioning.sessions,
      commissioning.profiles,
      active.items,
      active.controllers,
      active.nodeId,
    ),
    commissionedState: active.state,
    failures: [
      ...failures.filter((failure): failure is EquipmentRegistryFailure => failure !== null),
      ...(commissioningFailure ? [commissioningFailure] : []),
      ...(commissionedFailure ? [commissionedFailure] : []),
    ],
  };
}

export function normalizeEquipmentRegistry(
  refrigerationEquipment: readonly RefrigerationEquipment[],
  chambers: readonly ClimateChamber[],
  climateCatalogs: readonly ClimateChamberEquipment[],
  commissioningSessions: readonly CommissioningSession[] = [],
  commissioningProfiles: readonly SupportedDeviceProfile[] = [],
  activeChannels: readonly CommissionedChannel[] = [],
  sectionControllers: readonly CommissionedSectionController[] = [],
  activeNodeId: string | null = null,
): EquipmentRegistryAsset[] {
  const chamberById = new Map(chambers.map((chamber) => [chamber.id, chamber] as const));
  const assets: EquipmentRegistryAsset[] = refrigerationEquipment.map((equipment) =>
    normalizeRefrigerationAsset(equipment, chamberById.get(equipment.climateChamberId ?? "") ?? null),
  );

  const equipmentById = new Map(refrigerationEquipment.map((item) => [item.id, item] as const));
  const profileById = new Map(commissioningProfiles.map((profile) => [profile.id, profile] as const));

  for (const catalog of climateCatalogs) {
    const chamber = catalog.climateChamber;
    const deviceById = new Map(
      [...catalog.temperatureControllers, ...catalog.energyMeters].map(
        (device) => [device.id, device] as const,
      ),
    );

    for (const device of catalog.temperatureControllers) {
      assets.push(normalizeDeviceAsset(device, chamber, "temperature-controller"));
    }
    for (const device of catalog.energyMeters) {
      assets.push(normalizeDeviceAsset(device, chamber, "energy-meter"));
    }
    for (const channel of catalog.temperatureChannels) {
      for (const sensor of channel.physicalSensors) {
        assets.push(
          normalizePhysicalSensorAsset(sensor, channel, chamber, deviceById.get(channel.deviceId) ?? null),
        );
      }
    }
  }

  for (const session of commissioningSessions) {
    const profile = session.profileId ? (profileById.get(session.profileId) ?? null) : null;
    const target = session.targetEquipmentKey
      ? (equipmentById.get(session.targetEquipmentKey) ?? null)
      : null;
    if (
      session.lifecycle !== "verified" ||
      session.deviceClass !== "temperature-controller" ||
      !profile ||
      profile.activationSupported ||
      !target
    )
      continue;
    assets.push(
      normalizeCommissionedControllerAsset(
        session,
        profile,
        target,
        chamberById.get(target.climateChamberId ?? "") ?? null,
      ),
    );
  }

  const controllers = new Map<string, CommissionedChannel[]>();
  for (const channel of activeChannels) {
    const key = `${channel.nodeId}/${channel.equipmentId}`;
    controllers.set(key, [...(controllers.get(key) ?? []), channel]);
    assets.push(normalizeCommissionedInput(channel));
  }
  // #2265: one row per controller from the agent's registry, also for a controller without probes.
  if (activeNodeId) {
    for (const controller of sectionControllers) {
      const key = `${activeNodeId}/${controller.equipmentId}`;
      const channels = controllers.get(key) ?? [];
      controllers.delete(key);
      // #2261: the identity reported at activation names the instrument; the address is only a fallback
      // for a session without it, and never matches a session that reports another identity
      const activeSections = commissioningSessions.filter(
        (session) =>
          session.lifecycle === "active" &&
          sectionProbeCount(session.profileId) !== null &&
          session.nodeId === activeNodeId &&
          session.busId === controller.busId,
      );
      const marking = (
        activeSections.find((session) => session.telemetryEquipmentId === controller.equipmentId) ??
        activeSections.find(
          (session) => !session.telemetryEquipmentId && session.unitId === controller.firstAddress,
        )
      )?.displayName?.trim();
      assets.push(normalizeSectionController(controller, channels, activeNodeId, marking || null));
    }
  }
  for (const channels of controllers.values()) assets.push(normalizeActiveController(channels));
  return sortEquipmentRegistry(assets);
}

function normalizeSectionController(
  controller: CommissionedSectionController,
  channels: CommissionedChannel[],
  nodeId: string,
  marking: string | null,
): ActiveCommissionedControllerRegistryAsset {
  const withoutProbes = controller.attachedProbes === 0;
  const label = marking ?? controller.controllerLabel;
  const status = withoutProbes ? "no_probes" : "active";
  return {
    key: `commissioned-controller:${nodeId}:${controller.equipmentId}`,
    id: controller.equipmentId,
    category: "temperature-controller",
    primaryIdentifier: controller.equipmentId,
    displayName: label,
    manufacturer: "Dixell",
    model: "XJP60D",
    serialNumber: null,
    chamberId: null,
    chamberLabel: null,
    locationLabel: `${controller.busId} · адреси ${controller.firstAddress}–${controller.lastAddress}`,
    lifecycleStatus: status,
    healthStatus: null,
    // nothing is polled without probes: no connection state to report, and none is invented
    connectionStatus: null,
    catalogStatus: "active",
    calibrationStatus: "not-applicable",
    statusKeys: [status],
    canonicalHref: null,
    searchText: searchable([
      label,
      controller.controllerLabel,
      controller.equipmentId,
      controller.busId,
      nodeId,
      withoutProbes ? "без датчиків" : null,
      ...channels.map((item) => item.channelId),
    ]),
    source: channels,
    nodeId,
    commissionedController: true,
    section: controller,
  };
}

export function isHistoricalDixellCatalogAsset(asset: EquipmentRegistryAsset): boolean {
  if (isCommissionedInputAsset(asset) || isActiveCommissionedControllerAsset(asset)) return false;
  if (asset.category !== "temperature-controller" && asset.category !== "physical-sensor") return false;
  const device = asset.category === "physical-sensor" ? asset.controller : asset;
  if (!device) return false;
  return /dixell/i.test(device.manufacturer ?? "") || /xjp60d/i.test(device.model ?? "");
}

export function isCommissionedInputAsset(
  asset: EquipmentRegistryAsset,
): asset is CommissionedInputRegistryAsset {
  return "commissionedInput" in asset;
}

export function isActiveCommissionedControllerAsset(
  asset: EquipmentRegistryAsset,
): asset is ActiveCommissionedControllerRegistryAsset {
  return "commissionedController" in asset;
}

export function isCommissionedControllerAsset(
  asset: EquipmentRegistryAsset,
): asset is CommissionedControllerRegistryAsset {
  return "commissioningProfile" in asset;
}

export function sortEquipmentRegistry(assets: readonly EquipmentRegistryAsset[]): EquipmentRegistryAsset[] {
  return [...assets].sort((left, right) => {
    const category = categoryOrder[left.category] - categoryOrder[right.category];
    if (category !== 0) return category;
    const identifier = compareText(left.primaryIdentifier, right.primaryIdentifier);
    return identifier === 0 ? compareText(left.displayName, right.displayName) : identifier;
  });
}

export function filterEquipmentRegistry(
  assets: readonly EquipmentRegistryAsset[],
  filters: EquipmentRegistryFilters,
): EquipmentRegistryAsset[] {
  const search = normalizeSearch(filters.search);
  return sortEquipmentRegistry(
    assets.filter((asset) => {
      return (
        (!search || asset.searchText.includes(search)) &&
        (filters.category === "all" || asset.category === filters.category) &&
        (filters.chamber === "all" || asset.chamberId === filters.chamber) &&
        (filters.manufacturer === "all" || asset.manufacturer === filters.manufacturer) &&
        (filters.status === "all" || asset.statusKeys.includes(filters.status)) &&
        (filters.calibration === "all" || asset.calibrationStatus === filters.calibration)
      );
    }),
  );
}

export function collectEquipmentRegistryOptions(
  assets: readonly EquipmentRegistryAsset[],
): EquipmentRegistryOptions {
  const chamberLabels = new Map<string, string>();
  for (const asset of assets) {
    if (asset.chamberId && asset.chamberLabel) chamberLabels.set(asset.chamberId, asset.chamberLabel);
  }
  return {
    chambers: [...chamberLabels.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => compareText(left.label, right.label)),
    manufacturers: uniqueSorted(assets.map((asset) => asset.manufacturer)),
    statuses: uniqueSorted(assets.flatMap((asset) => asset.statusKeys)),
  };
}

export function summarizeEquipmentRegistry(
  assets: readonly EquipmentRegistryAsset[],
): EquipmentRegistrySummary {
  return {
    total: assets.length,
    refrigerationEquipment: assets.filter((asset) => asset.category === "refrigeration-equipment").length,
    measurementDevices: assets.filter(
      (asset) => asset.category === "temperature-controller" || asset.category === "energy-meter",
    ).length,
    physicalSensors: assets.filter((asset) => asset.category === "physical-sensor").length,
    calibrationRisk: assets.filter(
      (asset) => asset.calibrationStatus === "due" || asset.calibrationStatus === "expired",
    ).length,
    calibrationUntracked: assets.filter((asset) => asset.calibrationStatus === "untracked").length,
  };
}

export function isEquipmentRegistryAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function chamberDisplayLabel(chamber: ClimateChamber): string {
  return `${chamber.code} · ${chamber.name}`;
}

async function loadActiveCommissionedChannels(
  repository: ChannelNameRepository | null,
  signal: AbortSignal | undefined,
): Promise<{
  items: CommissionedChannel[];
  controllers: CommissionedSectionController[];
  nodeId: string | null;
  state: "available" | "unavailable";
  error: string | null;
}> {
  if (!repository) return { items: [], controllers: [], nodeId: null, state: "unavailable", error: null };
  try {
    const result = await repository.list(signal);
    return {
      items: result.items,
      controllers: result.controllers,
      nodeId: result.nodeId,
      state: result.state,
      error:
        result.state === "unavailable"
          ? "Device Agent не повернув підтверджений реєстр. Стан старих контролерів невідомий."
          : null,
    };
  } catch (error) {
    if (isEquipmentRegistryAbort(error)) throw error;
    return {
      items: [],
      controllers: [],
      nodeId: null,
      state: "unavailable",
      error: registryErrorMessage(error),
    };
  }
}

async function loadCommissioningInventory(
  repository: CommissioningRepository | null,
  signal: AbortSignal | undefined,
): Promise<{
  sessions: CommissioningSession[];
  profiles: SupportedDeviceProfile[];
  error: string | null;
}> {
  if (!repository) return { sessions: [], profiles: [], error: null };
  try {
    const [sessions, profiles] = await Promise.all([
      repository.listSessions(signal),
      repository.listProfiles(signal),
    ]);
    return { sessions, profiles, error: null };
  } catch (error) {
    if (isEquipmentRegistryAbort(error)) throw error;
    return { sessions: [], profiles: [], error: registryErrorMessage(error) };
  }
}

function normalizeCommissionedControllerAsset(
  session: CommissioningSession,
  profile: SupportedDeviceProfile,
  target: RefrigerationEquipment,
  chamber: ClimateChamber | null,
): CommissionedControllerRegistryAsset {
  const chamberLabel = chamber
    ? chamberDisplayLabel(chamber)
    : target.climateChamberId
      ? target.climateChamberId
      : null;
  const unitIdentity = session.unitId === null ? session.id.slice(0, 8) : String(session.unitId);
  const primaryIdentifier = `${profile.deviceFamily}:${unitIdentity}`;
  const targetLabel = `${target.code} · ${target.name}`;
  return {
    key: `commissioning:${session.id}`,
    id: session.id,
    category: "temperature-controller",
    primaryIdentifier,
    displayName: profile.displayName,
    manufacturer: session.manufacturer,
    model: session.model,
    serialNumber: null,
    chamberId: chamber?.id ?? target.climateChamberId,
    chamberLabel,
    locationLabel: targetLabel,
    lifecycleStatus: "verified",
    healthStatus: null,
    connectionStatus: "monitoring_disabled",
    catalogStatus: "discovery_only",
    calibrationStatus: "not-applicable",
    statusKeys: ["verified", "monitoring_disabled", "discovery_only"],
    canonicalHref: `/equipment/onboarding/${encodeURIComponent(session.id)}`,
    searchText: searchable([
      primaryIdentifier,
      profile.displayName,
      profile.id,
      profile.version,
      session.manufacturer,
      session.model,
      session.nodeId,
      session.busId,
      session.stableTransportIdentifier,
      session.unitId === null ? null : String(session.unitId),
      target.code,
      target.name,
      chamberLabel,
    ]),
    source: session,
    commissioningProfile: profile,
    targetEquipment: target,
    chamber,
  };
}

function normalizeActiveController(
  channels: CommissionedChannel[],
): ActiveCommissionedControllerRegistryAsset {
  const first = channels[0];
  const label = first.controllerLabel;
  return {
    key: `commissioned-controller:${first.nodeId}:${first.equipmentId}`,
    id: first.equipmentId,
    category: "temperature-controller",
    primaryIdentifier: first.equipmentId,
    displayName: label,
    manufacturer: "Dixell",
    model: "XJP60D",
    serialNumber: null,
    chamberId: null,
    chamberLabel: null,
    locationLabel: first.nodeId,
    lifecycleStatus: "active",
    healthStatus: null,
    connectionStatus: null,
    catalogStatus: "active",
    calibrationStatus: "not-applicable",
    statusKeys: ["active"],
    canonicalHref: null,
    searchText: searchable([
      label,
      first.equipmentId,
      first.nodeId,
      ...channels.map((item) => item.channelId),
    ]),
    source: channels,
    nodeId: first.nodeId,
    commissionedController: true,
  };
}

function normalizeCommissionedInput(item: CommissionedChannel): CommissionedInputRegistryAsset {
  return {
    key: `commissioned-input:${item.nodeId}:${item.channelId}`,
    id: item.channelId,
    category: "physical-sensor",
    primaryIdentifier: item.channelId,
    displayName: item.displayName,
    manufacturer: "Dixell",
    model: "XJP60D",
    serialNumber: null,
    chamberId: null,
    chamberLabel: null,
    locationLabel: `${item.controllerLabel} · Вхід ${item.inputNumber}`,
    lifecycleStatus: "active",
    healthStatus: null,
    connectionStatus: null,
    catalogStatus: "active",
    calibrationStatus: "untracked",
    statusKeys: ["active"],
    canonicalHref: null,
    searchText: searchable([item.displayName, item.channelId, item.controllerLabel, item.nodeId]),
    source: item,
    nodeId: item.nodeId,
    commissionedInput: true,
  };
}

function normalizeRefrigerationAsset(
  equipment: RefrigerationEquipment,
  chamber: ClimateChamber | null,
): RefrigerationRegistryAsset {
  const chamberLabel = chamber ? chamberDisplayLabel(chamber) : equipment.climateChamberId;
  const locationLabel = joinDefined([equipment.laboratory, equipment.zone, equipment.location]);
  const searchText = searchable([
    equipment.code,
    equipment.name,
    equipment.location,
    equipment.laboratory,
    equipment.zone,
    equipment.type,
    equipment.manufacturer,
    equipment.model,
    equipment.serialNumber,
    equipment.temperatureClass,
    chamberLabel,
  ]);
  return {
    key: `refrigeration:${equipment.id}`,
    id: equipment.id,
    category: "refrigeration-equipment",
    primaryIdentifier: equipment.code,
    displayName: equipment.name,
    manufacturer: equipment.manufacturer,
    model: equipment.model,
    serialNumber: equipment.serialNumber,
    chamberId: equipment.climateChamberId,
    chamberLabel,
    locationLabel,
    lifecycleStatus: equipment.lifecycleStatus,
    healthStatus: equipment.status,
    connectionStatus: null,
    catalogStatus: null,
    calibrationStatus: "not-applicable",
    statusKeys: uniqueValues([equipment.lifecycleStatus, equipment.status]),
    canonicalHref: `/refrigeration/${encodeURIComponent(equipment.id)}`,
    searchText,
    source: equipment,
  };
}

function normalizeDeviceAsset(
  device: MeasurementDevice,
  chamber: ClimateChamber,
  category: "temperature-controller" | "energy-meter",
): MeasurementDeviceRegistryAsset {
  const chamberLabel = chamberDisplayLabel(chamber);
  const measuredParameters = device.measuredParameters
    .map((parameter) => `${parameter.metric} ${parameter.unit}`)
    .join(" ");
  return {
    key: `device:${device.id}`,
    id: device.id,
    category,
    primaryIdentifier: device.businessKey,
    displayName: device.displayName,
    manufacturer: device.manufacturer,
    model: device.model,
    serialNumber: null,
    chamberId: chamber.id,
    chamberLabel,
    locationLabel: chamberLabel,
    lifecycleStatus: null,
    healthStatus: null,
    connectionStatus: device.connectionStatus,
    catalogStatus: device.status,
    calibrationStatus: "not-applicable",
    statusKeys: uniqueValues([device.status, device.connectionStatus]),
    canonicalHref: null,
    searchText: searchable([
      device.businessKey,
      device.displayName,
      device.designation,
      device.manufacturer,
      device.model,
      String(device.unitId),
      measuredParameters,
      chamberLabel,
    ]),
    source: device,
    chamber,
  };
}

function normalizePhysicalSensorAsset(
  sensor: PhysicalSensor,
  channel: MeasurementChannel,
  chamber: ClimateChamber,
  controller: MeasurementDevice | null,
): PhysicalSensorRegistryAsset {
  const chamberLabel = chamberDisplayLabel(chamber);
  return {
    key: `sensor:${sensor.id}`,
    id: sensor.id,
    category: "physical-sensor",
    primaryIdentifier: sensor.inventoryNumber,
    displayName: `${channel.displayName} · ${sensor.sensorPosition}`,
    manufacturer: null,
    model: null,
    serialNumber: sensor.serialNumber,
    chamberId: chamber.id,
    chamberLabel,
    locationLabel: `${chamberLabel} · ${channel.displayName}`,
    lifecycleStatus: null,
    healthStatus: null,
    connectionStatus: controller?.connectionStatus ?? null,
    catalogStatus: sensor.status,
    calibrationStatus: sensor.calibrationStatus,
    statusKeys: uniqueValues([sensor.status, controller?.connectionStatus]),
    canonicalHref: null,
    searchText: searchable([
      sensor.inventoryNumber,
      sensor.serialNumber,
      sensor.sensorPosition,
      channel.channelId,
      channel.sourceChannelId,
      channel.displayName,
      channel.metricType,
      channel.unit,
      controller?.businessKey,
      controller?.displayName,
      chamberLabel,
    ]),
    source: sensor,
    chamber,
    channel,
    controller,
  };
}

function normalizeConcurrency(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CONCURRENCY;
  return Math.min(MAX_CONCURRENCY, Math.max(1, Math.floor(value)));
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("Equipment registry load aborted", "AbortError");
}

function compareChambers(left: ClimateChamber, right: ClimateChamber): number {
  return left.displayOrder - right.displayOrder || compareText(left.code, right.code);
}

function registryErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Каталог обладнання камери недоступний.";
}

function uniqueSorted(values: readonly (string | null)[]): string[] {
  return uniqueValues(values).sort(compareText);
}

function uniqueValues(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value?.trim())))];
}

function joinDefined(values: readonly (string | null | undefined)[]): string | null {
  const normalized = values.filter((value): value is string => Boolean(value?.trim()));
  return normalized.length > 0 ? normalized.join(" · ") : null;
}

function searchable(values: readonly (string | null | undefined)[]): string {
  return normalizeSearch(values.filter(Boolean).join(" "));
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, "uk", { numeric: true, sensitivity: "base" });
}

function normalizeSearch(value: string): string {
  return value.trim().toLocaleLowerCase("uk");
}
