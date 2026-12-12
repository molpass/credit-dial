import { describe, expect, it } from 'vitest';
import { footerKind, resetLabel } from '../src/renderer/format';

// vitest.config.mts fixes the time zone to Asia/Seoul.
const kst = (iso: string) => new Date(`${iso}+09:00`).getTime();

describe('resetLabel compares calendar dates, not hours', () => {
  it('says 1 day at 23:00 for a reset at the next midnight', () => {
    expect(resetLabel(kst('2026-12-10T00:00:00'), kst('2026-12-09T23:00:00'))).toEqual({ kind: 'days', n: 1 });
  });

  it('says today at 01:00 for a reset at 23:00 the same day', () => {
    expect(resetLabel(kst('2026-12-09T23:00:00'), kst('2026-12-09T01:00:00'))).toEqual({ kind: 'today' });
  });

  it('counts whole calendar days', () => {
    expect(resetLabel(kst('2026-12-12T09:00:00'), kst('2026-12-09T22:00:00'))).toEqual({ kind: 'days', n: 3 });
    expect(resetLabel(kst('2027-12-09T02:18:07'), kst('2026-12-09T03:06:00'))).toEqual({ kind: 'days', n: 365 });
  });

  it('marks a reset time that has already passed', () => {
    expect(resetLabel(kst('2026-12-09T09:00:00'), kst('2026-12-09T09:00:00'))).toEqual({ kind: 'past' });
    expect(resetLabel(kst('2026-12-01T00:00:00'), kst('2026-12-09T09:00:00'))).toEqual({ kind: 'past' });
  });
});

describe('footerKind', () => {
  it('shows a known reset date even when the allowance is unknown', () => {
    expect(footerKind({ remaining: 10, resetAt: 5 })).toBe('reset');
  });

  it('asks for the allowance first, then for the reset date', () => {
    expect(footerKind({ remaining: 10 })).toBe('quotaUnknown');
    expect(footerKind({ remaining: 10, limit: 100 })).toBe('resetUnknown');
    // CD-V031: no balance after a new login, a stored reset date still shows.
    expect(footerKind({ resetAt: 5 })).toBe('reset');
    expect(footerKind({})).toBe('none');
  });

  it('shows nothing before the first values arrive', () => {
    expect(footerKind({})).toBe('none');
  });
});
