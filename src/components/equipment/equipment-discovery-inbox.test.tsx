import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { EquipmentRegistryAsset } from "@/features/equipment/asset-registry";
import type {
  EquipmentDiscoveryOverview,
  EquipmentDiscoveryRepository,
  EquipmentDiscoveryScan,
} from "@/features/equipment/discovery-repository";

import { EquipmentDiscoveryInbox, suggestEquipmentMatches } from "./equipment-discovery-inbox";

function overview(): EquipmentDiscoveryOverview {
  return {
    policy: {
      enabled: true,
      allowedCidrs: ["192.168.50.0/30"],
      allowedPorts: [80, 443],
      maxHosts: 16,
      maxPorts: 3,
      connectTimeoutSeconds: 0.2,
      concurrency: 4,
      scheduleIntervalSeconds: 0,
      probeMode: "tcp-connect-only",
      payloadBytesSentPerProbe: 0,
    },
    activeScan: null,
    lastScan: null,
    candidateTotal: 1,
    candidateOffset: 0,
    candidateLimit: 50,
    candidates: [
      {
        id: "candidate-1",
        candidateKey: "ip:192.168.50.2",
        ipAddress: "192.168.50.2",
        macAddress: null,
        hostname: null,
        sourceInterface: null,
        sourceSubnet: "192.168.50.0/30",
        lifecycle: "new",
        present: true,
        firstSeenAt: "2026-08-20T06:00:00Z",
        lastSeenAt: "2026-08-20T06:00:00Z",
        lastScanId: "scan-1",
        linkedEquipmentKey: null,
        version: 1,
        services: [{ port: 443, transport: "tcp", service: "https", evidence: "connect_succeeded" }],
        evidence: { tcp_connect_only: true, payload_bytes_sent: 0 },
        changedSincePreviousScan: false,
      },
    ],
    networkAssetTotal: 0,
    networkAssets: [],
  };
}

function runningScan(): EquipmentDiscoveryScan {
  return {
    id: "scan-2",
    status: "running",
    requestedCidrs: ["192.168.50.0/30"],
    requestedPorts: [80, 443],
    hostBudget: 2,
    probeBudget: 4,
    hostsConsidered: 0,
    probesAttempted: 0,
    responsiveHosts: 0,
    durationMs: 0,
    processCpuMs: 0,
    networkConnectAttempts: 0,
    networkPayloadBytes: 0,
    trigger: "manual",
    newCandidates: 0,
    changedCandidates: 0,
    disappearedCandidates: 0,
    cancelRequested: false,
    requestedBy: "engineer",
    startedAt: "2026-08-20T06:00:00Z",
    completedAt: null,
    errorCode: null,
    errorMessage: null,
  };
}

function repository() {
  const getOverview = vi.fn<EquipmentDiscoveryRepository["getOverview"]>(async () => overview());
  const startScan = vi.fn<EquipmentDiscoveryRepository["startScan"]>(async (input) => ({
    ...runningScan(),
    requestedCidrs: input.cidrs,
    requestedPorts: input.ports,
  }));
  const cancelScan = vi.fn<EquipmentDiscoveryRepository["cancelScan"]>();
  const actOnCandidate = vi.fn<EquipmentDiscoveryRepository["actOnCandidate"]>();
  const value: EquipmentDiscoveryRepository = { getOverview, startScan, cancelScan, actOnCandidate };
  return { value, getOverview, startScan, cancelScan, actOnCandidate };
}

