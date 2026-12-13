"use client";

import { useEffect, useMemo, useState } from "react";

import type { CabinetMembership, OperatorNameSources } from "@/features/charts/operator-names";
import { useCommissionedNames } from "@/features/charts/use-commissioned-names";
import {
  HttpEquipmentLifecycleRepository,
  type SensorBinding,
} from "@/features/refrigeration/equipment-lifecycle-repository";
import { HttpRefrigerationEquipmentRepository } from "@/features/refrigeration/equipment-repository";
import {
  createCachedEquipmentLifecycleRepository,
  createCachedRefrigerationEquipmentRepository,
} from "@/features/refrigeration/refrigeration-structural-cache";
import { createRuntimeCredentialProvider } from "@/features/security/auth-runtime";
import { createAuthenticatedFetch } from "@/features/security/security-session";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";

const CONCURRENCY = 4;
const REFRESH_MS = 60_000;

/**
 * #1852: a binding label is the user's name for the sensor unless it is still the technical channel ID (the default
 * label of a newly placed sensor).
 */
/**
 * #2113: the cabinet each placed sensor belongs to, from the same binding reads as the names (no extra request).
 * The newest open binding of a channel wins, as for its name.
 */
export function cabinetMembership(
  cabinets: readonly {
    id: string;
    name: string;
    outOfServiceUntil?: string | null;
    bindings: readonly SensorBinding[];
  }[],
): Record<string, CabinetMembership> {
  const newest = new Map<string, CabinetMembership & { boundAt: number }>();
  for (const cabinet of cabinets) {
    for (const binding of cabinet.bindings) {
      if (binding.unboundAt !== null) continue;
      const key = `${binding.nodeId}/${binding.channelId}`;
      const boundAt = Date.parse(binding.boundAt);
      const previous = newest.get(key);
      if (!previous || boundAt > previous.boundAt)
        newest.set(key, {
          id: cabinet.id,
          name: cabinet.name,
          // #2239: the cabinet's declared «Поза роботою» window travels with its membership
          ...(cabinet.outOfServiceUntil ? { outOfServiceUntil: cabinet.outOfServiceUntil } : {}),
          boundAt,
        });
    }
  }
  return Object.fromEntries(
    [...newest].map(([key, value]) => [
      key,
      {
        id: value.id,
        name: value.name,
        ...(value.outOfServiceUntil ? { outOfServiceUntil: value.outOfServiceUntil } : {}),
      },
    ]),
  );
}

export function cabinetUserNames(bindings: readonly SensorBinding[]): Record<string, string> {
  const newest = new Map<string, { label: string; boundAt: number }>();
  for (const binding of bindings) {
    if (binding.unboundAt !== null) continue;
    const label = binding.label.trim();
    if (!label || label === binding.channelId) continue;
    const key = `${binding.nodeId}/${binding.channelId}`;
    const boundAt = Date.parse(binding.boundAt);
    const previous = newest.get(key);
    if (!previous || boundAt > previous.boundAt) newest.set(key, { label, boundAt });
  }
  return Object.fromEntries([...newest].map(([key, value]) => [key, value.label]));
}

function sameCabinets(
  left: Record<string, CabinetMembership>,
  right: Record<string, CabinetMembership>,
): boolean {
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        left[key].id === right[key]?.id &&
        left[key].name === right[key]?.name &&
        // #2239: a declared, changed or ended «Поза роботою» window is a change the Overview must see
        (left[key].outOfServiceUntil ?? null) === (right[key]?.outOfServiceUntil ?? null),
    )
  );
}

function sameNames(left: Record<string, string>, right: Record<string, string>): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/**
 * #1852: the name sources for every page — the names users gave sensors in their cabinets, then the commissioned
 * channel names and device names. Cabinet bindings come from the same cached repositories as the refrigeration
 * pages (one equipment list plus one bindings read per active cabinet, at most four at a time, refreshed every
 * minute). An unavailable source keeps the automatic short names; no label is ever invented.
 */
export function useOperatorNameSources(
  organizationId: string | null | undefined,
  enabled = true,
): OperatorNameSources {
  const commissioned = useCommissionedNames(organizationId, enabled);
  const [userState, setUserState] = useState<{
    organizationId: string;
    names: Record<string, string>;
    cabinets: Record<string, CabinetMembership>;
  } | null>(null);

  useEffect(() => {
    if (!enabled || !organizationId) return;
    let runtime: ReturnType<typeof getTelemetryRuntimeConfig>;
    try {
      runtime = getTelemetryRuntimeConfig();
    } catch {
      // #2109: an incomplete runtime configuration keeps the automatic names; it never breaks the page
      return;
    }
    if (runtime.mode !== "live" || !runtime.apiBaseUrl) return;
    const authenticatedFetch = createAuthenticatedFetch(
      fetch.bind(globalThis),
      createRuntimeCredentialProvider(runtime.apiBaseUrl, organizationId),
    );
    // the same cache scope as the refrigeration pages, so their reads are shared
    const scope = `${runtime.apiBaseUrl.replace(/\/+$/, "")}|${organizationId}`;
    const equipment = createCachedRefrigerationEquipmentRepository(
      new HttpRefrigerationEquipmentRepository({
        apiBaseUrl: runtime.apiBaseUrl,
        fetchImpl: authenticatedFetch,
      }),
      scope,
    );
    const lifecycle = createCachedEquipmentLifecycleRepository(
      new HttpEquipmentLifecycleRepository({ apiBaseUrl: runtime.apiBaseUrl, fetchImpl: authenticatedFetch }),
      scope,
    );
    let active = true;
    const load = async () => {
      try {
        const cabinets = (await equipment.list()).filter((item) => item.lifecycleStatus !== "retired");
        const bindings: SensorBinding[] = [];
        const placed: Parameters<typeof cabinetMembership>[0][number][] = [];
        for (let index = 0; index < cabinets.length; index += CONCURRENCY) {
          const slice = cabinets.slice(index, index + CONCURRENCY);
          const batch = await Promise.allSettled(slice.map((item) => lifecycle.listBindings(item.id)));
          batch.forEach((result, offset) => {
            if (result.status !== "fulfilled") return;
            bindings.push(...result.value);
            placed.push({
              id: slice[offset].id,
              name: slice[offset].name,
              outOfServiceUntil: slice[offset].outOfServiceUntil,
              bindings: result.value,
            });
          });
        }
        const names = cabinetUserNames(bindings);
        const membership = cabinetMembership(placed);
        // an unchanged refresh keeps the same object, so charts built from the names are not rebuilt every minute
        if (active)
          setUserState((previous) =>
            previous &&
            previous.organizationId === organizationId &&
            sameNames(previous.names, names) &&
            sameCabinets(previous.cabinets, membership)
              ? previous
              : { organizationId, names, cabinets: membership },
          );
      } catch {
        // keep the previous names (or the automatic ones); never invent labels
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [enabled, organizationId]);

  const own = userState && userState.organizationId === organizationId ? userState : null;
  const userNames = own?.names;
  const cabinets = own?.cabinets;
  return useMemo(
    () => ({
      userNames,
      commissionedNames: commissioned.displayNames,
      equipmentNames: commissioned.equipmentNames,
      cabinets,
    }),
    [cabinets, commissioned.displayNames, commissioned.equipmentNames, userNames],
  );
}
