import type { CardView, ErrorKind, ProviderSettings } from '../shared/types';
import type { Provider, Usage } from '../providers/types';
import { nextReset } from './reset';

/** What the app remembers about one provider between queries. */
export interface ProviderState {
  usage?: Usage;
  fetchedAt?: number;
  error?: ErrorKind;
  loading: boolean;
}

/**
 * Monthly allowance. In order: the number the user typed (manual providers), what the service
 * reports, the provider's fallback. The fallback must come last: it describes one plan only.
 */
export function effectiveLimit(provider: Provider, settings: ProviderSettings, usage: Usage): number | undefined {
  const limit = (provider.manual ? settings.monthlyQuota : undefined) ?? usage.limit ?? provider.manual?.defaultMonthlyQuota;
  return limit !== undefined && limit > 0 ? limit : undefined;
}

/**
 * Share of the monthly allowance that is left, 0..1.
 * Services that split plan and purchased credits compare plan credits only, because purchased
 * credits are not part of the monthly allowance.
 */
export function remainingRatio(limit: number | undefined, usage: Usage): number | undefined {
  if (limit === undefined) return undefined;
  const left = usage.planRemaining ?? usage.remaining;
  return Math.min(1, Math.max(0, left / limit));
}

export function effectiveResetAt(
  provider: Provider,
  settings: ProviderSettings,
  usage: Usage,
  now: number,
): number | undefined {
  if (usage.resetAt !== undefined) return usage.resetAt;
  if (!provider.manual || !settings.resetAnchor) return undefined;
  return nextReset(
    { anchor: settings.resetAnchor, cycle: settings.resetCycle ?? provider.manual.defaultCycle, clock: provider.manual.resetClock },
    new Date(now),
  )?.getTime();
}

export function toCard(provider: Provider, settings: ProviderSettings, state: ProviderState, now: number): CardView {
  const card: CardView = {
    id: provider.id,
    name: provider.name,
    enabled: settings.enabled,
    authKind: provider.auth.kind,
    unit: provider.unit,
    fetchedAt: state.fetchedAt,
    error: state.error,
    loading: state.loading,
  };
  const usage = state.usage;
  if (!usage) return card;
  const limit = effectiveLimit(provider, settings, usage);
  return {
    ...card,
    plan: usage.plan,
    remaining: usage.remaining,
    limit,
    ratio: remainingRatio(limit, usage),
    planRemaining: usage.planRemaining,
    purchasedRemaining: usage.purchasedRemaining,
    resetAt: effectiveResetAt(provider, settings, usage, now),
  };
}
