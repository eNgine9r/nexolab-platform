import { displayUnit } from "./units";

/**
 * Operator-facing names for equipment and series (#1852).
 *
 * The registry name comes first, then the commissioned name, then the technical ID. The technical ID is always
 * kept for details and tooltips; identities, history binding and telemetry sources never change.
 */
export type OperatorName = {
  label: string;
  technicalId: string;
  isTechnical: boolean;
};

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function operatorName(source: {
  registryName?: string | null;
  commissionedName?: string | null;
  technicalId: string;
}): OperatorName {
  const label = clean(source.registryName) ?? clean(source.commissionedName);
  return label
    ? { label, technicalId: source.technicalId, isTechnical: label === source.technicalId }
    : { label: source.technicalId, technicalId: source.technicalId, isTechnical: true };
}

/**
 * Equipment names from commissioned channels: one name per equipment ID. When the channels of one equipment ID
 * disagree, no name is invented and the technical ID stays.
 */
export function commissionedEquipmentNames(
  channels: readonly { equipmentId: string; controllerLabel: string }[],
): Record<string, string> {
  const names = new Map<string, string | null>();
  for (const channel of channels) {
    const label = clean(channel.controllerLabel);
    if (!label) continue;
    const previous = names.get(channel.equipmentId);
    names.set(channel.equipmentId, previous === undefined || previous === label ? label : null);
  }
  return Object.fromEntries([...names].filter((entry): entry is [string, string] => entry[1] !== null));
}

export function technicalDetail(name: OperatorName, kind: "equipment" | "channel"): string {
  return `${kind === "equipment" ? "Технічний ID обладнання" : "Технічний канал"}: ${name.technicalId}`;
}

/* ------------------------------------------------------------------------------------------------------------------
 * #1852 (audit 2026-12-04): ONE naming system for sensors and devices on every page, chart, legend, picker, alert and
 * CSV. Telemetry identities, Modbus addresses, history and bindings never change; only the presentation does.
 *
 * Name priority: the name the user gave (cabinet sensor label) → the commissioned channel name → a short automatic
 * name («Датчик 6», «Потужність») → never the raw ID (it stays in `technical` for details and tooltips).
 * No function is invented from an assumed physical position.
 * ---------------------------------------------------------------------------------------------------------------- */

export type SeriesIdentity = {
  nodeId: string;
  equipmentId: string;
  channelId: string;
  metric: string;
};

/** The cabinet a placed sensor belongs to. */
export type CabinetMembership = {
  id: string;
  name: string;
  /** #2239: UTC end of the cabinet's «Поза роботою» window; absent when not declared or not supported. */
  outOfServiceUntil?: string | null;
};

export type OperatorNameSources = {
  /** `${nodeId}/${channelId}` → the name the user gave the sensor (cabinet label). */
  userNames?: Readonly<Record<string, string>>;
  /** `${nodeId}/${channelId}` → commissioned channel name. */
  commissionedNames?: Readonly<Record<string, string>>;
  /** equipment ID → commissioned or registry device name. */
  equipmentNames?: Readonly<Record<string, string>>;
  /** #2113: `${nodeId}/${channelId}` → the cabinet the sensor is placed on (id for links, name for grouping). */
  cabinets?: Readonly<Record<string, CabinetMembership>>;
};

export type SeriesOperatorName = {
  /** Short operator name of the sensor or quantity. */
  name: string;
  /** Short device name, used to tell equal names apart. */
  device: string;
  source: "user" | "commissioned" | "auto";
  /** Technical source for details and tooltips only. */
  technical: string;
};

// #2099 review: the kind of temperature comes from the device's own metric key (never from a guessed position)
const TEMPERATURE_KINDS: readonly [RegExp, string][] = [
  [/evaporator/i, "Температура випарника"],
  [/condenser/i, "Температура конденсатора"],
  [/cabinet/i, "Температура вітрини"],
  [/ambient/i, "Температура навколишнього повітря"],
  [/\bair\b|[._]air$/i, "Температура повітря"],
  [/product/i, "Температура продукту"],
  [/inlet|supply/i, "Температура входу"],
  [/outlet|return/i, "Температура виходу"],
  [/internal/i, "Внутрішня температура"],
  [/door/i, "Температура дверей"],
  [/auxiliary/i, "Додаткова температура"],
  [/secondary/i, "Друга температура"],
];

