"use client";

import { useId } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  Boxes,
  Bot,
  Camera,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  Cpu,
  FileText,
  Home,
  LockKeyhole,
  Network,
  Settings,
  Snowflake,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { clsx } from "clsx";
import { BrandLogo } from "./brand-logo";
import type { SecurityPermission } from "@/features/security/security-session";
import type { DashboardSecurityModel } from "@/hooks/use-dashboard-security";
import { confirmLeaveIfUnsaved } from "@/features/navigation/unsaved-changes";
import { assistantEnabled } from "@/features/assistant/client/assistant-availability";

type NavItem = {
  label: string;
  icon: LucideIcon;
  href: string;
  badge?: number;
  group: "monitoring" | "tests" | "administration";
  planned?: boolean;
  permission?: SecurityPermission;
  /** #2054: administration tools appear only for a membership that can change something there. */
  anyOfPermissions?: readonly SecurityPermission[];
  administratorOnly?: boolean;
  /** #2288: a destination behind a build switch (the AI assistant is off unless the build turns it on). */
  enabled?: () => boolean;
};

export const platformNavItems: readonly NavItem[] = [
  { label: "Огляд", icon: Home, href: "/", group: "monitoring", permission: "dashboard.read" },
  // #1956: cabinets are the main pilot workflow
  {
    label: "Холодильне обладнання",
    icon: Snowflake,
    href: "/refrigeration",
    group: "monitoring",
    permission: "dashboard.read",
  },
  // #2031: plain operator wording; the charts of every sensor come right after the cabinets
  {
    label: "Графіки",
    icon: ChartNoAxesCombined,
    href: "/live",
    group: "monitoring",
    permission: "telemetry.read",
  },
  { label: "Вузли", icon: Network, href: "/nodes", group: "administration", permission: "nodes.read" },
  {
    label: "Сесії випробувань",
    icon: ClipboardCheck,
    href: "/sessions",
    group: "tests",
    permission: "dashboard.read",
  },

  {
    label: "Поштомати",
    icon: LockKeyhole,
    href: "/lockers",
    group: "administration",
    planned: true,
    administratorOnly: true,
  },

  { label: "Тривоги", icon: AlertTriangle, href: "/alerts", group: "monitoring", permission: "alerts.read" },
  { label: "Камери", icon: Camera, href: "/cameras", group: "monitoring", administratorOnly: true },
  {
    label: "Енергомоніторинг",
    icon: Zap,
    href: "/energy",
    group: "monitoring",
    permission: "telemetry.read",
  },
  // #2284 (AI-07): read-only answers from NEXOLAB data; the tools read equipment and telemetry with the user's access
  {
    label: "AI Асистент",
    icon: Bot,
    href: "/assistant",
    group: "monitoring",
    permission: "telemetry.read",
    anyOfPermissions: ["dashboard.read"],
    enabled: () => assistantEnabled(),
  },
  { label: "Звіти", icon: FileText, href: "/reports", group: "tests", permission: "reports.read" },
  {
    label: "Обладнання",
    icon: Cpu,
    href: "/equipment",
    group: "administration",
    permission: "dashboard.read",
    anyOfPermissions: ["equipment.manage"],
  },
  // #1956: the cabinet page has its own Схема tab; the catalog of schemes is an administration tool
  {
    label: "Схеми обладнання",
    icon: Boxes,
    href: "/equipment-layouts",
    group: "administration",
    permission: "dashboard.read",
    anyOfPermissions: ["equipment.manage", "layout.draft.edit"],
  },
  { label: "Налаштування", icon: Settings, href: "/settings", group: "administration" },
];

export const platformNavGroups = [
  { id: "monitoring", label: "Моніторинг" },
  { id: "tests", label: "Випробування" },
  { id: "administration", label: "Адміністрування" },
].map((group) => ({ ...group, items: platformNavItems.filter((item) => item.group === group.id) }));

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  security: Pick<DashboardSecurityModel, "mode" | "state" | "session" | "membership"> | undefined;
  /** @deprecated Active navigation is derived exclusively from the current pathname. */
  activeItem?: string;
  /** @deprecated Navigation uses canonical links; callers only need onClose. */
  onSelect?: (item: string) => void;
}

