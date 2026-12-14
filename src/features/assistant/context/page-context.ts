/**
 * #2441 (AI UX): what the page the operator is on tells the assistant. Each page registers its own state through
 * `useAssistantPageContext` — never the DOM, a screenshot or a credential — and this module checks it like any other
 * input: known fields only, bounded strings without control characters, ordered UTC instants of at most 31 days,
 * allow-listed filter keys. Labels are data; nothing in a context is an instruction.
 */

export const PAGE_CONTEXT_VERSION = 1;

export type PageCategory =
  | "overview"
  | "refrigeration_list"
  | "refrigeration_detail"
  | "refrigeration_compare"
  | "live"
  | "alerts"
  | "energy"
  | "sessions"
  | "reports"
  | "nodes"
  | "equipment"
  | "equipment_layouts"
  | "settings"
  | "cameras"
  | "lockers"
  | "other";

/** Filters a page may state; anything else is dropped. */
export const PAGE_FILTER_KEYS = [
  "tab",
  "status",
  "severity",
  "state",
  "query",
  "workspace",
  "metric",
  // #2453 review: a telemetry device selected on a chart; stated, never used as a cabinet
  "device",
] as const;
export type PageFilterKey = (typeof PAGE_FILTER_KEYS)[number];

export type PageRange = {
  /** UTC instants, `from` before `to`, at most 31 days apart. */
  from: string;
  to: string;
  /** The time zone the page displays it in. */
  timeZone: string;
};

export type PageContext = {
  version: typeof PAGE_CONTEXT_VERSION;
  category: PageCategory;
  /** The path without its query or hash. */
  path: string;
  equipmentId: string | null;
  equipmentName: string | null;
  nodeId: string | null;
  sessionId: string | null;
  metric: "temperature" | "pressure" | null;
  range: PageRange | null;
  filters: Partial<Record<PageFilterKey, string>>;
  /** When the page's data was read, if it says. */
  snapshotAt: string | null;
};

/** What a page registers; the path and category come from the route. */
export type PageContextInput = Partial<Omit<PageContext, "version" | "path" | "category">> & {
  category?: PageCategory;
};

export const MAX_CONTEXT_TEXT = 120;
const MAX_RANGE_MS = 31 * 86_400_000;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/u;
const TIME_ZONE = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/u;

const CATEGORY_OF_PREFIX: [string, PageCategory][] = [
  ["/refrigeration/compare", "refrigeration_compare"],
  ["/refrigeration/", "refrigeration_detail"],
  ["/refrigeration", "refrigeration_list"],
  ["/live", "live"],
  ["/alerts", "alerts"],
  ["/energy", "energy"],
  ["/sessions", "sessions"],
  ["/reports", "reports"],
  ["/nodes", "nodes"],
  ["/equipment-layouts", "equipment_layouts"],
  ["/equipment", "equipment"],
  ["/settings", "settings"],
  ["/cameras", "cameras"],
  ["/lockers", "lockers"],
];

