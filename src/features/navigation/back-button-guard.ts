/**
 * #2208: the browser's Back button (and the «back» gesture of a phone) inside the application moved away from
 * an editor without a question. A history move cannot be refused, so while there is unsaved work one extra
 * history entry of the same page lies on top: Back then lands on the same page, and only after the question
 * is answered does the guard itself go back for the user.
 *
 * It uses only `history.pushState`, `history.back` and `popstate`. Next.js documents that native `pushState`
 * is integrated with its router («Native History API» in the linking-and-navigating guide); nothing of the
 * router's internals is touched.
 */
export const BACK_GUARD_STATE_KEY = "__nexolabUnsavedGuard";

/**
 * How long an agreement to leave counts. Leaving for another document starts at once; when Back has nowhere to
 * go (the page is the first one of the tab) nothing happens, and the agreement must not switch the browser's
 * own question off for the rest of the visit.
 */
export const LEAVE_ANSWER_LIFETIME_MS = 3_000;

/** How many replaced page addresses are remembered for skipping; more than one visit ever needs. */
const REMEMBERED_REPLACED_PAGES = 20;

export type BackGuardEnvironment = {
  href(): string;
  /** The state of the current history entry. */
  state(): unknown;
  pushState(state: unknown, href: string): void;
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

function isGuardState(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[BACK_GUARD_STATE_KEY] === true
  );
}

export function createBackButtonGuard(
  environment: BackGuardEnvironment,
  options: { hasUnsavedChanges(): boolean; message: string },
): BackButtonGuard {
  /** The address of the page the extra entry was added for. */
  let guardHref: string | null = null;
  /** The current history entry is the extra one. */
  let onGuardEntry = false;
  let listening = false;
  /** When the user agreed to leave, or null. */
  let leaveConfirmedAt: number | null = null;
  /** The guard itself is going back for the user and has not arrived yet. */
  let passingBack = false;
  /**
   * Addresses of pages that were guarded and then replaced by the application itself (the wizard of a new
   * record moves to the address of the saved one). Their first entry still lies below in the history and
   * would show a page the operator has already left.
   */
  const replacedPages: string[] = [];

  const goBackForTheUser = () => {
    guardHref = null;
    passingBack = true;
    environment.back();
  };

  const pushGuardEntry = () => {
    const href = environment.href();
    environment.pushState({ [BACK_GUARD_STATE_KEY]: true }, href);
    guardHref = href;
    onGuardEntry = true;
  };

  const handlePopState = (state: unknown) => {
    const wasOnGuardEntry = onGuardEntry;
    onGuardEntry = isGuardState(state);
    if (passingBack) {
      // the guard's own Back has arrived on the first entry of a page that was replaced since: pass on
      if (!onGuardEntry && replacedPages.includes(environment.href())) {
        environment.back();
        return;
      }
      passingBack = false;
    }
    // a history move inside this document has arrived: the answer given before it is used up
    leaveConfirmedAt = null;
    // moved onto the extra entry (from a later page), or a move that does not start from it (Forward onto
    // the page, a move between other pages): nothing to ask and nothing to skip
    if (onGuardEntry || !wasOnGuardEntry) return;
    // a jump over several entries has already shown another page
    if (environment.href() !== guardHref) return;

    // Back from the extra entry: the same page is still shown
    if (options.hasUnsavedChanges()) {
      if (!environment.confirm(options.message)) {
        pushGuardEntry();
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
      // Saved and edited again on the same page: the entry is already there. (After a save the entry stays
      // in the history; the next Back from it is passed on without a question.) The entry itself is asked,
      // not the memory of it: a link followed away and another one back to this page add entries without
      // any event, and the extra entry is then no longer the current one.
      if (isGuardState(environment.state()) && guardHref === environment.href()) {
        onGuardEntry = true;
        return;
      }
      // the page that was guarded before has another address now and its entry carries no mark: the
      // application replaced it. Its first entry below is not a page to return to.
      const here = environment.href();
      if (guardHref !== null && guardHref !== here && !replacedPages.includes(guardHref)) {
        replacedPages.push(guardHref);
        if (replacedPages.length > REMEMBERED_REPLACED_PAGES) replacedPages.shift();
      }
      pushGuardEntry();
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
