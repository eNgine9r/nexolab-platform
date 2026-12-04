import type { LayoutCatalogItem } from "./layout-catalog";

export interface SchemeNavigation {
  schemeEntry: boolean;
  editRequested: boolean;
  returnHref: string | null;
  /** #2036: `?add=sensors` — open the cabinet on Огляд with «Додати датчики» already open (right after creating it). */
  addSensors?: boolean;
  /** #2036: `?connect=controller` — open the cabinet on Контролер, where a connected controller is bound in one step. */
  connectController?: boolean;
  /** #2113: `?tab=graphs` — open the cabinet on Графіки (the series and period come from `compare` and `range`). */
  graphsEntry?: boolean;
  /** #2113: `?returnTo=/` — the cabinet was opened from the Overview, so «Назад» returns there. */
  overviewReturn?: boolean;
}

export function catalogReturnHref(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\u0000-\u0020\u007f]/.test(value)
  ) {
    return null;
  }
  try {
    const url = new URL(value, "http://nexolab.invalid");
    return url.origin === "http://nexolab.invalid" && url.pathname === "/equipment-layouts" && !url.hash
      ? `${url.pathname}${url.search}`
      : null;
  } catch {
    return null;
  }
}

export function readSchemeNavigation(query: Record<string, string | string[] | undefined>): SchemeNavigation {
  const schemeEntry = query.tab === "scheme";
  return {
    schemeEntry,
    editRequested: schemeEntry && query.mode === "edit",
    returnHref: catalogReturnHref(query.returnTo),
    addSensors: !schemeEntry && query.add === "sensors",
    connectController: !schemeEntry && query.connect === "controller",
    graphsEntry: query.tab === "graphs",
    overviewReturn: query.returnTo === "/",
  };
}

export function canEditCatalogScheme(
  item: LayoutCatalogItem,
  canEditDraft: boolean,
  canManageEquipment = false,
): boolean {
  return (
    canEditDraft &&
    (!(item.equipment.climateChamberId || item.equipment.nodeId) || canManageEquipment) &&
    item.equipment.lifecycleStatus !== "retired" &&
    item.kind === "ready" &&
    item.draft.image !== null
  );
}

export function schemeEntryHref(equipmentId: string, returnTo: string, editRequested: boolean): string {
  const query = new URLSearchParams({
    tab: "scheme",
    returnTo: catalogReturnHref(returnTo) ?? "/equipment-layouts",
  });
  if (editRequested) query.set("mode", "edit");
  return `/refrigeration/${encodeURIComponent(equipmentId)}?${query.toString()}`;
}
