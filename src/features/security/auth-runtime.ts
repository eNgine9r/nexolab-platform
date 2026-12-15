import type { SecurityCredentialProvider } from "./security-session";
import {
  createRuntimeCredentialProvider as createSupabaseCredentialProvider,
  signInWithPassword as signInWithSupabasePassword,
  signOut as signOutSupabase,
  type SupabaseAuthResult,
} from "./supabase-auth";
import {
  createLocalCredentialProvider,
  getLocalSessionRestoreState,
  signInWithLocalPassword,
  signOutLocal,
  type LocalAuthResult,
  type LocalSessionRestoreState,
} from "./local-auth";

export type RuntimeAuthResult = SupabaseAuthResult | LocalAuthResult;

export function runtimeAuthProvider(): string {
  return process.env.NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER?.trim().toLowerCase() || "disabled";
}

export function createRuntimeCredentialProvider(
  apiBaseUrl: string,
  organizationId: string | null,
): SecurityCredentialProvider {
  if (runtimeAuthProvider() === "local") {
    return createLocalCredentialProvider(apiBaseUrl, organizationId);
  }
  return createSupabaseCredentialProvider(organizationId);
}

export async function signInWithPassword(
  apiBaseUrl: string | null,
  usernameOrEmail: string,
  password: string,
  options: { rememberDevice?: boolean } = {},
): Promise<RuntimeAuthResult> {
  if (runtimeAuthProvider() === "local") {
    if (!apiBaseUrl) {
      return { ok: false, status: null };
    }
    return signInWithLocalPassword(apiBaseUrl, usernameOrEmail, password, options);
  }
  return signInWithSupabasePassword(usernameOrEmail, password);
}

/** #2505: why a missing session is not yet a reason to ask for a sign-in. */
export function runtimeSessionRestoreState(): LocalSessionRestoreState {
  return runtimeAuthProvider() === "local" ? getLocalSessionRestoreState() : "idle";
}

export async function signOut(apiBaseUrl: string | null): Promise<void> {
  if (runtimeAuthProvider() === "local") {
    if (apiBaseUrl) {
      await signOutLocal(apiBaseUrl);
    }
    return;
  }
  await signOutSupabase();
}
