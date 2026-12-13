"use client";

import { Link2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { formatOperationalTimestamp } from "@/features/display-time/format";
import type {
  RefrigerationControllerBinding,
  RefrigerationControllerBindingRepository,
} from "@/features/refrigeration/controller-binding-repository";
import {
  EMBRACO_PROFILE_VERSION,
  controllerCandidates,
  loadControllerCandidateSamples,
  loadControllerOwners,
  type ControllerCandidate,
  type ControllerOwner,
} from "@/features/refrigeration/controller-candidates";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

type PickerState =
  | { phase: "closed" }
  | { phase: "loading" }
  | { phase: "ready"; samples: TelemetrySample[]; owners: ControllerOwner[] }
  | { phase: "error"; message: string };

/**
 * #1950 item 5: bind a controller that is already connected and sending data to this cabinet in two clicks, without
 * the technical onboarding wizard. The server accepts only controllers with verified telemetry and keeps the history
 * of the previous binding; earlier readings of the controller are never attributed to this cabinet.
 */
export function ControllerBindingPicker({
  equipmentId,
  cabinetNodeId,
  repository,
  telemetry,
  equipmentNames,
  onBound,
}: {
  equipmentId: string;
  cabinetNodeId?: string | null;
  repository: RefrigerationControllerBindingRepository | null;
  telemetry: TelemetryAdapter | null;
  equipmentNames?: ReadonlyMap<string, string>;
  onBound: (binding: RefrigerationControllerBinding) => void;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const [state, setState] = useState<PickerState>({ phase: "closed" });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bindError, setBindError] = useState<string | null>(null);
  // #1984 review: while the list is open the readings refresh, so «відповідає» follows the controllers
  const [now, setNow] = useState(() => Date.now());
  const ready = state.phase === "ready";
  useEffect(() => {
    if (!ready || !telemetry) return;
    let active = true;
    const tick = window.setInterval(() => {
      void loadControllerCandidateSamples(telemetry).then(
        (samples) => {
          if (!active) return;
          setState((current) => (current.phase === "ready" ? { ...current, samples } : current));
          setNow(Date.now());
        },
        () => {
          // keep the last list; its readings age and stop counting as responding
          if (active) setNow(Date.now());
        },
      );
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(tick);
    };
  }, [ready, telemetry]);
  const candidates = useMemo(
    () =>
      state.phase === "ready"
        ? controllerCandidates(state.samples, state.owners, {
            equipmentId,
            cabinetNodeId,
            cabinetNames: equipmentNames,
            now,
          })
        : [],
    [cabinetNodeId, equipmentId, equipmentNames, now, state],
  );
  // #2031 review: the node is technical noise unless it is what tells two candidates apart (same address on
  // different nodes, possible for a cabinet without a node)
  const showNode = new Set(candidates.map((candidate) => candidate.nodeId)).size > 1;
  if (!repository?.bind || !telemetry) return null;
  const bind = repository.bind.bind(repository);

  const open = async () => {
    setState({ phase: "loading" });
    setBindError(null);
    try {
      const samples = await loadControllerCandidateSamples(telemetry);
      const owners = await loadControllerOwners(
        repository,
        new Set(samples.map((sample) => sample.equipment_id)),
      );
      setNow(Date.now());
      setState({ phase: "ready", samples, owners });
    } catch {
      setState({ phase: "error", message: "Не вдалося отримати список підключених контролерів." });
    }
  };

  const choose = async (candidate: ControllerCandidate) => {
    const id = `${candidate.nodeId}/${candidate.controllerEquipmentId}`;
    setBusyId(id);
    setBindError(null);
    try {
      onBound(
        await bind(equipmentId, {
          nodeId: candidate.nodeId,
          controllerEquipmentId: candidate.controllerEquipmentId,
          unitId: candidate.unitId,
          profileVersion: EMBRACO_PROFILE_VERSION,
        }),
      );
    } catch (error) {
      setBindError(error instanceof Error ? error.message : "Не вдалося прив’язати контролер.");
    } finally {
      setBusyId(null);
    }
  };

  if (state.phase === "closed") {
    return (
      <button
        type="button"
        onClick={() => void open()}
        className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-400 focus:ring-2 focus:ring-cyan-300 focus:outline-none"
      >
        <Link2 className="h-4 w-4" />
        Прив’язати підключений контролер
      </button>
    );
  }

  return (
    <div className="mt-4 grid gap-2 text-left" aria-label="Підключені контролери">
      {state.phase === "loading" ? (
        <p className="text-xs text-slate-400">Пошук підключених контролерів…</p>
      ) : null}
      {state.phase === "error" ? (
        <p role="alert" className="text-xs text-rose-300">
          {state.message}
        </p>
      ) : null}
      {state.phase === "ready" && candidates.length === 0 ? (
        <p className="text-xs text-slate-400">
          {cabinetNodeId
            ? "На вузлі цієї вітрини немає контролерів, що надсилають дані."
            : "Немає контролерів, що надсилають дані."}{" "}
          Підключіть новий контролер нижче.
        </p>
      ) : null}
      {state.phase === "ready" ? (
        <ul className="grid gap-2">
          {candidates.map((candidate) => {
            const id = `${candidate.nodeId}/${candidate.controllerEquipmentId}`;
            return (
              <li
                key={id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3"
              >
                <div className="min-w-0 text-xs">
                  <p className="font-semibold text-white">
                    Контролер Embraco · адреса {candidate.unitId}
                    {showNode ? ` · вузол ${candidate.nodeId}` : ""}
                  </p>
                  <p className="truncate text-slate-400">
                    {candidate.responding ? "✓ відповідає" : "⚠ немає зв’язку"} · останні дані{" "}
                    {formatOperationalTimestamp(candidate.lastSeenAt, displayTimeZone)}
                  </p>
                  {candidate.boundToCabinet ? (
                    <p className="text-amber-300">Уже прив’язаний до «{candidate.boundToCabinet}»</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busyId !== null || candidate.boundToCabinet !== null}
                  onClick={() => void choose(candidate)}
                >
                  {busyId === id ? "Прив’язування…" : "Прив’язати"}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {bindError ? (
        <p role="alert" className="text-xs text-rose-300">
          {bindError}
        </p>
      ) : null}
    </div>
  );
}
