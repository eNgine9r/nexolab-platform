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

export type BackGuardEnvironment = {
  href(): string;
  /** The state of the current history entry. */
  state(): unknown;
  pushState(state: unknown, href: string): void;
  back(): void;
  confirm(message: string): boolean;
  onPopState(listener: (state: unknown) => void): void;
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
  let leaveConfirmed = false;

  const pushGuardEntry = () => {
    const href = environment.href();
    environment.pushState({ [BACK_GUARD_STATE_KEY]: true }, href);
    guardHref = href;
    onGuardEntry = true;
  };

  const handlePopState = (state: unknown) => {
    // a history move inside this document has arrived: the answer given before it is used up
    leaveConfirmed = false;
    const wasOnGuardEntry = onGuardEntry;
    onGuardEntry = isGuardState(state);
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
      leaveConfirmed = true;
    }
    // nothing unsaved, or the user agreed: do the Back that was asked for
    guardHref = null;
    environment.back();
  };

  return {
    arm() {
      leaveConfirmed = false;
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
      pushGuardEntry();
    },
    leaveConfirmed: () => leaveConfirmed,
    forgetAnswer() {
      leaveConfirmed = false;
    },
  };
}
