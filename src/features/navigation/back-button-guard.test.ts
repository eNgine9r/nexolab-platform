import { describe, expect, it } from "vitest";

import {
  BACK_GUARD_BASE_KEY,
  BACK_GUARD_STATE_KEY,
  createBackButtonGuard,
  LEAVE_ANSWER_LIFETIME_MS,
  type BackGuardEnvironment,
} from "./back-button-guard";

const QUESTION = "Є незбережені зміни. Залишити сторінку й відкинути їх?";

/** A browser history: moves are queued like in a browser and arrive when `settle()` is called. */
function browser(start: string[]) {
  const entries = start.map((href) => ({ href, state: null as unknown }));
  let index = entries.length - 1;
  let listener: ((state: unknown) => void) | null = null;
  const queued: number[] = [];
  const questions: string[] = [];
  let answer = false;
  let clock = 1_800_000_000_000;
  const environment: BackGuardEnvironment = {
    href: () => entries[index].href,
    state: () => entries[index].state,
    length: () => entries.length,
    replaceState: (state, href) => {
      entries[index] = { href, state };
    },
    pushState: (state, href) => {
      entries.splice(index + 1);
      entries.push({ href, state });
      index = entries.length - 1;
    },
    back: () => void queued.push(-1),
    confirm: (message) => {
      questions.push(message);
      return answer;
    },
    onPopState: (next) => {
      listener = next;
    },
    now: () => clock,
  };
  const settle = () => {
    while (queued.length > 0) {
      const next = index + queued.shift()!;
      if (next < 0 || next >= entries.length) continue;
      index = next;
      listener?.(entries[index].state);
    }
  };
  return {
    environment,
    questions,
    answerWith: (value: boolean) => {
      answer = value;
    },
    /** The user presses Back or Forward. */
    press: (delta: -1 | 1) => {
      queued.push(delta);
      settle();
    },
    /** The application opens another page (a link): a new entry, no popstate. */
    open: (href: string) => environment.pushState({ router: true }, href),
    /** The application replaces the address of the current page: the same entry, the router's own state. */
    replace: (href: string) => {
      entries[index] = { href, state: { router: true } };
    },
    /** Time passes. */
    wait: (ms: number) => {
      clock += ms;
    },
    href: () => entries[index].href,
    length: () => entries.length,
    index: () => index,
    stateAt: (at: number) => entries[at].state,
    state: () => entries[index].state,
  };
}

type Page = ReturnType<typeof browser>;

function guarded(start: string[], existing?: Page) {
  const page = existing ?? browser(start);
  let unsaved = false;
  const guard = createBackButtonGuard(page.environment, {
    hasUnsavedChanges: () => unsaved,
    message: QUESTION,
  });
  return {
    page,
    guard,
    edit: () => {
      const first = !unsaved;
      unsaved = true;
      if (first) guard.arm();
    },
    save: () => {
      unsaved = false;
    },
  };
}

