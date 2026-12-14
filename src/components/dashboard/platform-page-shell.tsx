"use client";

import { useState, type ReactNode } from "react";

import { Sidebar } from "@/components/dashboard/sidebar";
import {
  PlatformAccountBoundary,
  PlatformAccountTopbar,
  usePlatformAccount,
} from "@/components/dashboard/platform-account-boundary";

/**
 * The shared page frame (sidebar, account topbar, content area) for routes that render a workspace (#2092).
 * One implementation instead of a copy per page.
 */
export function PlatformPageShell({
  title,
  activeItem,
  organizationHome,
  children,
}: {
  title: string;
  activeItem: string;
  organizationHome: string;
  children: ReactNode;
}) {
  return (
    <PlatformAccountBoundary organizationHome={organizationHome}>
      <PlatformPageShellContent title={title} activeItem={activeItem}>
        {children}
      </PlatformPageShellContent>
    </PlatformAccountBoundary>
  );
}

function PlatformPageShellContent({
  title,
  activeItem,
  children,
}: {
  title: string;
  activeItem: string;
  children: ReactNode;
}) {
  const account = usePlatformAccount();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={account?.security}
        open={sidebarOpen}
        activeItem={activeItem}
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <PlatformAccountTopbar title={title} onMenuOpen={() => setSidebarOpen(true)} />
        <main className="relative overflow-hidden p-3 sm:p-4 xl:p-5 2xl:p-6">
          <div className="pointer-events-none absolute -top-40 -right-24 h-[420px] w-[420px] rounded-full bg-blue-500/[0.07] blur-3xl" />
          <div className="relative mx-auto max-w-[1800px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