/** The category of a route; «other» for anything unknown. */
export function pageCategoryOf(pathname: string): PageCategory {
  if (pathname === "/" || pathname === "") return "overview";
  for (const [prefix, category] of CATEGORY_OF_PREFIX) {
    if (pathname === prefix || pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`)) {
      return category;
    }
  }
  return "other";
}

/** Pages where the assistant launcher is never shown: sign-in, the public Telegram report and the full page itself. */
export function launcherHiddenOn(pathname: string): boolean {
  return ["/login", "/telegram-miniapp", "/assistant"].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function text(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_CONTEXT_TEXT || CONTROL.test(trimmed)) return undefined;
  return trimmed;
}

function instant(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !ISO_INSTANT.test(value) || !Number.isFinite(Date.parse(value))) {
    return undefined;
  }
  return new Date(Date.parse(value)).toISOString();
}

function range(value: unknown): PageRange | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !["from", "to", "timeZone"].includes(key))) return undefined;
  const from = instant(record.from);
  const to = instant(record.to);
  const timeZone =
    typeof record.timeZone === "string" && TIME_ZONE.test(record.timeZone) ? record.timeZone : null;
  if (!from || !to || !timeZone) return undefined;
  const span = Date.parse(to) - Date.parse(from);
  if (span <= 0 || span > MAX_RANGE_MS) return undefined;
  return { from, to, timeZone };
}

/**
 * A complete, checked context for a path, or null when the input is malformed. A malformed field never becomes part of
 * the context: the whole registration is refused, so a page cannot half-describe itself.
 */
export function buildPageContext(pathname: string, input: PageContextInput | null): PageContext | null {
  const path = (pathname.split(/[?#]/u)[0] || "/").slice(0, 200);
  if (CONTROL.test(path)) return null;
  const value = input ?? {};
  const category = value.category ?? pageCategoryOf(path);
  const equipmentId = text(value.equipmentId);
  const equipmentName = text(value.equipmentName);
  const nodeId = text(value.nodeId);
  const sessionId = text(value.sessionId);
  const snapshotAt = instant(value.snapshotAt);
  const pageRange = range(value.range);
  const metric =
    value.metric === undefined || value.metric === null
      ? null
      : value.metric === "temperature" || value.metric === "pressure"
        ? value.metric
        : undefined;
  if (
    equipmentId === undefined ||
    equipmentName === undefined ||
    nodeId === undefined ||
    sessionId === undefined ||
    snapshotAt === undefined ||
    pageRange === undefined ||
    metric === undefined
  ) {
    return null;
  }
  const filters: Partial<Record<PageFilterKey, string>> = {};
  for (const [key, raw] of Object.entries(value.filters ?? {})) {
    if (!(PAGE_FILTER_KEYS as readonly string[]).includes(key)) continue;
    const checked = text(raw);
    if (checked === undefined) return null;
    if (checked) filters[key as PageFilterKey] = checked;
  }
  return {
    version: PAGE_CONTEXT_VERSION,
    category,
    path,
    equipmentId,
    equipmentName,
    nodeId,
    sessionId,
    metric,
    range: pageRange,
    filters,
    snapshotAt,
  };
}

const CATEGORY_LABEL: Record<PageCategory, string> = {
  overview: "Огляд",
  refrigeration_list: "Холодильне обладнання",
  refrigeration_detail: "Вітрина",
  refrigeration_compare: "Порівняння вітрин",
  live: "Графіки",
  alerts: "Тривоги",
  energy: "Енергія",
  sessions: "Випробування",
  reports: "Звіти",
  nodes: "Вузли",
  equipment: "Обладнання",
  equipment_layouts: "Схеми обладнання",
  settings: "Налаштування",
  cameras: "Камери",
  lockers: "Шафи",
  other: "Сторінка",
};

function localTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** The displayed range as the answers label it («період сторінки 10.12, 14:00 — 11.12, 14:00»). */
/** The label of a period taken from the page; a plan carrying it got its period from the page, not the question. */
export const PAGE_RANGE_PREFIX = "період сторінки";

export function pageRangeLabel(value: PageRange): string {
  return `${PAGE_RANGE_PREFIX} ${localTime(value.from, value.timeZone)} — ${localTime(value.to, value.timeZone)}`;
}

/** The chips of the panel: what the assistant will use from this page. */
export function contextChips(context: PageContext): string[] {
  const chips = [CATEGORY_LABEL[context.category]];
  if (context.equipmentName ?? context.equipmentId)
    chips.push(context.equipmentName ?? context.equipmentId ?? "");
  if (context.sessionId) chips.push(`Випробування ${context.sessionId}`);
  if (context.nodeId) chips.push(`Вузол ${context.nodeId}`);
  if (context.metric) chips.push(context.metric === "temperature" ? "Температура" : "Тиск");
  if (context.filters.device) chips.push(`Пристрій ${context.filters.device}`);
  if (context.range) chips.push(pageRangeLabel(context.range));
  return chips;
}

/** Whether the page gives the assistant anything beyond its category. */
export function hasUsableContext(context: PageContext): boolean {
  return Boolean(context.equipmentId || context.range);
}

/** A stable identity of a context, to tell whether an answer belongs to the current one. */
export function contextKey(context: PageContext | null): string {
  if (!context) return "none";
  return JSON.stringify([
    context.category,
    context.path,
    context.equipmentId,
    context.nodeId,
    context.sessionId,
    context.metric,
    context.range?.from ?? null,
    context.range?.to ?? null,
  ]);
}