const METRIC_LABELS: readonly [RegExp, string][] = [
  [/temperature|temp\b|probe/i, "Температура"],
  [/humidity/i, "Вологість"],
  [/(active_)?power|watt/i, "Потужність"],
  [/energy|kwh/i, "Споживання енергії"],
  [/voltage/i, "Напруга"],
  [/current/i, "Струм"],
  [/frequency/i, "Частота"],
  [/power_factor|pf\b/i, "Коефіцієнт потужності"],
  [/pressure/i, "Тиск"],
  [/compressor.*speed|rpm/i, "Швидкість компресора"],
  [/analog/i, "Аналоговий вхід"],
];

/** Operator name of a metric key (`temperature.probe` → «Температура»); an unknown key stays as is. */
// #2099 review: exact names for the metric keys the Device Agent emits (sdm120.py, le01mp.py, embraco.py, xjp60d,
// Waveshare); separate measurements never share a name, and no raw English key reaches the operator
const METRIC_NAMES: Readonly<Record<string, string>> = {
  "electrical.power.active": "Активна потужність",
  "electrical.power.reactive": "Реактивна потужність",
  "electrical.power.apparent": "Повна потужність",
  "electrical.energy.active": "Споживання енергії",
  "analog.voltage": "Аналогова напруга",
  "analog.current": "Аналоговий струм",
  "analog.adc_code": "Код АЦП",
  temperature_pulldown: "Температура швидкого охолодження",
  alarm: "Тривога",
  alarm_state_bits: "Коди тривог",
  alarm_status: "Стан тривог",
  "controller.alarm_state": "Стан тривог",
  "controller.alarm_state_bits": "Коди тривог",
  "compressor.state": "Стан компресора",
  compressor_state: "Стан компресора",
  compressor_lockout: "Блокування компресора",
  compressor_safety_cut_out: "Аварійне вимкнення компресора",
  controller_count: "Кількість контролерів",
  controller_errors: "Помилки контролера",
  "controller.network_address": "Мережева адреса",
  "controller.network_status": "Стан мережі",
  "controller.relay_state_bits": "Стан реле",
  relay_state_bits: "Стан реле",
  "controller.serial_baudrate_setting": "Швидкість порту",
  "controller.serial_parity_setting": "Парність порту",
  controller_shutdown: "Вимкнення контролера",
  defrost: "Відтавання",
  "defrost.state": "Відтавання",
  defrost_state: "Відтавання",
  defrost_incomplete: "Неповне відтавання",
  fan_delay: "Затримка вентилятора",
  "fan.evaporator.state": "Вентилятор випарника",
  fan_state: "Вентилятор",
  setpoint: "Уставка",
  state: "Стан",
  status: "Стан",
};

export function metricLabel(metric: string): string {
  const exact = METRIC_NAMES[metric] ?? METRIC_NAMES[metric.toLowerCase()];
  if (exact) return exact;
  const relay = /^relay_(\d+)$/i.exec(metric);
  if (relay) return `Реле ${relay[1]}`;
  if (/power_factor/i.test(metric)) return "Коефіцієнт потужності";
  if (/temperature/i.test(metric)) {
    const subtype = metric.replace(/^temperature/i, "");
    const kind = TEMPERATURE_KINDS.find(([pattern]) => pattern.test(subtype));
    // a numbered subtype stays distinguishable (temperature.evaporator_2 → «Температура випарника 2»)
    const number = /(\d+)/.exec(subtype)?.[1];
    if (kind) return number ? `${kind[1]} ${number}` : kind[1];
  }
  return METRIC_LABELS.find(([pattern]) => pattern.test(metric))?.[1] ?? metric;
}

/** Wording that differs from the chart axis caption: a name says «%» where the humidity axis says «%RH». */
const NAME_UNITS: Readonly<Record<string, string>> = { C: "°C", "%RH": "%" };

