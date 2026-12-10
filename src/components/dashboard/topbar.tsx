"use client";
import { useAccountOperationPending } from "@/features/security/account-operations";
import Link from "next/link";
import { Bell, LogOut, Menu, Plus } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

import { confirmLeaveIfUnsaved } from "@/features/navigation/unsaved-changes";
import type { SecurityMembership, SecuritySession } from "@/features/security/security-session";

interface TopbarProps {
  title: string;
  onMenuOpen: () => void;
  onCreateSession?: () => void;
  createSessionHref?: string;
  showCreateSession?: boolean;
  showAlerts?: boolean;
  securitySession?: SecuritySession | null;
  selectedMembership?: SecurityMembership | null;
  onOrganizationChange?: (organizationId: string) => void;
  onSignOut?: () => void;
  accountActionsDisabled?: boolean;
  accountActionNotice?: string;
  /** #2224: the page's own action in the existing header row (the Overview: «Налаштувати Огляд»). */
  pageAction?: ReactNode;
}

export function Topbar({
  title,
  onMenuOpen,
  onCreateSession,
  createSessionHref = "/sessions/new",
  showCreateSession = true,
  showAlerts,
  securitySession = null,
  selectedMembership = null,
  onOrganizationChange,
  onSignOut,
  accountActionsDisabled: suppliedAccountActionsDisabled = false,
  accountActionNotice: suppliedAccountActionNotice,
  pageAction,
}: TopbarProps) {
  const pendingOperation = useAccountOperationPending();
  const accountActionsDisabled = suppliedAccountActionsDisabled || pendingOperation;
  const accountActionNotice =
    suppliedAccountActionNotice ??
    (pendingOperation
      ? "Операція з випробуванням триває. Зміна організації та вихід будуть доступні після завершення."
      : undefined);
  // #2148 (#1918): every exit in the top bar asks before unsaved editor work is dropped. The bell sits next to the
  // menu button on a phone, so one wrong tap must not lose sensor positions.
  const keepUnsavedWork = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!confirmLeaveIfUnsaved()) event.preventDefault();
  };
  const createClasses =
    "inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-3.5 text-[11px] font-semibold text-white transition hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300";
  const createContent = (
    <>
      <Plus className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">Нова сесія</span>
    </>
  );
  const identityLabel = securitySession
    ? (securitySession.identity.displayName ??
      securitySession.identity.email ??
      securitySession.identity.subject)
    : null;
  const alertsVisible =
    showAlerts ??
    Boolean(
      securitySession &&
      selectedMembership &&
      securitySession.memberships.some(
        (membership) =>
          membership.organizationId === selectedMembership.organizationId &&
          membership.permissions.includes("alerts.read"),
      ),
    );

  return (
    <header
      data-testid="platform-topbar"
      className="sticky top-0 z-30 flex min-h-[78px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/[0.055] bg-[#07172e]/90 px-4 py-3 backdrop-blur-xl sm:px-5 xl:px-6 print:hidden"
    >
      <button
        type="button"
        className="icon-button inline-grid shrink-0 max-lg:min-h-11 max-lg:min-w-11 lg:hidden"
        onClick={onMenuOpen}
        aria-label="Відкрити меню"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <p className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{title}</p>

      <div className="flex shrink-0 items-center gap-2">
        {pageAction}
        {alertsVisible ? (
          <Link
            href="/alerts"
            onClick={keepUnsavedWork}
            className="icon-button inline-grid max-lg:min-h-11 max-lg:min-w-11"
            aria-label="Відкрити тривоги"
            title="Тривоги"
          >
            <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
          </Link>
        ) : null}
        {showCreateSession ? (
          onCreateSession ? (
            <button
              type="button"
              onClick={() => {
                if (confirmLeaveIfUnsaved()) onCreateSession();
              }}
              className={createClasses}
              aria-label="Нова сесія"
            >
              {createContent}
            </button>
          ) : (
            <Link
              href={createSessionHref}
              onClick={keepUnsavedWork}
              className={createClasses}
              aria-label="Нова сесія"
            >
              {createContent}
            </Link>
          )
        ) : null}
        {onSignOut ? (
          <button
            type="button"
            onClick={() => {
              if (confirmLeaveIfUnsaved()) onSignOut();
            }}
            disabled={accountActionsDisabled}
            className="icon-button inline-grid disabled:cursor-wait disabled:opacity-50 max-lg:min-h-11 max-lg:min-w-11"
            aria-label="Вийти з NEXOLAB"
            title="Вийти з NEXOLAB"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {securitySession ? (
        <div
          data-organization-id={selectedMembership?.organizationId}
          className="flex w-full min-w-0 items-center gap-3 md:w-auto"
        >
          <span className="min-w-0 flex-1 text-left md:max-w-36">
            <span className="block truncate text-[11px] font-medium text-slate-100">{identityLabel}</span>
            {selectedMembership ? (
              <span className="block truncate text-[10px] text-slate-400">
                {selectedMembership.roles.join(", ")}
              </span>
            ) : null}
          </span>
          {selectedMembership ? (
            onOrganizationChange && securitySession.memberships.length > 1 ? (
              <label className="flex min-w-0 items-center">
                <span className="sr-only">Організація</span>
                <select
                  value={selectedMembership.organizationId}
                  disabled={accountActionsDisabled}
                  onChange={(event) => {
                    // the select is controlled, so a refused question leaves the current organization shown
                    if (confirmLeaveIfUnsaved()) onOrganizationChange(event.target.value);
                  }}
                  className="h-10 max-w-48 rounded-xl border border-white/10 bg-[#07172e] px-2 text-xs text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50"
                >
                  {securitySession.memberships.map((membership) => (
                    <option key={membership.organizationId} value={membership.organizationId}>
                      {membership.organizationName}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="max-w-48 truncate text-xs text-slate-400">
                {selectedMembership.organizationName}
              </span>
            )
          ) : null}
        </div>
      ) : null}
      {accountActionNotice ? (
        <p role="status" className="w-full text-xs text-amber-200">
          {accountActionNotice}
        </p>
      ) : null}
    </header>
  );
}
