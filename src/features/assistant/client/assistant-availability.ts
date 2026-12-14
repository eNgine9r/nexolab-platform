/**
 * #2288 (AI-11): the switch that makes the «AI Асистент» available. It is off unless a build sets
 * `NEXT_PUBLIC_NEXOLAB_ASSISTANT=on`; the release build passes it only when its `assistant` input is `on`, so a production frontend shows no
 * assistant until the owner approves a build with it (AI-11). Off means no menu item, no cabinet entry point and a page
 * that only says the assistant is off.
 */
export function assistantEnabled(
  value: string | undefined = process.env.NEXT_PUBLIC_NEXOLAB_ASSISTANT,
): boolean {
  return value?.trim().toLowerCase() === "on";
}

/** The permissions every assistant tool needs: equipment and telemetry are read with the user's own access. */
export const ASSISTANT_PERMISSIONS = ["dashboard.read", "telemetry.read"] as const;

/** Whether a membership's permissions let its user ask the assistant. */
export function canUseAssistant(permissions: readonly string[] | null | undefined): boolean {
  return ASSISTANT_PERMISSIONS.every((permission) => (permissions ?? []).includes(permission));
}
