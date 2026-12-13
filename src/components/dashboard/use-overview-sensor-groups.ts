"use client";

import { useEffect, useMemo, useState } from "react";

import type { OperatorNameSources } from "@/features/charts/operator-names";
import type { OverviewHistoryStore } from "@/features/dashboard/overview-history";
import {
  overviewSensorGroups,
  pausedAlarmChannels,
  type OverviewSensorGroup,
  type OverviewSensorOptions,
} from "@/features/dashboard/overview-sensor-rows";
import type { TelemetrySample } from "@/lib/telemetry/types";

export interface OverviewSensorGroupsState {
  groups: OverviewSensorGroup[];
  /** The clock the rows were evaluated with (freshness, «N хв тому»). */
  now: number;
}

/**
 * #2113: the Overview's sensor rows, computed once for the list, the summary in the panel header and the
 * «Потребує уваги» panel, so the three never disagree. A failed poll carries the newest valid reading of the
 * loaded history.
 */
export function useOverviewSensorGroups({
  samples,
  nameSources,
  channelNames,
  historyStore = null,
  historyVersion = 0,
  placed,
}: {
  samples: readonly TelemetrySample[];
  nameSources?: OperatorNameSources;
  /** Legend names keyed `node/channel`; the operator's names when no name sources are given. */
  channelNames?: Readonly<Record<string, string>>;
  historyStore?: OverviewHistoryStore | null;
  historyVersion?: number;
  /** #2186: given once a reply has arrived, so a placed sensor without a measurement keeps a row. */
  placed?: OverviewSensorOptions["placed"];
}): OverviewSensorGroupsState {
  // #2017: an advancing clock, so a channel leaves the list when it crosses the 24 h cutoff without a reload;
  // #2097: often enough for a row to turn «Застаріло» soon after its freshness threshold passes
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(tick);
  }, []);
  const groups = useMemo(
    () =>
      overviewSensorGroups(samples, now, {
        sources: nameSources ?? { userNames: channelNames },
        cabinets: nameSources?.cabinets,
        placed,
        lastValidFor: (key) => {
          const columns = historyStore?.columns[key];
          const last = columns ? columns.validTimestamps.length - 1 : -1;
          return columns && last >= 0
            ? { value: columns.validValues[last], atMs: columns.validTimestamps[last] }
            : null;
        },
      }),
    // historyVersion: the store is mutated in place by live samples.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channelNames, historyStore, historyVersion, nameSources, now, placed, samples],
  );
  return useMemo(() => ({ groups, now }), [groups, now]);
}

/**
 * #2239: the sensors whose cabinet is declared «Поза роботою» right now, for the signals KPI. The clock ticks as
 * for the rows, so the flags return within seconds of the deadline without a reload; the set keeps its identity
 * while its content is the same, so the KPIs are not rebuilt on every tick.
 */
export function usePausedAlarmChannels(cabinets: OperatorNameSources["cabinets"]): ReadonlySet<string> {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(tick);
  }, []);
  const key = useMemo(() => [...pausedAlarmChannels(cabinets, now)].sort().join("\n"), [cabinets, now]);
  return useMemo(() => new Set(key ? key.split("\n") : []), [key]);
}
