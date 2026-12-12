import type { CardView, ErrorKind, ProviderSettings, ResetCycle, Source } from '../shared/types';
import type { Cycle, Provider, SearchPoint, Usage } from '../providers/types';
import { monthlyResetInPeriod, nextCycleReset, nextMonthly } from './cycle';
import { nextReset } from './reset';

/** What the app learned about a provider's allowance and reset time, beyond the last balance. */
export interface Learned {
  /** From the service's own records (provider.fetchCycle). */
  cycle?: Cycle;
  cycleCheckedAt?: number;
  /** App version of the last search; a new version searches again at once (0.3.0 read only 500 records). */
  cycleVersion?: string;
  /** Where the last search stopped at its call limit; the next one goes on from there. */
  cycleResume?: SearchPoint;
  /** The balance or the plan does not fit the stored grant and no newer grant was found: check it. */
  cycleUnsure?: boolean;
  /** The plan when the stored grant was found; another plan after a new login means another account or plan. */
  cyclePlan?: string;
  /** Time of the check that saw the balance come back up (provider.observeReset). */
  observedAt?: number;
  /** The plan credits last seen before the latest reset, to tell whether the grant has come. */
  preReset?: { at: number; value: number };
}

/** What the app remembers about one provider between queries. */
export interface ProviderState {
  usage?: Usage;
  fetchedAt?: number;
  error?: ErrorKind;
  errorDetail?: string;
  loading: boolean;
  learned?: Learned;
}

export interface Sourced {
  value: number;
  source: Source;
}

/**
 * The amount the card and the alerts are about. Services that split plan and purchased credits
 * use the plan credits: purchased credits are not part of the monthly allowance.
 */
export function basis(usage: Usage): number {
  return usage.planRemaining ?? usage.remaining;
}

/** Reset rule for a date typed by the user, for providers that declare none. */
export function manualDefaults(provider: Provider): { defaultCycle: ResetCycle; resetClock: 'utc' | 'local' } {
  return provider.manual ?? { defaultCycle: 'monthly', resetClock: 'local' };
}

/**
 * Monthly allowance and where it comes from. A number typed by the user wins, because the user
 * typed it to correct the others. Then what the service reports (in the balance response or in
 * its records), then the provider's fallback, which describes one plan only.
 */
export function effectiveLimit(
  provider: Provider,
  settings: ProviderSettings,
  usage: Usage,
  learned: Learned = {},
): Sourced | undefined {
  if (provider.group === 'prepaid') return undefined;
  const candidates: [number | undefined, Source][] = [
    [settings.monthlyQuota, 'manual'],
    [usage.limit, 'service'],
    [learned.cycle?.quota, 'service'],
    [provider.manual?.defaultMonthlyQuota, 'default'],
  ];
  for (const [value, source] of candidates) if (value !== undefined && value > 0) return { value, source };
  return undefined;
}

/** Share of the monthly allowance that is left, 0..1. Leftover credits above the allowance show as 100%. */
export function remainingRatio(limit: number | undefined, usage: Usage): number | undefined {
  if (limit === undefined) return undefined;
  return Math.min(1, Math.max(0, basis(usage) / limit));
}

/**
 * Next reset and where it comes from: a date typed by the user, the service's answer or records,
 * a reset the app observed, and last a monthly date estimated from the billing period.
 * undefined means unknown; no date is made up.
 */
export function effectiveReset(
  provider: Provider,
  settings: ProviderSettings,
  usage: Usage,
  learned: Learned = {},
  now: number,
): Sourced | undefined {
  if (provider.group === 'prepaid') return undefined;
  if (settings.resetAnchor) {
    const d = manualDefaults(provider);
    const at = nextReset(
      { anchor: settings.resetAnchor, cycle: settings.resetCycle ?? d.defaultCycle, clock: d.resetClock },
      new Date(now),
    )?.getTime();
    if (at !== undefined) return { value: at, source: 'manual' };
  }
  if (usage.resetAt !== undefined) return { value: usage.resetAt, source: 'service' };
  const fromRecords = learned.cycle ? nextCycleReset(learned.cycle, now) : undefined;
  if (fromRecords !== undefined) return { value: fromRecords, source: 'service' };
  if (learned.observedAt !== undefined) return { value: nextMonthly(learned.observedAt, now), source: 'observed' };
  if (usage.periodStart !== undefined && usage.periodEnd !== undefined) {
    return { value: monthlyResetInPeriod(usage.periodStart, usage.periodEnd, now), source: 'estimated' };
  }
  return undefined;
}

/** `shown` is false for a service the user turned off or that has no key or login yet. */
export function toCard(
  provider: Provider,
  settings: ProviderSettings,
  state: ProviderState,
  now: number,
  shown = settings.enabled,
): CardView {
  const card: CardView = {
    id: provider.id,
    name: provider.name,
    enabled: shown,
    authKind: provider.auth.kind,
    group: provider.group,
    unit: provider.unit,
    fetchedAt: state.fetchedAt,
    error: state.error,
    loading: state.loading,
  };
  const usage = state.usage;
  if (!usage) {
    // No balance yet after a new login, e.g. while the server refuses it: the stored grant still
    // gives the allowance and the reset date.
    if (!state.learned?.cycle) return card;
    const none: Usage = { remaining: 0 };
    const limit = effectiveLimit(provider, settings, none, state.learned);
    const reset = effectiveReset(provider, settings, none, state.learned, now);
    return { ...card, limit: limit?.value, limitSource: limit?.source, resetAt: reset?.value, resetSource: reset?.source };
  }
  const limit = effectiveLimit(provider, settings, usage, state.learned);
  const reset = effectiveReset(provider, settings, usage, state.learned, now);
  return {
    ...card,
    plan: usage.plan,
    remaining: basis(usage),
    limit: limit?.value,
    limitSource: limit?.source,
    ratio: remainingRatio(limit?.value, usage),
    purchasedRemaining: usage.purchasedRemaining,
    resetAt: reset?.value,
    resetSource: reset?.source,
  };
}
