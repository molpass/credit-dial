import { describe, expect, it } from 'vitest';
import { activeAlerts, dueAlerts, type AlertInput } from '../src/core/alerts';
import { defaultSettings } from '../src/core/settings';
import { providers } from '../src/providers';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-06T00:00:00Z');
const thresholds = defaultSettings(providers).alerts;

function input(over: Partial<AlertInput>): AlertInput {
  return { providerId: 'x', now: NOW, resetAlert: true, thresholds, ratio: 0.5, resetAt: NOW + 10 * DAY, ...over };
}

describe('reset soon (default: 3 days or less and 30% or more left)', () => {
  it('fires at exactly 3 days and exactly 30%', () => {
    expect(activeAlerts(input({ resetAt: NOW + 3 * DAY, ratio: 0.3 }))).toEqual(['resetSoon']);
  });

  it('does not fire one millisecond before the 3-day window', () => {
    expect(activeAlerts(input({ resetAt: NOW + 3 * DAY + 1, ratio: 0.9 }))).toEqual([]);
  });

  it('does not fire just under 30%', () => {
    expect(activeAlerts(input({ resetAt: NOW + DAY, ratio: 0.299 }))).toEqual([]);
  });

  it('does not fire once the reset time has passed', () => {
    expect(activeAlerts(input({ resetAt: NOW, ratio: 0.9 }))).toEqual([]);
  });

  it('needs both a reset time and an allowance', () => {
    expect(activeAlerts(input({ resetAt: undefined, ratio: 0.9 }))).toEqual([]);
    expect(activeAlerts(input({ resetAt: NOW + DAY, ratio: undefined }))).toEqual([]);
  });

  it('respects the per-provider switch and the global switch', () => {
    expect(activeAlerts(input({ resetAt: NOW + DAY, ratio: 0.9, resetAlert: false }))).toEqual([]);
    expect(
      activeAlerts(input({ resetAt: NOW + DAY, ratio: 0.9, thresholds: { ...thresholds, resetSoon: false } })),
    ).toEqual([]);
  });

  it('uses changed thresholds', () => {
    const custom = { ...thresholds, resetDays: 7, resetMinPercent: 50 };
    expect(activeAlerts(input({ resetAt: NOW + 7 * DAY, ratio: 0.5, thresholds: custom }))).toEqual(['resetSoon']);
    expect(activeAlerts(input({ resetAt: NOW + 7 * DAY, ratio: 0.49, thresholds: custom }))).toEqual([]);
  });
});

describe('low (default: 10% or less left)', () => {
  it('fires at exactly 10% and at 0%', () => {
    expect(activeAlerts(input({ ratio: 0.1 }))).toEqual(['low']);
    expect(activeAlerts(input({ ratio: 0 }))).toEqual(['low']);
  });

  it('does not fire just above 10%', () => {
    expect(activeAlerts(input({ ratio: 0.101 }))).toEqual([]);
  });

  it('does not fire without an allowance', () => {
    expect(activeAlerts(input({ ratio: undefined }))).toEqual([]);
  });
});

describe('thresholds that are not exact in binary floating point', () => {
  it('fires reset soon at exactly 29% (0.29 * 100 is 28.999999999999996)', () => {
    const custom = { ...thresholds, resetMinPercent: 29 };
    expect(activeAlerts(input({ resetAt: NOW + DAY, ratio: 29 / 100, thresholds: custom }))).toEqual(['resetSoon']);
  });

  it('fires low at exactly 7% (0.07 * 100 is 7.000000000000001)', () => {
    const custom = { ...thresholds, lowPercent: 7 };
    expect(activeAlerts(input({ ratio: 7 / 100, thresholds: custom }))).toEqual(['low']);
  });
});

describe('values just outside a threshold', () => {
  it('does not fire low at 7.004% when the threshold is 7%', () => {
    const custom = { ...thresholds, lowPercent: 7 };
    expect(activeAlerts(input({ ratio: 0.07004, thresholds: custom }))).toEqual([]);
  });

  it('does not fire reset soon at 28.996% when the threshold is 29%', () => {
    const custom = { ...thresholds, resetMinPercent: 29 };
    expect(activeAlerts(input({ resetAt: NOW + DAY, ratio: 0.28996, thresholds: custom }))).toEqual([]);
  });

  it('fires at the threshold when the ratio comes from a division', () => {
    const custom = { ...thresholds, lowPercent: 29, resetMinPercent: 29 };
    expect(activeAlerts(input({ resetAt: NOW + DAY, ratio: 87 / 300, thresholds: custom }))).toEqual(['resetSoon', 'low']);
  });
});