/** Operator unit (`degC` → «°C», `W` → «Вт»); an unknown unit stays as is. One table with the charts (#2121). */
export function unitLabel(unit: string): string {
  return NAME_UNITS[unit] ?? displayUnit(unit);
}

function lastNumber(value: string): string | null {
  return /(\d+)(?!.*\d)/.exec(value)?.[1] ?? null;
}

/** Short automatic device name from a technical equipment ID (model and address only, never a location). */
export function autoDeviceName(equipmentId: string): string {
  // the model is the first part of the ID; later parts are bus names (a bus may be called «rs485-sdm120»)
  const head = equipmentId.split(":")[0] ?? equipmentId;
  if (/^xjp60d/i.test(head)) {
    // two controllers on one bus must not look the same: keep the Modbus address («XJP60D-S:<bus>:<address>»)
    const address = equipmentId.includes(":") ? lastNumber(equipmentId.split(":").slice(1).join(":")) : null;
    return address ? `XJP60D · адреса ${address}` : "XJP60D";
  }
  const embraco = /^embraco[-_ ]?(\d+)$/i.exec(head);
  if (embraco) return `Контролер Embraco ${embraco[1]}`;
  if (/^sdm\s?120/i.test(head)) {
    // #2099 review: both «SDM120M:<bus>:<address>» and «SDM120M-<address>» keep the meter address
    const unit =
      /^sdm\s?120m?[-_](\d+)$/i.exec(head)?.[1] ?? lastNumber(equipmentId.split(":").slice(1).join(":"));
    return unit ? `Електролічильник ${unit}` : "Електролічильник";
  }
  return head;
}

/**
 * Short automatic channel name: a numbered probe («-S06» → «Датчик 6»; a temperature input «104-03» → «Датчик 3»),
 * otherwise the quantity («Потужність»).
 */
export function autoChannelName(identity: Pick<SeriesIdentity, "channelId" | "metric">): string {
  const section = /-S0*(\d+)$/i.exec(identity.channelId);
  if (section) return `Датчик ${section[1]}`;
  const quantity = metricLabel(identity.metric);
  // #2099 review: a numbered input keeps its number for any quantity («Аналоговий вхід 3»)
  const input = /[-_.:]0*(\d+)$/.exec(identity.channelId);
  if (!input) return quantity;
  return quantity === "Температура" ? `Датчик ${input[1]}` : `${quantity} ${input[1]}`;
}

/**
 * #1852: the name of a placed sensor — the user's label, unless it is empty or still the technical channel ID (the
 * default label of a newly placed sensor); then the short automatic name. The stored label is never changed.
 */
export function sensorLabel(
  label: string | null | undefined,
  identity: Pick<SeriesIdentity, "channelId" | "metric">,
): string {
  const trimmed = label?.trim();
  if (trimmed && trimmed !== identity.channelId) return trimmed;
  // an unknown metric (no reading yet) gets no guessed name
  return identity.metric.trim() ? autoChannelName(identity) : trimmed || identity.channelId;
}

export function seriesNameKey(identity: Pick<SeriesIdentity, "nodeId" | "channelId">): string {
  return `${identity.nodeId}/${identity.channelId}`;
}

/**
 * The operator name of one series. A user or commissioned name names the sensor; a non-temperature quantity of a
 * multi-metric device (energy meter, controller) is named by its quantity, with the device as qualifier.
 */
export function seriesOperatorName(
  identity: SeriesIdentity,
  sources: OperatorNameSources = {},
): SeriesOperatorName {
  const key = seriesNameKey(identity);
  const device =
    clean(sources.equipmentNames?.[identity.equipmentId]) ?? autoDeviceName(identity.equipmentId);
  const technical = `${identity.equipmentId} · ${identity.channelId} · ${identity.metric}`;
  const user = clean(sources.userNames?.[key]);
  if (user) return { name: user, device, source: "user", technical };
  const commissioned = clean(sources.commissionedNames?.[key]);
  if (commissioned) return { name: commissioned, device, source: "commissioned", technical };
  return { name: autoChannelName(identity), device, source: "auto", technical };
}

