/**
 * #2208: the browser's Back button (and the «back» gesture of a phone) inside the application moved away from
 * an editor without a question. A history move cannot be refused, so while there is unsaved work one extra
 * history entry of the same page lies on top: Back then lands on the same page, and only after the question
 * is answered does the guard itself go back for the user.
 *
 * It uses only `history.pushState`, `history.replaceState`, `history.back`, `history.length` and `popstate`.
 * Next.js documents that native `pushState` and `replaceState` are integrated with its router («Native History
 * API» in the linking-and-navigating guide); nothing of the router's internals is touched. The two entries of
 * a guarded page carry a mark of their own — the page's entry and the extra one above it — so decisions are
 * made about entries, not about addresses.
 */
export const BACK_GUARD_STATE_KEY = "__nexolabUnsavedGuard";
export const BACK_GUARD_BASE_KEY = "__nexolabUnsavedGuardBase";

/**
 * How long an agreement to leave counts. Leaving for another document starts at once; when Back has nowhere to
 * go (the page is the first one of the tab) nothing happens, and the agreement must not switch the browser's
 * own question off for the rest of the visit.
 */
export const LEAVE_ANSWER_LIFETIME_MS = 3_000;

/** How many replaced pages are remembered for skipping; more than one visit ever needs. */
const REMEMBERED_REPLACED_PAGES = 20;

export type BackGuardEnvironment = {
  href(): string;
  /** The state of the current history entry. */
  state(): unknown;
  /** The number of entries in the history of the tab. */
  length(): number;
  pushState(state: unknown, href: string): void;
  replaceState(state: unknown, href: string): void;
  back(): void;
  confirm(message: string): boolean;
  onPopState(listener: (state: unknown) => void): void;
  now(): number;
};

export type BackButtonGuard = {
  /** Unsaved work has appeared: make sure the extra entry is on top. */
  arm(): void;
  /** The user has just agreed to leave: the browser's own «leave the site?» question would be a second one. */
  leaveConfirmed(): boolean;
  /** The page was shown again (restored from the browser's page cache): an old answer does not count. */
  forgetAnswer(): void;
};

function mark(state: unknown, key: string): string | null {
  if (typeof state !== "object" || state === null) return null;
  const value = (state as Record<string, unknown>)[key];
  return typeof value === "string" && value !== "" ? value : null;
}

export function createBackButtonGuard(
  environment: BackGuardEnvironment,
  options: { hasUnsavedChanges(): boolean; message: string },
): BackButtonGuard {
  /** The pair (page entry + extra entry) this guard last stood on, and the address it was made for. */
  let pair: string | null = null;
  let pairHref: string | null = null;
  /** The length of the history right after the extra entry of that pair was added. */
  let lengthAtPush = 0;
  /** As far as the guard knows, the current history entry is the extra one. */
  let onGuardEntry = false;
  let listening = false;
  let pairs = 0;
  /** When the user agreed to leave, or null. */
  let leaveConfirmedAt: number | null = null;
  /** The guard itself is going back for the user and has not arrived yet. */
  let passingBack = false;
  /**
   * Pairs whose extra entry the application itself has replaced with another page (the wizard of a new record
   * moves to the address of the saved one). The page entry of such a pair still lies below in the history and
   * would show a page the operator has already left.
   */
  const replacedPairs: string[] = [];

  const pushGuardEntry = (ofPair: string) => {
    const href = environment.href();
    environment.pushState({ [BACK_GUARD_STATE_KEY]: ofPair }, href);
    pair = ofPair;
    pairHref = href;
    onGuardEntry = true;
    lengthAtPush = environment.length();
  };

  const goBackForTheUser = () => {
    passingBack = true;
    environment.back();
  };

  const handlePopState = (state: unknown) => {
    const wasOnGuardEntry = onGuardEntry;
    const leftPair = pair;
    const leftHref = pairHref;
    const landedGuard = mark(state, BACK_GUARD_STATE_KEY);
    const landedBase = mark(state, BACK_GUARD_BASE_KEY);
    onGuardEntry = landedGuard !== null;
    if (landedGuard !== null) {
      pair = landedGuard;
      pairHref = environment.href();
    }

    if (passingBack) {
      // the guard's own Back has arrived on the page entry of a pair that was replaced since: pass on
      if (landedBase !== null && replacedPairs.includes(landedBase)) {
        environment.back();
        return;
      }
      passingBack = false;
    }
    // a history move inside this document has arrived: the answer given before it is used up
    leaveConfirmedAt = null;

    // moved onto an extra entry (from a later page), or a move that does not start from one (Forward onto
    // the page, a move between other pages): nothing to ask and nothing to skip
    if (onGuardEntry || !wasOnGuardEntry || leftPair === null) return;
    // Back from the extra entry lands on the page entry of the same pair. The mark decides; where the router
    // did not keep it, the address does. Anything else is a jump over several entries.
    const ownPageEntry = landedBase !== null ? landedBase === leftPair : environment.href() === leftHref;
    if (!ownPageEntry) return;

    // the same page is still shown
    if (options.hasUnsavedChanges()) {
      if (!environment.confirm(options.message)) {
        pushGuardEntry(leftPair);
        return;
      }
      leaveConfirmedAt = environment.now();
    }
    // nothing unsaved, or the user agreed: do the Back that was asked for
    goBackForTheUser();
  };

  return {
    arm() {
      leaveConfirmedAt = null;
      if (!listening) {
        environment.onPopState(handlePopState);
        listening = true;
      }
      const state = environment.state();
      // Saved and edited again on the same page, or a page reloaded on its extra entry: the entry is already
      // there. (After a save the entry stays in the history; the next Back from it is passed on without a
      // question.) The entry itself is asked, not the memory of it: links add entries without any event.
      const currentGuard = mark(state, BACK_GUARD_STATE_KEY);
      if (currentGuard !== null) {
        pair = currentGuard;
        pairHref = environment.href();
        onGuardEntry = true;
        lengthAtPush = environment.length();
        return;
      }
      // The guard stood on its extra entry, no history move has arrived, the history is as long as it was —
      // and the entry carries no mark any more: the application has replaced it with another page. (A link
      // would have added an entry.) The page entry of that pair is not a page to return to.
      if (onGuardEntry && pair !== null && environment.length() === lengthAtPush) {
        replacedPairs.push(pair);
        if (replacedPairs.length > REMEMBERED_REPLACED_PAGES) replacedPairs.shift();
      }
      // a new pair: mark the page entry, then add the extra one above it
      pairs += 1;
      const next = `${environment.now()}-${pairs}`;
      environment.replaceState({ [BACK_GUARD_BASE_KEY]: next }, environment.href());
      pushGuardEntry(next);
    },
    leaveConfirmed: () => {
      if (leaveConfirmedAt === null) return false;
      const age = environment.now() - leaveConfirmedAt;
      return age >= 0 && age <= LEAVE_ANSWER_LIFETIME_MS;
    },
    forgetAnswer() {
      leaveConfirmedAt = null;
    },
  };
}
