const LOCAL_ORIGIN = "http://nexolab.invalid";

export function safeLocalReturnTo(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\u0000-\u0020\u007f-\u009f]/.test(value)
  ) {
    return "/";
  }
  try {
    const url = new URL(value, LOCAL_ORIGIN);
    if (url.origin !== LOCAL_ORIGIN) return "/";
    let decodedPath = url.pathname;
    for (let depth = 0; depth < 3; depth++) {
      const next = decodeURIComponent(decodedPath);
      if (next === decodedPath) break;
      decodedPath = next;
    }
    if (
      !decodedPath.startsWith("/") ||
      decodedPath.startsWith("//") ||
      decodedPath.includes("\\") ||
      /[%?#\u0000-\u0020\u007f-\u009f]/.test(decodedPath)
    ) {
      return "/";
    }
    const normalizedPath = new URL(decodedPath, LOCAL_ORIGIN).pathname.replace(/\/+$/, "").toLowerCase();
    if (normalizedPath === "/login" || normalizedPath.startsWith("/login/")) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

export function localLoginHref(returnTo: unknown): string {
  const destination = safeLocalReturnTo(returnTo);
  return destination === "/" ? "/login" : `/login?returnTo=${encodeURIComponent(destination)}`;
}

const GOOGLE_RETURN_KEY = "nexolab.google-sign-in.return-to";
const GOOGLE_RETURN_MAX_AGE_MS = 10 * 60 * 1000;

/** The Google handoff page, carrying the page to come back to when it is not the overview. */
export function googleLoginHref(returnTo: unknown): string {
  const destination = safeLocalReturnTo(returnTo);
  return destination === "/" ? "/login/google" : `/login/google?returnTo=${encodeURIComponent(destination)}`;
}

/**
 * #2505: the page to open after Google sign-in. The address comes from the handoff link. Google may
 * ask for one more action on the way, and that round trip returns without the address, so this tab
 * keeps it for a few minutes. It is only ever a validated path inside this site.
 */
export function resolveGoogleReturnTo(search: string, now: number = Date.now()): string {
  let requested: string[] = [];
  try {
    requested = new URLSearchParams(search).getAll("returnTo");
  } catch {
    requested = [];
  }
  const fromLink = requested.length === 1 ? safeLocalReturnTo(requested[0]) : "/";
  try {
    const storage = window.sessionStorage;
    if (fromLink !== "/") {
      storage.setItem(GOOGLE_RETURN_KEY, JSON.stringify({ path: fromLink, at: now }));
      return fromLink;
    }
    const kept: unknown = JSON.parse(storage.getItem(GOOGLE_RETURN_KEY) ?? "null");
    if (kept && typeof kept === "object") {
      const { path, at } = kept as { path?: unknown; at?: unknown };
      if (typeof at === "number" && now >= at && now - at <= GOOGLE_RETURN_MAX_AGE_MS) {
        return safeLocalReturnTo(path);
      }
    }
    storage.removeItem(GOOGLE_RETURN_KEY);
  } catch {
    // Without tab storage only the address in the link is used.
  }
  return fromLink;
}

export function clearGoogleReturnTo(): void {
  try {
    window.sessionStorage.removeItem(GOOGLE_RETURN_KEY);
  } catch {
    // Nothing was kept.
  }
}

export function replaceAfterLogin(
  returnTo: unknown,
  location: Pick<Location, "replace"> = window.location,
): void {
  location.replace(safeLocalReturnTo(returnTo));
}
