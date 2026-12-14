import { PlatformPageShell } from "@/components/dashboard/platform-page-shell";
import { DoorOpeningWorkspace } from "@/components/doors/door-opening-workspace";

export default function DoorsPage() {
  return (
    <PlatformPageShell title="Відкривання дверей" activeItem="Відкривання дверей" organizationHome="/doors">
      <DoorOpeningWorkspace />
    </PlatformPageShell>
  );
}
