/**
 * #2224: the personal layout of the Overview — which modules are on the page, in what order and how wide.
 *
 * The whole layout is one ordered list. A phone shows it top to bottom. A wide screen projects it onto
 * bands: a `full` module is a row of its own and separates bands; inside a band the `two_thirds` modules
 * stack in the main column and the `third` modules in the side column, each in list order.
 *
 * Everything here is pure: no storage, no DOM, no React.
 */

export const OVERVIEW_LAYOUT_VERSION = 1;

export const OVERVIEW_MODULE_TYPES = [
  "sensors",
  "history",
  "telemetry",
  "attention",
  "infrastructure",
  "summary",
  "sessions",
  "layouts",
  "cameras",
] as const;
export type OverviewModuleType = (typeof OVERVIEW_MODULE_TYPES)[number];

export const OVERVIEW_MODULE_SIZES = ["third", "two_thirds", "full"] as const;
export type OverviewModuleSize = (typeof OVERVIEW_MODULE_SIZES)[number];

export const OVERVIEW_HISTORY_PRESETS = ["1h", "6h", "24h", "7d"] as const;
export type OverviewHistoryPreset = (typeof OVERVIEW_HISTORY_PRESETS)[number];
export const OVERVIEW_DEFAULT_HISTORY_PRESET: OverviewHistoryPreset = "24h";

export const OVERVIEW_DEVIATION_LIMITS = [2, 4, 6, 8] as const;
export const OVERVIEW_DEFAULT_DEVIATION_LIMIT = 4;

/** Interface settings of a module. Only the keys its type supports are kept. */
export type OverviewModuleSettings = {
  /** `history`: the period the chart opens with. */
  defaultRange?: OverviewHistoryPreset;
  /** `attention`: how many deviation cards are shown before «Показати всі». */
  deviationLimit?: number;
};
export type OverviewModuleSettingKey = keyof OverviewModuleSettings;

export type OverviewModuleEntry = {
  type: OverviewModuleType;
  size: OverviewModuleSize;
  settings: OverviewModuleSettings;
};

export type OverviewLayout = { modules: readonly OverviewModuleEntry[] };

type CatalogEntry = {
  title: string;
  purpose: string;
  sizes: readonly OverviewModuleSize[];
  defaultSize: OverviewModuleSize;
  settings: readonly OverviewModuleSettingKey[];
};

export const OVERVIEW_MODULE_CATALOG: Readonly<Record<OverviewModuleType, CatalogEntry>> = {
  sensors: {
    title: "Вітрини й датчики",
    purpose: "Показання датчиків за вітринами: значення, стан, час виміру, пошук і графік за 24 години.",
    sizes: ["two_thirds", "full"],
    defaultSize: "two_thirds",
    settings: [],
  },
  history: {
    title: "Історія температур",
    purpose: "Графік температур: вибір групи датчиків і періоду, легенда.",
    sizes: ["two_thirds", "full"],
    defaultSize: "two_thirds",
    settings: ["defaultRange"],
  },
  telemetry: {
    title: "Стан телеметрії",
    purpose: "Чи надходять виміри наживо: час останнього пакета й актуальність.",
    sizes: ["third", "two_thirds", "full"],
    defaultSize: "third",
    settings: [],
  },
  attention: {
    title: "Потребує уваги",
    purpose: "Відхилення датчиків і відкриті події журналу тривог.",
    sizes: ["third", "two_thirds"],
    defaultSize: "third",
    settings: ["deviationLimit"],
  },
  infrastructure: {
    title: "Стан інфраструктури",
    purpose: "Стан вузлів збору даних і перехід до сторінки вузлів.",
    sizes: ["third", "two_thirds", "full"],
    defaultSize: "third",
    settings: [],
  },
  summary: {
    title: "Зведення",
    purpose: "Ключові показники поточного стану.",
    sizes: ["third", "two_thirds", "full"],
    defaultSize: "full",
    settings: [],
  },
  sessions: {
    title: "Активні лабораторні сесії",
    purpose: "Перелік активних сесій і дозволені дії з ними.",
    sizes: ["third", "two_thirds", "full"],
    defaultSize: "third",
    settings: [],
  },
  layouts: {
    title: "Схеми обладнання",
    purpose: "Огляд доступних схем і перехід до них.",
    sizes: ["third", "two_thirds", "full"],
    defaultSize: "third",
    settings: [],
  },
  cameras: {
    title: "Камери",
    purpose: "Огляд камер і перехід до їхньої сторінки.",
    sizes: ["third", "two_thirds"],
    defaultSize: "third",
    settings: [],
  },
};