/**
 * Names for a set of series shown together (legend, picker, table, CSV): equal names get the device as a short
 * qualifier («Датчик 6 · XJP60D»); if still equal, the channel suffix. Keyed by the caller's series key.
 */
export function uniqueSeriesNames<K>(
  entries: readonly { key: K; identity: SeriesIdentity }[],
  sources: OperatorNameSources = {},
): Map<K, SeriesOperatorName & { label: string }> {
  const resolved = entries.map((entry) => ({ entry, name: seriesOperatorName(entry.identity, sources) }));
  const labels = resolved.map((item) => item.name.name);
  // #2099/#2107 review: qualifiers in order — device, metric, channel, node — and a qualifier is added to a group of equal names
  // only when it tells them apart
  const qualifiers: ((index: number) => string)[] = [
    (index) => resolved[index].name.device,
    // #2107 review: several metrics of one named channel are told apart by the metric
    (index) => metricLabel(resolved[index].entry.identity.metric),
    (index) => resolved[index].entry.identity.channelId,
    (index) => resolved[index].entry.identity.nodeId,
    (index) => resolved[index].entry.identity.metric,
  ];
  for (const qualifier of qualifiers) {
    const groups = new Map<string, number[]>();
    labels.forEach((label, index) => groups.set(label, [...(groups.get(label) ?? []), index]));
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const values = new Set(members.map(qualifier));
      if (values.size < 2) continue;
      for (const index of members) labels[index] = `${labels[index]} · ${qualifier(index)}`;
    }
  }
  const result = new Map<K, SeriesOperatorName & { label: string }>();
  resolved.forEach((item, index) => result.set(item.entry.key, { ...item.name, label: labels[index] }));
  return result;
}

/**
 * #1852: the `${nodeId}/${channelId}` → operator label map the charts, legends, tables and pickers already consume,
 * built once for everything a page shows (one name per channel, equal names disambiguated).
 */
export function operatorDisplayNames(
  samples: readonly { node_id: string; equipment_id: string; channel_id: string; metric: string }[],
  sources: OperatorNameSources = {},
): Record<string, string> {
  const seen = new Set<string>();
  const entries: { key: string; identity: SeriesIdentity }[] = [];
  for (const sample of samples) {
    const key = `${sample.node_id}/${sample.channel_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      key,
      identity: {
        nodeId: sample.node_id,
        equipmentId: sample.equipment_id,
        channelId: sample.channel_id,
        metric: sample.metric,
      },
    });
  }
  // a channel named only by its quantity (several metrics per channel) is named per series by liveSeriesName
  return Object.fromEntries(
    [...uniqueSeriesNames(entries, sources)]
      .filter(([, name]) => name.source !== "auto" || /^Датчик \d+$/.test(name.name))
      .map(([key, name]) => [key, name.label]),
  );
}

/** Device names for a list of equipment IDs (filters, pickers): equal names get the address, then the ID. */
export function uniqueDeviceNames(
  equipmentIds: readonly string[],
  sources: OperatorNameSources = {},
): Map<string, string> {
  const base = equipmentIds.map((id) => clean(sources.equipmentNames?.[id]) ?? autoDeviceName(id));
  const counts = new Map<string, number>();
  for (const label of base) counts.set(label, (counts.get(label) ?? 0) + 1);
  const second = base.map((label, index) => {
    if ((counts.get(label) ?? 0) < 2) return label;
    const id = equipmentIds[index];
    // the address is the part after the model («<model>:<bus>:<address>»), never the model's own number
    const address = id.includes(":") ? lastNumber(id.split(":").slice(1).join(":")) : null;
    return address ? `${label} · адреса ${address}` : label;
  });
  const secondCounts = new Map<string, number>();
  for (const label of second) secondCounts.set(label, (secondCounts.get(label) ?? 0) + 1);
  return new Map(
    equipmentIds.map((id, index) => [
      id,
      (secondCounts.get(second[index]) ?? 0) > 1 ? `${second[index]} · ${id}` : second[index],
    ]),
  );
}
