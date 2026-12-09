import { describe, expect, it } from "vitest";

import { BACK_GUARD_STATE_KEY, createBackButtonGuard, type BackGuardEnvironment } from "./back-button-guard";

const QUESTION = "Є незбережені зміни. Залишити сторінку й відкинути їх?";

/** A browser history: moves are queued like in a browser and arrive when `settle()` is called. */
function browser(start: string[]) {
  const entries = start.map((href) => ({ href, state: null as unknown }));
  let index = entries.length - 1;
  let listener: ((state: unknown) => void) | null = null;
  const queued: number[] = [];
  const questions: string[] = [];
  let answer = false;
  const environment: BackGuardEnvironment = {
    href: () => entries[index].href,
    state: () => entries[index].state,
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
    href: () => entries[index].href,
    length: () => entries.length,
    index: () => index,
    state: () => entries[index].state,
  };
}

function guarded(start: string[]) {
  const page = browser(start);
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
    expect(page.state()).toEqual({ [BACK_GUARD_STATE_KEY]: true });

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
