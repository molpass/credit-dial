import type { ProviderSettings } from '../shared/types';
import type { Provider, Usage } from '../providers/types';
import { basis, effectiveLimit, effectiveReset, type Learned } from './cards';

const HOUR_MS = 3_600_000;
/** Within this time after a reset, credits that have not come yet may simply be late. */
export const GRANT_GRACE_MS = 48 * HOUR_MS;
/** After the grace time, "check the reset date" is shown until this long after the reset. */
const CHECK_WINDOW_MS = 7 * 24 * HOUR_MS;
/** Plan credits at or above this share of the allowance count as granted. */
const FULL_SHARE = 0.9;

export type PendingGrant = 'waiting' | 'check';

/** The latest reset at or before `now`, no older than `window`. */
export function lastReset(
  provider: Provider,
  settings: ProviderSettings,
  usage: Usage,
  learned: Learned | undefined,
  now: number,
  window = CHECK_WINDOW_MS,
): number | undefined {
  const r = effectiveReset(provider, settings, usage, learned, now - window);
  // A date the service reports is passed on as it is, and may be older than the window.
  return r !== undefined && r.value <= now && r.value >= now - window ? r.value : undefined;
}

/**
 * The reset time has passed but the plan credits have not come back yet.
 * - waiting: up to 48 hours after the reset; grants can be a day late (Runway, 2026-12-09).
 * - check: later than that, when the app saw the balance before the reset and it has not grown.
 * Not shown when the credits were already high before the reset, when no allowance is known, or
 * when no query has worked since the reset (`fetchedAt`): the balance shown is then from before it.
 */
export function pendingGrant(
  provider: Provider,
  settings: ProviderSettings,
  usage: Usage,
  learned: Learned | undefined,
  now: number,
  fetchedAt: number,
): PendingGrant | undefined {
  if (provider.group === 'prepaid') return undefined;
  const limit = effectiveLimit(provider, settings, usage, learned)?.value;
  if (limit === undefined) return undefined;
  const reset = lastReset(provider, settings, usage, learned, now);
  if (reset === undefined || fetchedAt < reset) return undefined;
  const before = learned?.preReset?.at === reset ? learned.preReset.value : undefined;
  const value = basis(usage);
  const refilled = (learned?.observedAt ?? -Infinity) >= reset || (before !== undefined && value > before);
  if (refilled) return undefined;
  if (before !== undefined && before >= limit * FULL_SHARE) return undefined;
  if (value >= limit * FULL_SHARE) return undefined;
  if (now - reset <= GRANT_GRACE_MS) return 'waiting';
  return before !== undefined ? 'check' : undefined;
}
