import type { ReactNode } from "react";

import { PlatformPageShell } from "@/components/dashboard/platform-page-shell";

// #2092: /alerts had no sidebar or topbar; it uses the shared page frame like the sessions pages
export default function AlertsLayout({ children }: { children: ReactNode }) {
  return (
    <PlatformPageShell title="Тривоги" activeItem="Тривоги" organizationHome="/alerts">
      {children}
    </PlatformPageShell>
  );
}
