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

/** What the lower-left corner of a card shows. A known reset date does not depend on the allowance. */
export function footerKind(card: { remaining?: number; limit?: number; resetAt?: number }): 'none' | 'reset' | 'quotaUnknown' | 'resetUnknown' {
  if (card.remaining === undefined) return 'none';
  if (card.resetAt !== undefined) return 'reset';
  return card.limit === undefined ? 'quotaUnknown' : 'resetUnknown';
}