export function canSeePlatformDestination(security: SidebarProps["security"], href: string): boolean {
  const item = platformNavItems.find((entry) => entry.href === href);
  if (!item) return false;
  if (item.enabled && !item.enabled()) return false;
  if (security?.mode === "demo") return true;
  const membership =
    security?.state === "ready" && security.session && security.membership
      ? security.session.memberships.find(
          (entry) => entry.organizationId === security.membership?.organizationId,
        )
      : null;
  return Boolean(
    membership &&
    (!item.permission || membership.permissions.includes(item.permission)) &&
    (!item.anyOfPermissions ||
      item.anyOfPermissions.some((permission) => membership.permissions.includes(permission))) &&
    (!item.administratorOnly || membership.roles.includes("administrator")),
  );
}

export function Sidebar({ open, onClose, security }: SidebarProps) {
  const pathname = usePathname();
  const navigationId = useId();
  const groups = platformNavGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canSeePlatformDestination(security, item.href)),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <>
      <button
        aria-label="Закрити меню"
        className={clsx(
          "fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-sm transition lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={onClose}
      />
      <aside
        className={clsx(
          "fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col border-r border-cyan-300/[0.08] bg-[linear-gradient(180deg,#07182f_0%,#06142a_58%,#061329_100%)] shadow-[20px_0_60px_rgba(0,0,0,.24)] transition-transform duration-300 lg:translate-x-0 print:hidden",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-[78px] items-center justify-between border-b border-white/[0.055] px-5">
          <BrandLogo />
          <button className="icon-button inline-grid lg:hidden" onClick={onClose} aria-label="Закрити меню">
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 scrollbar-thin overflow-y-auto px-3 py-4" aria-label="Головна навігація">
          {groups.map((group) => (
            <section
              key={group.id}
              aria-labelledby={`${navigationId}-${group.id}`}
              className="mb-4 last:mb-0"
            >
              <h2
                id={`${navigationId}-${group.id}`}
                className="mb-2 px-3 text-[9px] font-semibold tracking-[0.18em] text-slate-500 uppercase"
              >
                {group.label}
              </h2>
              <div className="space-y-1">
                {group.items.map(({ label, icon: Icon, badge, href, planned }) => {
                  const active =
                    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
                  const classes = clsx(
                    "group flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-[12px] font-medium transition",
                    active
                      ? "border-blue-400/45 bg-blue-500/12 text-white shadow-[inset_0_0_22px_rgba(0,119,255,.07)]"
                      : "border-transparent text-slate-400 hover:border-white/[0.055] hover:bg-white/[0.035] hover:text-slate-100",
                  );

                  return (
                    <Link
                      key={label}
                      href={href}
                      className={classes}
                      onClick={(event) => {
                        // #1918: never drop unsaved editor work on in-app navigation without asking
                        if (!confirmLeaveIfUnsaved()) {
                          event.preventDefault();
                          return;
                        }
                        onClose();
                      }}
                      aria-current={active ? "page" : undefined}
                      aria-label={label}
                      aria-describedby={planned ? `${navigationId}-planned` : undefined}
                    >
                      <Icon
                        className={clsx(
                          "h-[17px] w-[17px]",
                          active ? "text-cyan-300" : "text-slate-500 group-hover:text-slate-300",
                        )}
                        strokeWidth={1.8}
                      />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {planned ? (
                        <span
                          id={`${navigationId}-planned`}
                          className="shrink-0 rounded-full border border-slate-400/20 px-1.5 py-0.5 text-[8px] text-slate-400"
                        >
                          Заплановано
                        </span>
                      ) : badge ? (
                        <span className="grid min-w-5 place-items-center rounded-full bg-red-500 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                          {badge}
                        </span>
                      ) : (
                        <ChevronRight
                          className={clsx(
                            "h-3.5 w-3.5 transition",
                            active ? "text-blue-400" : "text-slate-700 opacity-0 group-hover:opacity-100",
                          )}
                        />
                      )}
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </nav>

        <div className="px-4 pb-4">
          <div
            role="region"
            className="rounded-2xl border border-cyan-300/[0.09] bg-cyan-400/[0.035] p-4"
            aria-label="Профіль виконання"
          >
            <div className="flex items-center gap-2.5">
              <div className="grid h-8 w-8 place-items-center rounded-xl bg-cyan-400/10 text-cyan-300">
                <Network className="h-4 w-4" />
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-100">Локальна мережа</p>
                <p className="text-[11px] text-slate-400">Працює без інтернету</p>
              </div>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between px-1 text-[9px] text-slate-700">
            <span>© 2026 NEXOLAB</span>
            <span>v0.1.0</span>
          </div>
        </div>
      </aside>
    </>
  );
}
