import type { Cycle } from '../providers/types';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A balance back at this share of the allowance, after being below it, counts as a reset. */
const OBSERVE_NUMERATOR = 9;
const OBSERVE_DENOMINATOR = 10;
/** Two checks further apart than this cannot date a reset well enough to be stored. */
export const OBSERVE_MAX_GAP_MS = 48 * HOUR_MS;
/** How long to wait before searching the service's records again after finding nothing. */
export const CYCLE_RETRY_MS = DAY_MS;
/** A billing period at most this long is one monthly cycle. */
const ONE_CYCLE_MAX_MS = 35 * DAY_MS;

/** The first anchorAt + periodMs × k that is strictly after `now`. */
export function nextCycleReset(cycle: Cycle, now: number): number | undefined {
  if (!(cycle.periodMs > 0)) return undefined;
  const k = Math.max(1, Math.floor((now - cycle.anchorAt) / cycle.periodMs) + 1);
  return cycle.anchorAt + k * cycle.periodMs;
}

/** `anchor` moved by k calendar months in UTC. A day the month does not have falls on its last day. */
function addMonthsUtc(anchor: number, k: number): number {
  const a = new Date(anchor);
  const y = a.getUTCFullYear();
  const m = a.getUTCMonth() + k;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(
    y,
    m,
    Math.min(a.getUTCDate(), lastDay),
    a.getUTCHours(),
    a.getUTCMinutes(),
    a.getUTCSeconds(),
    a.getUTCMilliseconds(),
  );
}

/** The first "anchor + k months" (k ≥ 1) that is strictly after `now`: same day and time every month. */
export function nextMonthly(anchor: number, now: number): number {
  const a = new Date(anchor);
  const n = new Date(now);
  let k = Math.max(1, (n.getUTCFullYear() - a.getUTCFullYear()) * 12 + n.getUTCMonth() - a.getUTCMonth());
  while (addMonthsUtc(anchor, k) <= now) k += 1;
  return addMonthsUtc(anchor, k);
}

/**
 * Next reset of a monthly allowance inside a billing period that may be a year long.
 * A period of at most 35 days is one cycle and ends at `end`. A longer one resets every month
 * counted from `start`, and never later than `end`.
 */
export function monthlyResetInPeriod(start: number, end: number, now: number): number {
  if (end - start <= ONE_CYCLE_MAX_MS) return end;
  return Math.min(end, nextMonthly(start, now));
}

export interface Sample {
  value: number;
  at: number;
}

/**
 * Reset seen between two checks: the balance went up and is now at 90% or more of the allowance
 * (from 90% or more it must reach the full allowance). Returns the time of the later check, or undefined when no reset can be concluded.
 * A purchase or a bonus that lifts the balance over 90% looks the same and cannot be told apart.
 */
export function observedReset(prev: Sample | undefined, cur: Sample, limit: number | undefined): number | undefined {
  if (!prev || limit === undefined || limit <= 0) return undefined;
  const gap = cur.at - prev.at;
  if (gap <= 0 || gap > OBSERVE_MAX_GAP_MS) return undefined;
  if (cur.value <= prev.value) return undefined;
  const reached = (value: number) => value * OBSERVE_DENOMINATOR >= limit * OBSERVE_NUMERATOR;
  if (!reached(cur.value)) return undefined;
  // From 90% or more, only a refill from below the allowance up to it counts: a refund of a few
  // credits near the top, or above the allowance (leftover or purchased credits), is not a reset.
  return !reached(prev.value) || (prev.value < limit && cur.value >= limit) ? cur.at : undefined;
}

/**
 * Whether to query the service's records for the allowance and reset rhythm again. The balance
 * query runs on every check; this one only when something may have changed:
 * nothing is stored (at most once per CYCLE_RETRY_MS), the balance went up, or the reset that was
 * computed from the stored records has passed.
 */
export function needsCycleFetch(
  learned: { cycle?: Cycle; cycleCheckedAt?: number },
  prevRemaining: number | undefined,
  remaining: number,
  now: number,
): boolean {
  if (prevRemaining !== undefined && remaining > prevRemaining) return true;
  if (!learned.cycle) return learned.cycleCheckedAt === undefined || now - learned.cycleCheckedAt >= CYCLE_RETRY_MS;
  const due = nextCycleReset(learned.cycle, learned.cycleCheckedAt ?? learned.cycle.anchorAt);
  return due !== undefined && due <= now;
}
