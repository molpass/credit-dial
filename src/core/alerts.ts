import type { AlertKind, Settings } from '../shared/types';

const DAY_MS = 86_400_000;

export interface AlertInput {
  providerId: string;
  /** 0..1 share of the monthly allowance that is left. undefined when unknown. */
  ratio?: number;
  planRemaining?: number;
  purchasedRemaining?: number;
  resetAt?: number;
  now: number;
  /** Per-provider switch for the "reset soon" alert. */
  resetAlert: boolean;
  thresholds: Settings['alerts'];
}

/** Alert kinds whose condition holds right now, without the once-per-cycle filter. */
export function activeAlerts(input: AlertInput): AlertKind[] {
  const t = input.thresholds;
  const out: AlertKind[] = [];
  if (
    t.resetSoon &&
    input.resetAlert &&
    input.ratio !== undefined &&
    input.resetAt !== undefined &&
    input.resetAt > input.now &&
    input.resetAt - input.now <= t.resetDays * DAY_MS &&
    input.ratio * 100 >= t.resetMinPercent
  ) {
    out.push('resetSoon');
  }
  if (
    t.planDepleted &&
    input.planRemaining !== undefined &&
    input.planRemaining <= 0 &&
    (input.purchasedRemaining ?? 0) > 0
  ) {
    out.push('planDepleted');
  }
  if (t.low && input.ratio !== undefined && input.ratio * 100 <= t.lowPercent) {
    out.push('low');
  }
  return out;
}

/**
 * Applies "the same alert once per reset cycle".
 * `sent` maps `<provider>:<kind>` to the cycle (the upcoming reset time) it was last sent in.
 * Returns the alerts to show now and the updated map.
 */
export function dueAlerts(
  input: AlertInput,
  sent: Record<string, number>,
): { due: AlertKind[]; sent: Record<string, number> } {
  const cycle = input.resetAt ?? 0;
  const next = { ...sent };
  const due: AlertKind[] = [];
  for (const kind of activeAlerts(input)) {
    const key = `${input.providerId}:${kind}`;
    if (next[key] === cycle) continue;
    next[key] = cycle;
    due.push(kind);
  }
  return { due, sent: next };
}