describe('unknown reset time and the alert switch', () => {
  it('does not send low again after the switch was turned off and on while the balance stayed low', () => {
    const off = { ...thresholds, low: false };
    const first = dueAlerts(input({ ratio: 0.05, resetAt: undefined }), {});
    expect(first.due).toEqual(['low']);
    const whileOff = dueAlerts(input({ ratio: 0.05, resetAt: undefined, thresholds: off }), first.sent);
    expect(whileOff.due).toEqual([]);
    expect(dueAlerts(input({ ratio: 0.05, resetAt: undefined }), whileOff.sent).due).toEqual([]);
  });

  it('does not arm low again when the ratio is unknown', () => {
    const first = dueAlerts(input({ ratio: 0.05, resetAt: undefined }), {});
    const unknown = dueAlerts(input({ ratio: undefined, resetAt: undefined }), first.sent);
    expect(dueAlerts(input({ ratio: 0.05, resetAt: undefined }), unknown.sent).due).toEqual([]);
  });

  it('arms plan-depleted again only after plan credits came back', () => {
    const depleted = { ratio: undefined, resetAt: undefined, planRemaining: 0, purchasedRemaining: 5 };
    const first = dueAlerts(input(depleted), {});
    expect(first.due).toEqual(['planDepleted']);
    const off = dueAlerts(input({ ...depleted, thresholds: { ...thresholds, planDepleted: false } }), first.sent);
    expect(dueAlerts(input(depleted), off.sent).due).toEqual([]);
    const refilled = dueAlerts(input({ ...depleted, planRemaining: 2250 }), first.sent);
    expect(dueAlerts(input(depleted), refilled.sent).due).toEqual(['planDepleted']);
  });
});

describe('plan credits used up', () => {
  it('fires when plan credits are 0 and purchased credits remain', () => {
    expect(activeAlerts(input({ ratio: undefined, planRemaining: 0, purchasedRemaining: 37 }))).toEqual(['planDepleted']);
  });

  it('does not fire while plan credits remain or when nothing was purchased', () => {
    expect(activeAlerts(input({ ratio: undefined, planRemaining: 1, purchasedRemaining: 37 }))).toEqual([]);
    expect(activeAlerts(input({ ratio: undefined, planRemaining: 0, purchasedRemaining: 0 }))).toEqual([]);
  });

  it('does not fire for services that do not split credits', () => {
    expect(activeAlerts(input({ ratio: 0.5 }))).toEqual([]);
  });
});

describe('once per reset cycle', () => {
  it('sends an alert once and stays quiet for the rest of the cycle', () => {
    const first = dueAlerts(input({ ratio: 0.05 }), {});
    expect(first.due).toEqual(['low']);
    const second = dueAlerts(input({ ratio: 0.02, now: NOW + DAY }), first.sent);
    expect(second.due).toEqual([]);
  });

  it('sends it again in the next cycle', () => {
    const first = dueAlerts(input({ ratio: 0.05 }), {});
    const next = dueAlerts(input({ ratio: 0.05, now: NOW + 11 * DAY, resetAt: NOW + 40 * DAY }), first.sent);
    expect(next.due).toEqual(['low']);
  });

  it('tracks each kind and each provider separately', () => {
    const a = dueAlerts(input({ providerId: 'a', ratio: 0.05 }), {});
    const b = dueAlerts(input({ providerId: 'b', ratio: 0.05 }), a.sent);
    expect(b.due).toEqual(['low']);
    const both = dueAlerts(input({ providerId: 'a', ratio: 0, planRemaining: 0, purchasedRemaining: 5 }), b.sent);
    expect(both.due).toEqual(['planDepleted']);
  });

  it('does not change the map it was given', () => {
    const sent = {};
    dueAlerts(input({ ratio: 0.05 }), sent);
    expect(sent).toEqual({});
  });

  it('sends again without a known reset time once the balance has recovered', () => {
    const first = dueAlerts(input({ ratio: 0.05, resetAt: undefined }), {});
    const recovered = dueAlerts(input({ ratio: 0.9, resetAt: undefined }), first.sent);
    expect(recovered.due).toEqual([]);
    expect(dueAlerts(input({ ratio: 0.05, resetAt: undefined }), recovered.sent).due).toEqual(['low']);
  });

  it('does not send again in a known cycle after the balance recovered', () => {
    const first = dueAlerts(input({ ratio: 0.05 }), {});
    const recovered = dueAlerts(input({ ratio: 0.9 }), first.sent);
    expect(dueAlerts(input({ ratio: 0.05 }), recovered.sent).due).toEqual([]);
  });

  it('sends once when the reset time is unknown', () => {
    const first = dueAlerts(input({ ratio: 0.05, resetAt: undefined }), {});
    expect(first.due).toEqual(['low']);
    expect(dueAlerts(input({ ratio: 0.05, resetAt: undefined }), first.sent).due).toEqual([]);
  });
});
