"use client";

import { useEffect, useState } from "react";

import { commissionedEquipmentNames } from "@/features/charts/operator-names";
import { HttpChannelNameRepository } from "@/features/equipment/channel-name-repository";
import { createRuntimeCredentialProvider } from "@/features/security/auth-runtime";
import { createAuthenticatedFetch } from "@/features/security/security-session";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";

export type CommissionedNames = {
  /** `${nodeId}/${channelId}` → commissioned channel name. */
  displayNames: Record<string, string>;
  /** equipment ID → commissioned controller name (only when every channel of that equipment agrees). */
  equipmentNames: Record<string, string>;
};

const EMPTY: CommissionedNames = Object.freeze({
  displayNames: Object.freeze({}) as Record<string, string>,
  equipmentNames: Object.freeze({}) as Record<string, string>,
}) as CommissionedNames;

/**
 * Operator names from the commissioned channel registry (#1852), shared by Live Data and the Overview inventory.
 * One read per organization; an unavailable registry keeps the technical IDs (no invented labels), and a previous
 * organization's names are never shown after the account scope changes.
 */
export function useCommissionedNames(
  organizationId: string | null | undefined,
  enabled = true,
): CommissionedNames {
  const [state, setState] = useState<{ organizationId: string; names: CommissionedNames } | null>(null);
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
    const controller = new AbortController();
    const repository = new HttpChannelNameRepository(
      runtime.apiBaseUrl,
      // auth-runtime picks the configured provider (local auth on the site, Supabase elsewhere)
      createAuthenticatedFetch(
        fetch.bind(globalThis),
        createRuntimeCredentialProvider(runtime.apiBaseUrl, organizationId),
      ),
    );
    void repository
      .list(controller.signal)
      .then((inventory) => {
        if (controller.signal.aborted || inventory.state !== "available") return;
        setState({
          organizationId,
          names: {
            displayNames: Object.fromEntries(
              inventory.items.map((item) => [item.nodeId + "/" + item.channelId, item.displayName]),
            ),
            equipmentNames: commissionedEquipmentNames(inventory.items),
          },
        });
      })
      .catch(() => {
        // Keep technical IDs on an unavailable registry; never invent labels.
      });
    return () => controller.abort();
  }, [enabled, organizationId]);
  return state && state.organizationId === organizationId ? state.names : EMPTY;
}