/** Short on purpose: the choice sits in the header of a card that may be a third of the screen wide. */
export const OVERVIEW_MODULE_SIZE_LABELS: Readonly<Record<OverviewModuleSize, string>> = {
  third: "Третина",
  two_thirds: "Дві третини",
  full: "Цілий ряд",
};

/** The list order is also the phone order: the stream state first, then the list and the chart. */
const DEFAULT_ORDER: readonly OverviewModuleType[] = [
  "telemetry",
  "sensors",
  "history",
  "attention",
  "infrastructure",
  "summary",
  "sessions",
  "layouts",
  "cameras",
];

export function defaultOverviewLayout(): OverviewLayout {
  return {
    modules: DEFAULT_ORDER.map((type) => ({
      type,
      size: OVERVIEW_MODULE_CATALOG[type].defaultSize,
      settings: {},
    })),
  };
}

export function isOverviewModuleType(value: unknown): value is OverviewModuleType {
  return typeof value === "string" && (OVERVIEW_MODULE_TYPES as readonly string[]).includes(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Keeps the settings the type supports, with values from the known sets; everything else is dropped. */
export function sanitizeOverviewModuleSettings(
  type: OverviewModuleType,
  value: unknown,
): OverviewModuleSettings {
  const record = asRecord(value);
  const supported = OVERVIEW_MODULE_CATALOG[type].settings;
  const settings: OverviewModuleSettings = {};
  if (!record) return settings;
  if (
    supported.includes("defaultRange") &&
    typeof record.defaultRange === "string" &&
    (OVERVIEW_HISTORY_PRESETS as readonly string[]).includes(record.defaultRange)
  ) {
    settings.defaultRange = record.defaultRange as OverviewHistoryPreset;
  }
  if (
    supported.includes("deviationLimit") &&
    typeof record.deviationLimit === "number" &&
    (OVERVIEW_DEVIATION_LIMITS as readonly number[]).includes(record.deviationLimit)
  ) {
    settings.deviationLimit = record.deviationLimit;
  }
  return settings;
}

/**
 * Validates a list of entries read from anywhere. Unknown types and duplicates are dropped; a size the type
 * does not allow becomes the type's default size; settings are sanitised. `repaired` tells that the result
 * differs from the input.
 */
export function normalizeOverviewModules(value: unknown): {
  modules: OverviewModuleEntry[];
  repaired: boolean;
} {
  if (!Array.isArray(value)) return { modules: [], repaired: true };
  const modules: OverviewModuleEntry[] = [];
  const seen = new Set<OverviewModuleType>();
  let repaired = false;
  for (const item of value) {
    const record = asRecord(item);
    if (!record || !isOverviewModuleType(record.type) || seen.has(record.type)) {
      repaired = true;
      continue;
    }
    const type = record.type;
    seen.add(type);
    const catalog = OVERVIEW_MODULE_CATALOG[type];
    const sizeAllowed =
      typeof record.size === "string" && (catalog.sizes as readonly string[]).includes(record.size);
    if (!sizeAllowed) repaired = true;
    const settings = sanitizeOverviewModuleSettings(type, record.settings);
    if (JSON.stringify(settings) !== JSON.stringify(asRecord(record.settings) ?? {})) repaired = true;
    modules.push({
      type,
      size: sizeAllowed ? (record.size as OverviewModuleSize) : catalog.defaultSize,
      settings,
    });
  }
  return { modules, repaired };
}

export type OverviewLayoutRecordStatus =
  /** Nothing is stored: the default layout applies. */
  | "missing"
  | "ok"
  /** Some entries were dropped or corrected; the rest is used. */
  | "repaired"
  /** Nothing usable in the record: the default layout applies. */
  | "unusable";

export type ParsedOverviewLayoutRecord = {
  status: OverviewLayoutRecordStatus;
  layout: OverviewLayout;
  /** 0 when nothing usable is stored. */
  revision: number;
  savedAt: string | null;
};

/** Reads a stored record. Never throws; an explicitly saved empty layout stays empty. */
export function parseOverviewLayoutRecord(raw: string | null): ParsedOverviewLayoutRecord {
  if (raw === null) {
    return { status: "missing", layout: defaultOverviewLayout(), revision: 0, savedAt: null };
  }
  const unusable: ParsedOverviewLayoutRecord = {
    status: "unusable",
    layout: defaultOverviewLayout(),
    revision: 0,
    savedAt: null,
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return unusable;
  }
  const record = asRecord(parsed);
  if (!record || !Array.isArray(record.modules)) return unusable;
  const { modules, repaired } = normalizeOverviewModules(record.modules);
  // a record that lists entries of which none survived is not «an empty layout the user saved»
  if (modules.length === 0 && record.modules.length > 0) return unusable;
  const revision =
    typeof record.revision === "number" && Number.isInteger(record.revision) && record.revision > 0
      ? record.revision
      : 0;
  const versionOk = record.version === OVERVIEW_LAYOUT_VERSION;
  return {
    status: repaired || !versionOk || revision === 0 ? "repaired" : "ok",
    layout: { modules },
    revision,
    savedAt: typeof record.savedAt === "string" ? record.savedAt : null,
  };
}

export function serializeOverviewLayoutRecord(
  layout: OverviewLayout,
  revision: number,
  savedAt: string,
): string {
  return JSON.stringify({
    version: OVERVIEW_LAYOUT_VERSION,
    revision,
    savedAt,
    modules: normalizeOverviewModules(layout.modules).modules,
  });
}

/** The modules the user may see, in layout order. A type written by hand never passes this filter. */
export function visibleOverviewModules(
  layout: OverviewLayout,
  available: ReadonlySet<OverviewModuleType>,
): OverviewModuleEntry[] {
  return normalizeOverviewModules(layout.modules).modules.filter((entry) => available.has(entry.type));
}

export function overviewLayoutsEqual(left: OverviewLayout, right: OverviewLayout): boolean {
  return JSON.stringify(left.modules) === JSON.stringify(right.modules);
}

export function hasOverviewModule(layout: OverviewLayout, type: OverviewModuleType): boolean {
  return layout.modules.some((entry) => entry.type === type);
}

/** Adds a module of a type that is not on the layout yet, at the end of the list, in its default size. */
export function addOverviewModule(layout: OverviewLayout, type: OverviewModuleType): OverviewLayout {
  if (hasOverviewModule(layout, type)) return layout;
  return {
    modules: [...layout.modules, { type, size: OVERVIEW_MODULE_CATALOG[type].defaultSize, settings: {} }],
  };
}

export function removeOverviewModule(layout: OverviewLayout, type: OverviewModuleType): OverviewLayout {
  if (!hasOverviewModule(layout, type)) return layout;
  return { modules: layout.modules.filter((entry) => entry.type !== type) };
}

export function resizeOverviewModule(
  layout: OverviewLayout,
  type: OverviewModuleType,
  size: OverviewModuleSize,
): OverviewLayout {
  if (!OVERVIEW_MODULE_CATALOG[type].sizes.includes(size)) return layout;
  if (!layout.modules.some((entry) => entry.type === type && entry.size !== size)) return layout;
  return { modules: layout.modules.map((entry) => (entry.type === type ? { ...entry, size } : entry)) };
}

export function setOverviewModuleSettings(
  layout: OverviewLayout,
  type: OverviewModuleType,
  settings: OverviewModuleSettings,
): OverviewLayout {
  const next = sanitizeOverviewModuleSettings(type, settings);
  return {
    modules: layout.modules.map((entry) => (entry.type === type ? { ...entry, settings: next } : entry)),
  };
}

export type OverviewMoveDirection = "up" | "down";
/** `columns`: the wide-screen projection; `list`: one column, as on a phone. */
export type OverviewProjection = "columns" | "list";

function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Where «Вище» / «Нижче» puts the module, as an index of the list without it; null when it cannot move. */
function moveTarget(
  modules: readonly OverviewModuleEntry[],
  index: number,
  direction: OverviewMoveDirection,
  projection: OverviewProjection,
): number | null {
  const entry = modules[index]!;
  const step = direction === "up" ? -1 : 1;
  if (projection === "list") {
    const neighbour = index + step;
    return neighbour < 0 || neighbour >= modules.length ? null : neighbour;
  }
  if (entry.size === "full") {
    // a whole-row module jumps over the band next to it, or over the neighbouring whole-row module
    let cursor = index + step;
    if (cursor < 0 || cursor >= modules.length) return null;
    if (modules[cursor]!.size === "full") return cursor;
    while (cursor + step >= 0 && cursor + step < modules.length && modules[cursor + step]!.size !== "full") {
      cursor += step;
    }
    return cursor;
  }
  // inside its own column first; past the band border when the column has nothing further in that direction
  for (let cursor = index + step; cursor >= 0 && cursor < modules.length; cursor += step) {
    const other = modules[cursor]!;
    if (other.size === "full" || other.size === entry.size) return cursor;
  }
  return null;
}

export function canMoveOverviewModule(
  layout: OverviewLayout,
  type: OverviewModuleType,
  direction: OverviewMoveDirection,
  projection: OverviewProjection,
): boolean {
  const index = layout.modules.findIndex((entry) => entry.type === type);
  return index >= 0 && moveTarget(layout.modules, index, direction, projection) !== null;
}

export function moveOverviewModule(
  layout: OverviewLayout,
  type: OverviewModuleType,
  direction: OverviewMoveDirection,
  projection: OverviewProjection,
): OverviewLayout {
  const index = layout.modules.findIndex((entry) => entry.type === type);
  if (index < 0) return layout;
  const target = moveTarget(layout.modules, index, direction, projection);
  return target === null ? layout : { modules: moved(layout.modules, index, target) };
}

/**
 * Drop of a dragged module next to another one: it is inserted right before or after the target in the list
 * and takes the target's column (`third` ↔ `two_thirds`) when its type allows that size.
 */
export function placeOverviewModule(
  layout: OverviewLayout,
  type: OverviewModuleType,
  target: OverviewModuleType,
  position: "before" | "after",
): OverviewLayout {
  if (type === target) return layout;
  const entry = layout.modules.find((item) => item.type === type);
  const targetEntry = layout.modules.find((item) => item.type === target);
  if (!entry || !targetEntry) return layout;
  const adopt =
    targetEntry.size !== "full" &&
    entry.size !== "full" &&
    OVERVIEW_MODULE_CATALOG[type].sizes.includes(targetEntry.size);
  const placed: OverviewModuleEntry = adopt ? { ...entry, size: targetEntry.size } : entry;
  const rest = layout.modules.filter((item) => item.type !== type);
  const at = rest.findIndex((item) => item.type === target) + (position === "after" ? 1 : 0);
  const modules = [...rest.slice(0, at), placed, ...rest.slice(at)];
  return overviewLayoutsEqual({ modules }, layout) ? layout : { modules };
}

export type OverviewBand =
  /** One whole-row module. */
  | { kind: "full"; modules: readonly [OverviewModuleEntry] }
  /** A main column of `two_thirds` modules and a side column of `third` modules. */
  | { kind: "split"; main: readonly OverviewModuleEntry[]; side: readonly OverviewModuleEntry[] }
  /** Only small modules: they share the row equally, up to three in a row. */
  | { kind: "row"; modules: readonly OverviewModuleEntry[] }
  /** Only `two_thirds` modules: nothing stands beside them, so they take the whole width. */
  | { kind: "stack"; modules: readonly OverviewModuleEntry[] };

/** The wide-screen projection of the list. */
export function overviewBands(modules: readonly OverviewModuleEntry[]): OverviewBand[] {
  const bands: OverviewBand[] = [];
  let run: OverviewModuleEntry[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const main = run.filter((entry) => entry.size === "two_thirds");
    const side = run.filter((entry) => entry.size === "third");
    if (main.length > 0 && side.length > 0) bands.push({ kind: "split", main, side });
    else if (side.length > 0) bands.push({ kind: "row", modules: side });
    else bands.push({ kind: "stack", modules: main });
    run = [];
  };
  for (const entry of modules) {
    if (entry.size === "full") {
      flush();
      bands.push({ kind: "full", modules: [entry] });
    } else {
      run.push(entry);
    }
  }
  flush();
  return bands;
}

/** The reading order of the wide-screen projection: band by band, the main column before the side column. */
export function overviewColumnsReadingOrder(modules: readonly OverviewModuleEntry[]): OverviewModuleType[] {
  return overviewBands(modules).flatMap((band) =>
    band.kind === "split"
      ? [...band.main, ...band.side].map((entry) => entry.type)
      : band.modules.map((entry) => entry.type),
  );
}
