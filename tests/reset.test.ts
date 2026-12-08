import { describe, expect, it } from 'vitest';
import { daysUntil, nextReset } from '../src/core/reset';

// vitest.config.ts fixes the time zone to Asia/Seoul (UTC+9, no daylight saving time).
const utc = (iso: string) => new Date(`${iso}Z`);
const kst = (iso: string) => new Date(`${iso}+09:00`);

describe('monthly reset on the UTC clock', () => {
  const rule = { anchor: '2026-01-09', cycle: 'monthly', clock: 'utc' } as const;

  it('is this month when the day has not come yet', () => {
    expect(nextReset(rule, utc('2026-12-05T12:00:00'))).toEqual(utc('2026-12-09T00:00:00'));
  });

  it('is next month once the reset time has passed', () => {
    expect(nextReset(rule, utc('2026-12-09T00:00:00'))).toEqual(utc('2027-01-09T00:00:00'));
    expect(nextReset(rule, utc('2026-12-20T00:00:00'))).toEqual(utc('2027-01-09T00:00:00'));
  });

  it('works when the anchor is in the future', () => {
    expect(nextReset({ ...rule, anchor: '2027-06-09' }, utc('2026-12-05T00:00:00'))).toEqual(utc('2026-12-09T00:00:00'));
  });

  it('happens at 09:00 Korean time (00:00 UTC)', () => {
    expect(nextReset(rule, kst('2026-12-09T08:59:59'))).toEqual(kst('2026-12-09T09:00:00'));
    expect(nextReset(rule, kst('2026-12-09T09:00:00'))).toEqual(kst('2027-01-09T09:00:00'));
  });
});

describe('monthly reset at the end of the month', () => {
  const rule = { anchor: '2026-01-31', cycle: 'monthly', clock: 'utc' } as const;

  it('falls on the last day of a shorter month', () => {
    expect(nextReset(rule, utc('2026-02-01T00:00:00'))).toEqual(utc('2026-02-28T00:00:00'));
    expect(nextReset(rule, utc('2026-04-01T00:00:00'))).toEqual(utc('2026-04-30T00:00:00'));
  });

  it('uses February 29 in a leap year', () => {
    expect(nextReset(rule, utc('2028-02-01T00:00:00'))).toEqual(utc('2028-02-29T00:00:00'));
  });

  it('returns to day 31 in a month that has it', () => {
    expect(nextReset(rule, utc('2026-02-28T00:00:00'))).toEqual(utc('2026-03-31T00:00:00'));
  });
});

describe('monthly reset on the local clock', () => {
  const rule = { anchor: '2026-01-09', cycle: 'monthly', clock: 'local' } as const;

  it('happens at local midnight', () => {
    expect(nextReset(rule, kst('2026-12-08T23:59:59'))).toEqual(kst('2026-12-09T00:00:00'));
    expect(nextReset(rule, kst('2026-12-09T00:00:00'))).toEqual(kst('2027-01-09T00:00:00'));
  });

  it('differs from the UTC clock by the time zone offset', () => {
    const now = kst('2026-12-09T05:00:00');
    expect(nextReset(rule, now)).toEqual(kst('2027-01-09T00:00:00'));
    expect(nextReset({ ...rule, clock: 'utc' }, now)).toEqual(kst('2026-12-09T09:00:00'));
  });
});

describe('30-day cycle', () => {
  const rule = { anchor: '2026-05-11', cycle: 'days30', clock: 'local' } as const;

  it('moves the day of the month forward', () => {
    expect(nextReset(rule, kst('2026-05-11T00:00:00'))).toEqual(kst('2026-06-10T00:00:00'));
    expect(nextReset(rule, kst('2026-06-10T00:00:00'))).toEqual(kst('2026-07-10T00:00:00'));
    expect(nextReset(rule, kst('2026-07-10T00:00:00'))).toEqual(kst('2026-08-09T00:00:00'));
  });

  it('returns the anchor itself while it is in the future', () => {
    expect(nextReset(rule, kst('2026-05-01T00:00:00'))).toEqual(kst('2026-05-11T00:00:00'));
  });

  it('counts back from a future anchor', () => {
    expect(nextReset(rule, kst('2026-03-01T00:00:00'))).toEqual(kst('2026-03-12T00:00:00'));
  });

  it('stays on a 30-day grid after many cycles', () => {
    const next = nextReset(rule, kst('2028-01-01T00:00:00'))!;
    const days = (next.getTime() - kst('2026-05-11T00:00:00').getTime()) / 86_400_000;
    expect(days % 30).toBe(0);
    expect(next.getTime()).toBeGreaterThan(kst('2028-01-01T00:00:00').getTime());
    expect(next.getTime() - kst('2028-01-01T00:00:00').getTime()).toBeLessThanOrEqual(30 * 86_400_000);
  });

  it('uses 00:00 UTC on the UTC clock', () => {
    expect(nextReset({ ...rule, clock: 'utc' }, utc('2026-05-11T00:00:00'))).toEqual(utc('2026-06-10T00:00:00'));
  });
});

describe('invalid anchors', () => {
  it('returns undefined', () => {
    for (const anchor of ['', '2026-13-01', '2026-02-30', '12/09/2026']) {
      expect(nextReset({ anchor, cycle: 'monthly', clock: 'utc' }, utc('2026-12-05T00:00:00'))).toBeUndefined();
    }
  });
});

describe('daysUntil', () => {
  const day = 86_400_000;

  it('rounds up to whole days and never goes below zero', () => {
    expect(daysUntil(3 * day, 0)).toBe(3);
    expect(daysUntil(3 * day + 1, 0)).toBe(4);
    expect(daysUntil(1, 0)).toBe(1);
    expect(daysUntil(0, 0)).toBe(0);
    expect(daysUntil(0, day)).toBe(0);
  });
});
