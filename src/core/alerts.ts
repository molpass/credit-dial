import type { AlertKind, Settings } from '../shared/types';

const DAY_MS = 86_400_000;
/** Absorbs binary rounding of a ratio that sits exactly on a threshold (87 / 300 against 29%). */
const EPSILON = 1e-9;

export interface AlertInput {
  providerId: string;
  /** 0..1 share of the monthly allowance that is left. undefined when unknown. */
  ratio?: number;
  /** Prepaid balances: the balance and the amount at or below which to alert. */
  remaining?: number;
  lowAmount?: number;
  planRemaining?: number;
  purchasedRemaining?: number;
  resetAt?: number;
  now: number;
  /** Per-provider switch for the "reset soon" alert. */
  resetAlert: boolean;
  thresholds: Settings['alerts'];
}

const ALL_KINDS: AlertKind[] = ['resetSoon', 'planDepleted', 'low'];

/**
 * Whether the condition of an alert holds, ignoring the on/off switches.
 * undefined means the values needed to decide are missing.
 */
function conditionHolds(kind: AlertKind, input: AlertInput): boolean | undefined {
  const t = input.thresholds;
  switch (kind) {
    case 'resetSoon':
      if (input.ratio === undefined || input.resetAt === undefined) return undefined;
      return (
        input.resetAt > input.now &&
        input.resetAt - input.now <= t.resetDays * DAY_MS &&
        input.ratio >= t.resetMinPercent / 100 - EPSILON
      );
    case 'planDepleted':
      if (input.planRemaining === undefined) return undefined;
      return input.planRemaining <= 0 && (input.purchasedRemaining ?? 0) > 0;
    case 'low':
      if (input.lowAmount !== undefined) return input.remaining === undefined ? undefined : input.remaining <= input.lowAmount;
      if (input.ratio === undefined) return undefined;
      return input.ratio <= t.lowPercent / 100 + EPSILON;
  }
}

function switchedOn(kind: AlertKind, input: AlertInput): boolean {
  const t = input.thresholds;
  if (kind === 'resetSoon') return t.resetSoon && input.resetAlert;
  if (kind === 'planDepleted') return t.planDepleted;
  // A prepaid balance has its own amount; setting one is what turns its alert on.
  return input.lowAmount !== undefined || t.low;
}

/**
 * Alert kinds that are switched on and whose condition holds right now, without the
 * once-per-cycle filter. "Plan credits used up" already says the allowance is gone, so "credits
 * are low" is left out while it holds.
 */
export function activeAlerts(input: AlertInput): AlertKind[] {
  const active = ALL_KINDS.filter((kind) => switchedOn(kind, input) && conditionHolds(kind, input) === true);
  return active.includes('planDepleted') ? active.filter((kind) => kind !== 'low') : active;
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
  if (input.resetAt === undefined) {
    // No reset time means no cycle to tell apart. An alert is armed again once its condition is
    // known to have ended (the balance recovered), or it would stay silent for ever. A switch
    // turned off, or a value that is missing, is not the condition ending.
    for (const kind of ALL_KINDS) if (conditionHolds(kind, input) === false) delete next[`${input.providerId}:${kind}`];
  }
  for (const kind of activeAlerts(input)) {
    const key = `${input.providerId}:${kind}`;
    if (next[key] === cycle) continue;
    next[key] = cycle;
    due.push(kind);
  }
  return { due, sent: next };
}
