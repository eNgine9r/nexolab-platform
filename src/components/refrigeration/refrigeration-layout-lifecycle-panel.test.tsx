import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { refrigerationEquipment } from "@/data/refrigeration";
import {
  createLayoutDraft,
  InMemoryRefrigerationLayoutRepository,
} from "@/features/refrigeration/layout-repository";

import { RefrigerationLayoutLifecyclePanel } from "./refrigeration-layout-lifecycle-panel";

const equipmentFixture = refrigerationEquipment[0];
if (!equipmentFixture) throw new Error("Refrigeration equipment fixture is required");
const equipment = { ...equipmentFixture, id: "showcase-kk2", name: "Showcase KK2" };

describe("RefrigerationLayoutLifecyclePanel load failure (#1918)", () => {
  it("shows the failure with a retry instead of an endless spinner, then loads on retry", async () => {
    const draft = createLayoutDraft({
      id: "draft-showcase-kk2",
      equipmentId: equipment.id,
      placements: [{ sensorId: "106-03", x: 0.2, y: 0.3 }],
      createdAt: "2026-09-10T16:00:00.000Z",
    });
    const repository = new InMemoryRefrigerationLayoutRepository({ drafts: [draft] });
    vi.spyOn(repository, "getDraft").mockResolvedValueOnce({
      ok: false,
      error: { code: "LAYOUT_NOT_FOUND", equipmentId: equipment.id },
    });

    render(
      <RefrigerationLayoutLifecyclePanel
        equipment={equipment}
        mode="view"
        repository={repository}
        onServerMutation={vi.fn()}
      />,
    );

    const failure = await screen.findByTestId("layout-lifecycle-load-error");
    expect(failure).toHaveAttribute("role", "alert");
    expect(screen.queryByText("Завантаження фото, публікації та історії…")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Повторити" }));
    expect(await screen.findByText("Історія схем")).toBeInTheDocument();
    expect(screen.queryByTestId("layout-lifecycle-load-error")).not.toBeInTheDocument();
  });
});
