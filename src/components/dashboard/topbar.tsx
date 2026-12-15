"use client";
import { useAccountOperationPending } from "@/features/security/account-operations";
import Link from "next/link";
import { Bell, LogOut, Menu, Plus, ShieldCheck } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

import { AssistantLauncherButton } from "@/components/assistant/assistant-launcher";
import { MyDevicesButton } from "@/components/security/my-devices-button";
import { organizationLabel, roleLabels } from "@/features/security/account-labels";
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

function initials(label: string) {
  const words = label.split("@")[0].trim().split(/\s+/);
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? Array.from(words[words.length - 1])[0] : "";
  return (first + last).toUpperCase();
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
  const roles = selectedMembership?.roles.map((role) => roleLabels[role]).join(", ");
  const organization =
    selectedMembership && securitySession
      ? organizationLabel(selectedMembership, securitySession.memberships)
      : null;
  const canSwitch = onOrganizationChange && securitySession && securitySession.memberships.length > 1;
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
        {/* #2441: the assistant of this page; it shows itself only where the user may use it */}
        <AssistantLauncherButton />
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
      </div>
      {securitySession || onSignOut ? (
        <div
          data-organization-id={selectedMembership?.organizationId}
          className={
            securitySession
              ? "flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-white/10 pt-2 md:w-auto md:max-w-[53%] md:flex-nowrap md:gap-x-2 md:border-t-0 md:border-l md:pt-0 md:pl-2.5 xl:max-w-[56%] xl:gap-x-3 xl:pl-4"
              : "flex shrink-0"
          }
        >
          {identityLabel ? (
            <div className="flex min-w-0 flex-1 items-center gap-2.5 md:flex-initial">
              <span
                aria-hidden="true"
                className="grid size-10 shrink-0 place-items-center rounded-full border border-sky-300/30 bg-linear-to-br from-[#174d73] to-[#0c294d] text-sm font-semibold text-cyan-100"
              >
                {initials(identityLabel)}
              </span>
              <div className="min-w-0 md:max-w-52">
                <span
                  className="block truncate text-[13px] leading-5 font-semibold text-slate-50"
                  title={identityLabel}
                >
                  {identityLabel}
                </span>
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] leading-4">
                  {roles ? (
                    <span className="flex min-w-0 items-center gap-1 text-sky-200" title={roles}>
                      <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0 text-cyan-300" />
                      <span className="truncate">{roles}</span>
                    </span>
                  ) : null}
                  {!canSwitch && organization ? (
                    <span className="truncate text-slate-400" title={organization}>
                      {roles ? (
                        <span aria-hidden="true" className="mr-1.5">
                          ·
                        </span>
                      ) : null}
                      <span>{organization}</span>
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
          {/* #2505: the operator's own sessions and remembered browsers, next to sign-out */}
          {securitySession && onSignOut ? (
            <MyDevicesButton
              organizationId={selectedMembership?.organizationId ?? null}
              disabled={accountActionsDisabled}
              onCurrentEnded={onSignOut}
            />
          ) : null}
          {onSignOut ? (
            <button
              type="button"
              onClick={() => {
                if (confirmLeaveIfUnsaved()) onSignOut();
              }}
              disabled={accountActionsDisabled}
              className="icon-button inline-grid shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50 max-lg:min-h-11 max-lg:min-w-11"
              aria-label="Вийти з NEXOLAB"
              title="Вийти з NEXOLAB"
            >
              <LogOut className="size-[17px]" aria-hidden="true" />
            </button>
          ) : null}
          {selectedMembership && canSwitch ? (
            <label className="min-w-0 basis-full md:basis-auto md:text-xs">
              <span className="sr-only">Організація</span>
              <select
                value={selectedMembership.organizationId}
                disabled={accountActionsDisabled}
                onChange={(event) => {
                  if (confirmLeaveIfUnsaved()) onOrganizationChange(event.target.value);
                }}
                className="h-10 w-full max-w-full truncate rounded-xl border border-white/10 bg-[#07172e] px-2 text-xs text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50 max-lg:min-h-11 md:max-w-40 xl:max-w-44"
              >
                {securitySession.memberships.map((membership) => (
                  <option key={membership.organizationId} value={membership.organizationId}>
                    {organizationLabel(membership, securitySession.memberships)}
                  </option>
                ))}
              </select>
            </label>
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
