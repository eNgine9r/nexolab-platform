"use client";

import type { ReactNode } from "react";

import { PlatformPageShell } from "@/components/dashboard/platform-page-shell";

export function SessionsShell({ children }: { children: ReactNode }) {
  return (
    <PlatformPageShell title="Сесії випробувань" activeItem="Сесії випробувань" organizationHome="/sessions">
      {children}
    </PlatformPageShell>
  );
}
