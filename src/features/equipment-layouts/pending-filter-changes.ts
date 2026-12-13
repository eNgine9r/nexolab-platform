/**
 * #2203: the catalogue keeps its filters in the page address, and the address catches up a moment after a
 * change. A second filter chosen within that moment was built on the old address and wiped the first one.
 * The changes that the address does not show yet are kept here and laid over it.
 */
export type PendingFilterChange = { value: string | null; atMs: number };

/** A change that the address has not shown within this time was not applied and is not kept alive. */
export const PENDING_FILTER_CHANGE_MAX_AGE_MS = 5_000;

/**
 * The address as it will be once the pending changes land. Forgets the changes the address already shows —
 * so a later Back or an outside change of the address is not overridden — and the ones that are too old.
 */
export function withPendingFilterChanges(
  current: URLSearchParams,
  pending: Map<string, PendingFilterChange>,
  nowMs: number,
): URLSearchParams {
  const next = new URLSearchParams(current.toString());
  for (const [parameter, change] of [...pending]) {
    const age = nowMs - change.atMs;
    if (current.get(parameter) === change.value || age < 0 || age > PENDING_FILTER_CHANGE_MAX_AGE_MS) {
      pending.delete(parameter);
      continue;
    }
    if (change.value === null) next.delete(parameter);
    else next.set(parameter, change.value);
  }
  return next;
}
