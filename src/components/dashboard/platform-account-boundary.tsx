"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  beginAccountOperation,
  isAccountOperationPending,
  useAccountOperationPending,
} from "@/features/security/account-operations";
import { SecurityGate } from "./security-gate";
import { Topbar } from "./topbar";
import { hasPermission } from "@/features/security/security-session";
import { useDashboardSecurity, type DashboardSecurityModel } from "@/hooks/use-dashboard-security";

type PlatformAccount = {
  security: DashboardSecurityModel;
  selectOrganization: (organizationId: string) => void;
  signOut: () => void;
  operationPending: boolean;
  beginOperation: () => () => void;
};
const PlatformAccountContext = createContext<PlatformAccount | null>(null);
export function usePlatformAccount() {
  return useContext(PlatformAccountContext);
}

export function PlatformAccountBoundary({
  children,
  organizationHome,
}: {
  children: ReactNode;
  organizationHome?: string;
}) {
  const security = useDashboardSecurity();
  const router = useRouter();
  const pathname = usePathname();
  const applyOrganization = security.selectOrganization;
  const [pendingOrganization, setPendingOrganization] = useState<string | null>(null);
  const operationPending = useAccountOperationPending();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const switchingOrganization = Boolean(
    security.state === "ready" &&
    pendingOrganization &&
    pendingOrganization !== security.membership?.organizationId,
  );
  useEffect(() => {
    if (switchingOrganization && pendingOrganization && pathname === organizationHome) {
      applyOrganization(pendingOrganization);
    }
  }, [applyOrganization, organizationHome, pathname, pendingOrganization, switchingOrganization]);

  const selectOrganization = (organizationId: string) => {
    if (isAccountOperationPending()) return;
    if (
      organizationId === security.membership?.organizationId ||
      !security.session?.memberships.some((item) => item.organizationId === organizationId)
    )
      return;
    if (organizationHome && pathname !== organizationHome) {
      setPendingOrganization(organizationId);
      router.replace(organizationHome);
    } else {
      applyOrganization(organizationId);
    }
  };
  const signOut = () => {
    if (isAccountOperationPending()) return;
    setSigningOut(true);
    setSignOutError(false);
    void security
      .signOut()
      .then(() => {
        setSigningOut(false);
        router.replace("/login");
      })
      .catch(() => {
        setSigningOut(false);
        setSignOutError(true);
      });
  };
  if (signOutError) {
    return (
      <SecurityGate
        state="signout-error"
        error={null}
        errorCode={null}
        diagnostics={null}
        onRetry={signOut}
      />
    );
  }
  if (signingOut || switchingOrganization) {
    return (
      <SecurityGate
        state="loading"
        error={null}
        errorCode={null}
        diagnostics={null}
        onRetry={security.retry}
      />
    );
  }
  if (security.mode === "live" && (security.state !== "ready" || !security.session || !security.membership)) {
    const state = security.state === "demo" || security.state === "ready" ? "error" : security.state;
    return (
      <SecurityGate
        state={state}
        error={security.error}
        errorCode={security.errorCode}
        diagnostics={security.diagnostics}
        onRetry={security.retry}
      />
    );
  }
  const scope =
    security.mode +
    ":" +
    (security.session?.identity.id ?? "anonymous") +
    ":" +
    (security.membership?.organizationId ?? "demo");
  return (
    <PlatformAccountContext.Provider
      key={scope}
      value={{
        security,
        selectOrganization,
        signOut,
        operationPending,
        beginOperation: beginAccountOperation,
      }}
    >
      {children}
    </PlatformAccountContext.Provider>
  );
}
export function PlatformAccountTopbar({ title, onMenuOpen }: { title: string; onMenuOpen: () => void }) {
  const account = usePlatformAccount();
  const security = account?.security;
  // The door editor embeds creation and returns directly to the new programme.
  const hasEmbeddedWizard = usePathname() === "/doors";
  const canCreateSession = security
    ? security.mode === "demo" ||
      Boolean(
        security.session &&
        security.membership &&
        hasPermission(security.session, security.membership.organizationId, "sessions.manage"),
      )
    : false;
  return (
    <Topbar
      showAlerts={security?.mode === "demo" ? true : undefined}
      title={title}
      onMenuOpen={onMenuOpen}
      showCreateSession={canCreateSession && !hasEmbeddedWizard}
      securitySession={security?.session}
      selectedMembership={security?.membership}
      onOrganizationChange={account?.selectOrganization}
      onSignOut={account?.signOut}
      accountActionsDisabled={account?.operationPending}
      accountActionNotice={
        account?.operationPending
          ? "Операція з випробуванням триває. Зміна організації та вихід будуть доступні після завершення."
          : undefined
      }
    />
  );
}