describe("EquipmentDiscoveryInbox", () => {
  it("loads evidence but never starts a scan automatically", async () => {
    const repo = repository();
    render(<EquipmentDiscoveryInbox repository={repo.value} canManage assets={[]} />);

    await screen.findByText("192.168.50.2");
    expect(repo.getOverview).toHaveBeenCalledTimes(1);
    expect(repo.startScan).not.toHaveBeenCalled();
    expect(screen.getByText(/не починає опитуватися автоматично/i)).toBeInTheDocument();
  });

  it("starts only an explicit bounded policy scope", async () => {
    const repo = repository();
    render(<EquipmentDiscoveryInbox repository={repo.value} canManage assets={[]} />);
    await screen.findByText("192.168.50.2");

    fireEvent.click(screen.getByRole("button", { name: "Запустити пошук" }));

    await waitFor(() => expect(repo.startScan).toHaveBeenCalledTimes(1));
    expect(repo.startScan).toHaveBeenCalledWith({ cidrs: ["192.168.50.0/30"], ports: [80, 443] });
  });

  it("fails closed when manual scan scope is cleared", async () => {
    const repo = repository();
    render(<EquipmentDiscoveryInbox repository={repo.value} canManage assets={[]} />);
    await screen.findByText("192.168.50.2");

    fireEvent.change(screen.getByLabelText("Дозволені підмережі (CIDR)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Порти TCP"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Запустити пошук" }));

    await screen.findByText("Вкажіть хоча б одну підмережу (CIDR) для пошуку.");
    expect(repo.startScan).not.toHaveBeenCalled();
  });

  it("continues active-scan polling after a transient overview failure", async () => {
    vi.useFakeTimers();
    try {
      const repo = repository();
      const active = { ...overview(), activeScan: runningScan() };
      const completed = {
        ...overview(),
        activeScan: null,
        lastScan: {
          ...runningScan(),
          status: "completed" as const,
          completedAt: "2026-08-20T06:01:00Z",
        },
      };
      repo.getOverview.mockReset();
      repo.getOverview
        .mockResolvedValueOnce(active)
        .mockRejectedValueOnce(new Error("temporary overview failure"))
        .mockResolvedValueOnce(completed);

      render(<EquipmentDiscoveryInbox repository={repo.value} canManage assets={[]} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(repo.getOverview).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(repo.getOverview).toHaveBeenCalledTimes(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(repo.getOverview).toHaveBeenCalledTimes(3);
      expect(screen.getByRole("button", { name: "Запустити пошук" })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves a successful candidate mutation when overview reconciliation fails", async () => {
    const repo = repository();
    const reviewedCandidate = {
      ...overview().candidates[0]!,
      lifecycle: "reviewed" as const,
      version: 2,
    };
    const ignoredCandidate = {
      ...reviewedCandidate,
      lifecycle: "ignored" as const,
      version: 3,
    };
    repo.getOverview.mockReset();
    repo.getOverview.mockResolvedValueOnce(overview()).mockRejectedValueOnce(new Error("refresh failed"));
    repo.actOnCandidate
      .mockResolvedValueOnce({ candidate: reviewedCandidate, networkAsset: null })
      .mockResolvedValueOnce({ candidate: ignoredCandidate, networkAsset: null });

    render(<EquipmentDiscoveryInbox repository={repo.value} canManage assets={[]} />);
    await screen.findByText("192.168.50.2");

    fireEvent.click(screen.getByRole("button", { name: "Переглянуто" }));
    await waitFor(() => expect(repo.actOnCandidate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getAllByText("Переглянуто")).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: "Ігнорувати" }));
    await waitFor(() => expect(repo.actOnCandidate).toHaveBeenCalledTimes(2));
    expect(repo.actOnCandidate).toHaveBeenLastCalledWith("candidate-1", { action: "ignore" }, 2);
  });

  it("disables adoption until a disappeared candidate is rediscovered", async () => {
    const repo = repository();
    repo.getOverview.mockResolvedValue({
      ...overview(),
      candidates: [
        {
          ...overview().candidates[0]!,
          lifecycle: "disappeared",
          present: false,
        },
      ],
    });

    render(<EquipmentDiscoveryInbox repository={repo.value} canManage assets={[]} />);
    await screen.findByText("192.168.50.2");

    expect(screen.getByRole("button", { name: "Прийняти до обліку" })).toBeDisabled();
    expect(screen.getByText(/лише пристрій, який знайшов останній пошук/i)).toBeInTheDocument();
    expect(repo.actOnCandidate).not.toHaveBeenCalled();
  });

  it("paginates the candidate inbox through the repository contract", async () => {
    const repo = repository();
    const firstPage = { ...overview(), candidateTotal: 51 };
    const secondCandidate = {
      ...overview().candidates[0]!,
      id: "candidate-51",
      candidateKey: "ip:192.168.50.51",
      ipAddress: "192.168.50.51",
    };
    const secondPage = {
      ...overview(),
      candidateTotal: 51,
      candidateOffset: 50,
      candidates: [secondCandidate],
    };
    repo.getOverview.mockImplementation(async (input) =>
      input?.candidateOffset === 50 ? secondPage : firstPage,
    );

    render(<EquipmentDiscoveryInbox repository={repo.value} canManage assets={[]} />);
    await screen.findByText("192.168.50.2");
    expect(screen.getByText("Показано 1–1 з 51")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Далі" }));

    await screen.findByText("192.168.50.51");
    expect(repo.getOverview).toHaveBeenLastCalledWith({
      candidateOffset: 50,
      candidateLimit: 50,
    });
    expect(screen.getByText("Показано 51–51 з 51")).toBeInTheDocument();
  });

  it("discards an in-flight overview response from the previous repository", async () => {
    let resolveOld: ((value: EquipmentDiscoveryOverview) => void) | null = null;
    const oldRepository = repository();
    oldRepository.getOverview.mockReset();
    oldRepository.getOverview.mockImplementation(
      () =>
        new Promise<EquipmentDiscoveryOverview>((resolve) => {
          resolveOld = resolve;
        }),
    );
    const nextRepository = repository();
    const nextCandidate = {
      ...overview().candidates[0]!,
      id: "candidate-next",
      candidateKey: "ip:192.168.50.9",
      ipAddress: "192.168.50.9",
    };
    nextRepository.getOverview.mockResolvedValue({
      ...overview(),
      candidates: [nextCandidate],
    });

    const rendered = render(
      <EquipmentDiscoveryInbox repository={oldRepository.value} canManage assets={[]} />,
    );
    await waitFor(() => expect(oldRepository.getOverview).toHaveBeenCalledTimes(1));
    rendered.rerender(<EquipmentDiscoveryInbox repository={nextRepository.value} canManage assets={[]} />);
    await screen.findByText("192.168.50.9");

    await act(async () => {
      resolveOld?.(overview());
      await Promise.resolve();
    });

    expect(screen.getByText("192.168.50.9")).toBeInTheDocument();
    expect(screen.queryByText("192.168.50.2")).not.toBeInTheDocument();
  });

  it("keeps viewer discovery evidence read-only", async () => {
    const repo = repository();
    render(<EquipmentDiscoveryInbox repository={repo.value} canManage={false} assets={[]} />);
    await screen.findByText("192.168.50.2");

    expect(screen.getByRole("button", { name: "Запустити пошук" })).toBeDisabled();
    expect(screen.getByText("У вас лише перегляд знайдених пристроїв.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Прийняти до обліку" })).not.toBeInTheDocument();
    expect(repo.actOnCandidate).not.toHaveBeenCalled();
  });

  it("suggests canonical matches from local registry tokens without auto-linking", () => {
    const candidate = { ...overview().candidates[0]!, hostname: "eliwell-xjp60d-kk1" };
    const assets = [
      {
        key: "device:controller-1",
        primaryIdentifier: "KK1-T1",
        displayName: "Eliwell XJP60D controller",
        searchText: "kk1 t1 eliwell xjp60d controller",
      },
      {
        key: "device:meter-1",
        primaryIdentifier: "KK1-W1",
        displayName: "Energy meter",
        searchText: "kk1 w1 tomzn dds238 energy meter",
      },
    ] as EquipmentRegistryAsset[];

    expect(suggestEquipmentMatches(candidate, assets).map((asset) => asset.key)).toEqual([
      "device:controller-1",
    ]);
    expect(candidate.linkedEquipmentKey).toBeNull();
  });
});
