/**
 * #2199: the first save of a new draft moves the page to the address of the saved record, which opens the
 * wizard anew. The step the engineer was on is remembered for that one record and that one reopening, in the
 * tab's own storage; the page address gets no new parameter.
 */
const STEP_KEY = "nexolab.onboarding.step-after-save";

/** The reopening follows the save at once; a note that was not taken in this time belongs to no reopening. */
const STEP_NOTE_MAX_AGE_MS = 60_000;

export function rememberWizardStep(sessionId: string, step: number): void {
  try {
    window.sessionStorage.setItem(STEP_KEY, JSON.stringify({ sessionId, step, at: Date.now() }));
  } catch {
    // storage unavailable: the wizard opens at its first step, as before
  }
}

/** The remembered step of exactly this record, used once; 0 when there is none. */
export function takeRememberedWizardStep(sessionId: string, stepCount: number): number {
  try {
    const stored = window.sessionStorage.getItem(STEP_KEY);
    if (stored === null) return 0;
    window.sessionStorage.removeItem(STEP_KEY);
    const parsed = JSON.parse(stored) as { sessionId?: unknown; step?: unknown; at?: unknown };
    const age = typeof parsed.at === "number" ? Date.now() - parsed.at : Number.NaN;
    return parsed.sessionId === sessionId &&
      age >= 0 &&
      age <= STEP_NOTE_MAX_AGE_MS &&
      typeof parsed.step === "number" &&
      Number.isInteger(parsed.step) &&
      parsed.step >= 0 &&
      parsed.step < stepCount
      ? parsed.step
      : 0;
  } catch {
    return 0;
  }
}
