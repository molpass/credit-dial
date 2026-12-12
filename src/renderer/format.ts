// Pure helpers of the panel, kept apart from the DOM code so they can be unit-tested.

const DAY_MS = 86_400_000;

export type ResetLabel = { kind: 'past' } | { kind: 'today' } | { kind: 'days'; n: number };

/**
 * How far away a reset is, counted in local calendar days: the panel prints a local date next to
 * it, and "today" must agree with that date.
 */
export function resetLabel(resetAt: number, now: number): ResetLabel {
  if (resetAt <= now) return { kind: 'past' };
  const a = new Date(now);
  const b = new Date(resetAt);
  const n = Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY_MS,
  );
  return n === 0 ? { kind: 'today' } : { kind: 'days', n };
}

const SOURCE_KEYS = {
  service: 'srcService',
  observed: 'srcObserved',
  manual: 'srcManual',
  default: 'srcDefault',
  estimated: 'srcEstimated',
} as const;

/** Short label of where a value comes from. */
export function sourceLabel(source: keyof typeof SOURCE_KEYS, s: Record<string, string>): string {
  return s[SOURCE_KEYS[source]];
}

/** One line naming where the allowance and the reset date come from. Empty when neither is known. */
export function sourceText(
  card: { limitSource?: keyof typeof SOURCE_KEYS; resetSource?: keyof typeof SOURCE_KEYS },
  s: Record<string, string>,
): string {
  const parts: string[] = [];
  if (card.limitSource) parts.push(`${s.srcLimit} ${sourceLabel(card.limitSource, s)}`);
  if (card.resetSource) parts.push(`${s.srcReset} ${sourceLabel(card.resetSource, s)}`);
  return parts.length ? `${s.sources}: ${parts.join(' · ')}` : '';
}

/** What the lower-left corner of a card shows. A known reset date does not depend on the allowance. */
export function footerKind(card: { remaining?: number; limit?: number; resetAt?: number }): 'none' | 'reset' | 'quotaUnknown' | 'resetUnknown' {
  // Without a balance (no check since a new login) a stored reset date is still shown.
  if (card.remaining === undefined) return card.resetAt !== undefined ? 'reset' : 'none';
  if (card.resetAt !== undefined) return 'reset';
  return card.limit === undefined ? 'quotaUnknown' : 'resetUnknown';
}

/** `order` with `id` moved one place up (-1) or down (1). Unchanged when it cannot move. */
export function movedOrder(order: string[], id: string, delta: -1 | 1): string[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const next = [...order];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** One page of a list, with the page index kept inside the range. */
export function pageOf<T>(items: T[], index: number, size: number): { items: T[]; index: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const at = Math.min(pages - 1, Math.max(0, index));
  return { items: items.slice(at * size, (at + 1) * size), index: at, pages };
}

/**
 * The big number of a card. When the plan credits are used up and purchased credits are left,
 * the purchased credits are the number that matters; the plan line then shows "0 / allowance".
 */
export function amountView(card: { remaining?: number; limit?: number; purchasedRemaining?: number }):
  | { big: number; kind: 'plan' }
  | { big: number; kind: 'purchased'; plan: number; limit?: number }
  | undefined {
  if (card.remaining === undefined) return undefined;
  if (card.remaining <= 0 && (card.purchasedRemaining ?? 0) > 0) {
    return { big: card.purchasedRemaining!, kind: 'purchased', plan: card.remaining, limit: card.limit };
  }
  return { big: card.remaining, kind: 'plan' };
}
