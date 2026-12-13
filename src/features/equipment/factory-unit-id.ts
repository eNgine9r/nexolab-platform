/**
 * #2199: one source for the address a model is normally found at. The advanced wizard and the quick form both
 * prefill it; the operator can still change it.
 */
const FACTORY_ADDRESS: Readonly<Record<string, number>> = { "danfoss-ak-cc25-pro": 35 };

/** The address a model leaves the factory with, or null when the model has none. */
export function factoryUnitId(profileId: string | null | undefined): number | null {
  return profileId && Object.hasOwn(FACTORY_ADDRESS, profileId) ? FACTORY_ADDRESS[profileId] : null;
}
