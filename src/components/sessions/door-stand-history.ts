import { createAuthenticatedFetch } from "@/features/security/security-session";
import {
  standCommand,
  standFilter,
  STAND_NODE,
  type DoorJournal,
} from "@/features/test-sessions/door-journal";
import { createSessionCredentialProvider } from "@/lib/sessions/api-client";
import { getSessionsApiBaseUrl } from "@/lib/sessions/runtime-config";
import { TelemetryRestClient } from "@/lib/telemetry/rest-client";
import type { SessionHistoryWindow } from "./session-chart-domain";
import { loadSessionHistory } from "./session-history-loader";

// Separate node history for visual comparison only. Never add data to attributed session samples.
export async function loadDoorStand(
  node: string,
  organization: string,
  range: SessionHistoryWindow,
  signal: AbortSignal,
): Promise<DoorJournal> {
  if (!STAND_NODE.test(node) || !organization.trim()) throw new Error("Invalid stand scope");
  const client = new TelemetryRestClient(getSessionsApiBaseUrl(), {
    fetch: createAuthenticatedFetch(fetch.bind(globalThis), createSessionCredentialProvider(organization)),
  });
  let snapshot: string | undefined;
  const result = await loadSessionHistory({
    windowFrom: new Date(range.fromMs),
    windowTo: new Date(range.toMs),
    maxPages: 5,
    fetchPage: async (page) => {
      const response = await client.history(
        { ...page, ...standFilter(organization), node_id: node, snapshot_at: snapshot },
        signal,
      );
      snapshot ??= response.snapshot_at ?? undefined;
      return response;
    },
  });
  return {
    events: result.items.map((item) => standCommand(item, node, organization)),
    limited: result.truncated,
  };
}
