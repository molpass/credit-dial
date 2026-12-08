import type { ResetCycle } from '../shared/types';

export interface ResetRule {
  /** A known reset date, YYYY-MM-DD (past or future). */
  anchor: string;
  cycle: ResetCycle;
  /** Whether the reset happens at 00:00 UTC or at 00:00 local time. */
  clock: 'utc' | 'local';
}

const DAY_MS = 86_400_000;

function parseAnchor(anchor: string): { y: number; m: number; d: number } | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(anchor);
  if (!match) return undefined;
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m || check.getUTCDate() !== d) return undefined;
  return { y, m, d };
}

/** Midnight of a calendar date on the given clock. Month overflow is handled by the caller. */
function midnight(clock: 'utc' | 'local', y: number, m: number, d: number): Date {
  return clock === 'utc' ? new Date(Date.UTC(y, m, d)) : new Date(y, m, d);
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

/**
 * The first reset that is strictly after `now`.
 * monthly: same day of month as the anchor; a day the month does not have falls on its last day.
 * days30: anchor + 30 days × k, counted in calendar days on the rule's clock.
 */
export function nextReset(rule: ResetRule, now: Date): Date | undefined {
  const a = parseAnchor(rule.anchor);
  if (!a) return undefined;

  if (rule.cycle === 'monthly') {
    let y = rule.clock === 'utc' ? now.getUTCFullYear() : now.getFullYear();
    let m = rule.clock === 'utc' ? now.getUTCMonth() : now.getMonth();
    for (let i = 0; i < 3; i++) {
      const candidate = midnight(rule.clock, y, m, Math.min(a.d, daysInMonth(y, m)));
      if (candidate.getTime() > now.getTime()) return candidate;
      m += 1;
      if (m > 11) {
        m = 0;
        y += 1;
      }
    }
    return undefined;
  }

  const anchorTime = midnight(rule.clock, a.y, a.m, a.d).getTime();
  // Estimate k from elapsed time, then step to the exact calendar date (DST-safe on the local clock).
  let k = Math.floor((now.getTime() - anchorTime) / (30 * DAY_MS));
  for (let i = 0; i < 3; i++) {
    const candidate = midnight(rule.clock, a.y, a.m, a.d + 30 * k);
    if (candidate.getTime() > now.getTime()) return candidate;
    k += 1;
  }
  return undefined;
}

/** Whole days left until `resetAt`, rounded up. 0 when the time has passed. */
export function daysUntil(resetAt: number, now: number): number {
  return Math.max(0, Math.ceil((resetAt - now) / DAY_MS));
}
