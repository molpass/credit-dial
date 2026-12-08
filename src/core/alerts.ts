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

const ALL_KINDS: AlertKind[] = ['resetSoon', 'planDepleted', 'low'];

/** Alert kinds whose condition holds right now, without the once-per-cycle filter. */
export function activeAlerts(input: AlertInput): AlertKind[] {
  const t = input.thresholds;
  const out: AlertKind[] = [];
  // Percent with two decimals: 0.29 * 100 is 28.999999999999996 and would miss "29% or more".
  const percent = input.ratio === undefined ? undefined : Math.round(input.ratio * 10_000) / 100;
  if (
    t.resetSoon &&
    input.resetAlert &&
    percent !== undefined &&
    input.resetAt !== undefined &&
    input.resetAt > input.now &&
    input.resetAt - input.now <= t.resetDays * DAY_MS &&
    percent >= t.resetMinPercent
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
  if (t.low && percent !== undefined && percent <= t.lowPercent) {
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
  const active = activeAlerts(input);
  if (input.resetAt === undefined) {
    // No reset time means no cycle to tell apart. An alert whose condition has ended is armed
    // again, or it would stay silent for ever after the first time.
    for (const kind of ALL_KINDS) if (!active.includes(kind)) delete next[`${input.providerId}:${kind}`];
  }
  for (const kind of active) {
    const key = `${input.providerId}:${kind}`;
    if (next[key] === cycle) continue;
    next[key] = cycle;
    due.push(kind);
  }
  return { due, sent: next };
}
