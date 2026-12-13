/**
 * #1804 (WP F): one polling rule for every page.
 *
 * - A poll is skipped while the previous one is still running, so a slow Pi never gets overlapping requests.
 * - A hidden browser tab does not poll; when it becomes visible again an overdue poll runs at once, so the page
 *   never shows older data than it would have with plain polling.
 *
 * Returns a stop function for the effect cleanup. The caller keeps doing its own first load.
 */
export function startVisiblePolling(run: () => unknown, intervalMs: number): () => void {
  let stopped = false;
  let inFlight = false;
  let lastStartedAt = Date.now();
  const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

  const tick = () => {
    if (stopped || inFlight || !visible()) return;
    lastStartedAt = Date.now();
    let result: unknown;
    try {
      // called synchronously, so a poll starts exactly on its tick
      result = run();
    } catch {
      return;
    }
    if (!result || typeof (result as PromiseLike<unknown>).then !== "function") return;
    inFlight = true;
    void Promise.resolve(result)
      .catch(() => undefined)
      .finally(() => {
        inFlight = false;
      });
  };
  const onVisibilityChange = () => {
    if (visible() && Date.now() - lastStartedAt >= intervalMs) tick();
  };

  const timer = setInterval(tick, intervalMs);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    stopped = true;
    clearInterval(timer);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
