"use client";

import { useEffect, useMemo, useState } from "react";

import type { OperatorNameSources } from "@/features/charts/operator-names";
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
        for (let index = 0; index < cabinets.length; index += CONCURRENCY) {
          const batch = await Promise.allSettled(
            cabinets.slice(index, index + CONCURRENCY).map((item) => lifecycle.listBindings(item.id)),
          );
          for (const result of batch) if (result.status === "fulfilled") bindings.push(...result.value);
        }
        const names = cabinetUserNames(bindings);
        // an unchanged refresh keeps the same object, so charts built from the names are not rebuilt every minute
        if (active)
          setUserState((previous) =>
            previous && previous.organizationId === organizationId && sameNames(previous.names, names)
              ? previous
              : { organizationId, names },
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

  const userNames = userState && userState.organizationId === organizationId ? userState.names : undefined;
  return useMemo(
    () => ({
      userNames,
      commissionedNames: commissioned.displayNames,
      equipmentNames: commissioned.equipmentNames,
    }),
    [commissioned.displayNames, commissioned.equipmentNames, userNames],
  );
}