describe("back button guard (#2208)", () => {
  it("adds nothing to the history while nothing is unsaved", () => {
    const { page } = guarded(["/overview", "/scheme"]);
    expect(page.length()).toBe(2);
    page.press(-1);
    expect(page.href()).toBe("/overview");
    expect(page.questions).toEqual([]);
  });

  it("asks on Back with unsaved work; a refusal keeps the page and stays armed", () => {
    const { page, guard, edit } = guarded(["/overview", "/scheme"]);
    edit();
    expect(page.length()).toBe(3);
    // the extra entry and the page entry below it carry the mark of one pair
    const pair = (page.state() as Record<string, unknown>)[BACK_GUARD_STATE_KEY];
    expect(typeof pair).toBe("string");
    expect(page.stateAt(1)).toEqual({ [BACK_GUARD_BASE_KEY]: pair });

    page.answerWith(false);
    page.press(-1);
    expect(page.questions).toEqual([QUESTION]);
    expect(page.href()).toBe("/scheme");
    expect(guard.leaveConfirmed()).toBe(false);

    // a second Back asks again: the guard is armed again
    page.press(-1);
    expect(page.questions).toEqual([QUESTION, QUESTION]);
    expect(page.href()).toBe("/scheme");
    expect(page.length()).toBe(3);
  });

  it("goes back for the user after an agreement, with one question", () => {
    const { page, edit } = guarded(["/overview", "/scheme"]);
    edit();
    page.answerWith(true);
    page.press(-1);
    expect(page.questions).toEqual([QUESTION]);
    expect(page.href()).toBe("/overview");
  });

  it("tells the page that leaving was agreed until the move arrives, so the browser does not ask again", () => {
    const { page, guard, edit } = guarded(["/overview", "/scheme"]);
    edit();
    const seen: boolean[] = [];
    const back = page.environment.back;
    page.environment.back = () => {
      seen.push(guard.leaveConfirmed());
      back();
    };
    page.answerWith(true);
    page.press(-1);
    expect(seen).toEqual([true]);
    // the move inside the document has arrived: the answer is used up
    expect(guard.leaveConfirmed()).toBe(false);
  });

  it("passes Back on without a question after the work is saved", () => {
    const { page, edit, save } = guarded(["/overview", "/scheme"]);
    edit();
    save();
    page.press(-1);
    expect(page.questions).toEqual([]);
    expect(page.href()).toBe("/overview");
  });

  it("does not add a second entry when the page is edited again after a save", () => {
    const { page, edit, save } = guarded(["/overview", "/scheme"]);
    edit();
    save();
    edit();
    expect(page.length()).toBe(3);
    page.answerWith(false);
    page.press(-1);
    expect(page.questions).toEqual([QUESTION]);
    expect(page.href()).toBe("/scheme");
  });

  it("leaves Forward onto the page alone", () => {
    const { page, edit, save } = guarded(["/overview", "/scheme"]);
    edit();
    save();
    page.press(-1);
    expect(page.href()).toBe("/overview");
    page.press(1);
    expect(page.href()).toBe("/scheme");
    expect(page.questions).toEqual([]);
  });

  it("after a link was followed, Back returns to the page and then past it", () => {
    const { page, edit, save } = guarded(["/overview", "/scheme"]);
    edit();
    save();
    page.open("/charts");
    page.press(-1);
    expect(page.href()).toBe("/scheme");
    page.press(-1);
    expect(page.href()).toBe("/overview");
    expect(page.questions).toEqual([]);
  });

  it("asks again after the page was left by a link and opened by another one", () => {
    const { page, edit, save } = guarded(["/overview", "/scheme"]);
    edit();
    save();
    // links add entries without any event: the extra entry is no longer the current one
    page.open("/charts");
    page.open("/scheme");
    edit();
    page.answerWith(false);
    page.press(-1);
    expect(page.questions).toEqual([QUESTION]);
    expect(page.href()).toBe("/scheme");
    // and an agreement goes back to the page the operator came from
    page.answerWith(true);
    page.press(-1);
    expect(page.questions).toEqual([QUESTION, QUESTION]);
    expect(page.href()).toBe("/charts");
  });

  it("does not return to the first address of a page the application has replaced", () => {
    // a new record: edited at /new, saved — the wizard moves to the address of the saved record
    const { page, edit, save } = guarded(["/equipment", "/onboarding/new"]);
    edit();
    save();
    page.replace("/onboarding/42");
    // not edited again: Back goes to the page the wizard was opened from
    page.press(-1);
    expect(page.href()).toBe("/equipment");
    expect(page.questions).toEqual([]);
  });

  it("skips that first address also after the saved record was edited again", () => {
    const { page, edit, save } = guarded(["/equipment", "/onboarding/new"]);
    edit();
    save();
    page.replace("/onboarding/42");
    edit();
    page.answerWith(true);
    page.press(-1);
    // one question, and the operator is on the page the wizard was opened from — not in an empty wizard
    expect(page.questions).toEqual([QUESTION]);
    expect(page.href()).toBe("/equipment");
    // Forward from there is an ordinary move: nothing is skipped and nothing is asked
    page.press(1);
    expect(page.href()).toBe("/onboarding/new");
    expect(page.questions).toEqual([QUESTION]);
  });

  it("does not take a page left by a link for a replaced one", () => {
    // cabinet A edited and saved; B opened by a link, edited and saved; A opened again by a link and only
    // looked at; C opened by a link, edited and saved
    const { page, edit, save } = guarded(["/overview", "/cabinet/a"]);
    edit();
    save();
    page.open("/cabinet/b");
    edit();
    save();
    page.open("/cabinet/a");
    page.open("/cabinet/c");
    edit();
    save();
    // Back from C shows A, the page the operator came from — not B
    page.press(-1);
    expect(page.href()).toBe("/cabinet/a");
    expect(page.questions).toEqual([]);
    // and further back: B (its extra entry shows the same page), then A as it was edited, then the start
    page.press(-1);
    expect(page.href()).toBe("/cabinet/b");
    page.press(-1);
    expect(page.href()).toBe("/cabinet/a");
    page.press(-1);
    expect(page.href()).toBe("/overview");
    expect(page.questions).toEqual([]);
  });

  it("recognises its own entry after the page was reloaded on it", () => {
    const first = guarded(["/overview", "/scheme"]);
    first.edit();
    first.save();
    const lengthBefore = first.page.length();
    // a reload: the history stays, the guard starts anew
    const reloaded = guarded([], first.page);
    reloaded.edit();
    expect(first.page.length()).toBe(lengthBefore);
    first.page.answerWith(false);
    first.page.press(-1);
    expect(first.page.href()).toBe("/scheme");
  });

  it("does not keep an agreement alive when Back has nowhere to go", () => {
    // the editor is the first page of the tab
    const { page, guard, edit } = guarded(["/scheme"]);
    edit();
    page.answerWith(true);
    page.press(-1);
    expect(page.questions).toEqual([QUESTION]);
    expect(page.href()).toBe("/scheme");
    // the answer counts for the moment a leave would take…
    expect(guard.leaveConfirmed()).toBe(true);
    page.wait(LEAVE_ANSWER_LIFETIME_MS + 1);
    // …and then the browser's own question protects the work again
    expect(guard.leaveConfirmed()).toBe(false);
  });

  it("forgets an agreement when the page is shown again", () => {
    const { page, guard, edit } = guarded(["/overview", "/scheme"]);
    edit();
    page.environment.back = () => undefined; // the move leaves the document and never arrives here
    page.answerWith(true);
    page.press(-1);
    expect(guard.leaveConfirmed()).toBe(true);
    guard.forgetAnswer();
    expect(guard.leaveConfirmed()).toBe(false);
  });
});
