import { describe, expect, it } from 'vitest';
import { toCard } from '../src/core/cards';
import { format, resolveLang, stringsFor } from '../src/core/i18n';
import { defaultSettings, normalizeSettings } from '../src/core/settings';
import { providers } from '../src/providers';
import { elevenlabs } from '../src/providers/elevenlabs';
import { firecrawl } from '../src/providers/firecrawl';
import { higgsfield } from '../src/providers/higgsfield';
import { runway } from '../src/providers/runway';

const NOW = Date.parse('2026-12-05T03:00:00Z');
const defaults = defaultSettings(providers);

describe('toCard', () => {
  it('uses the allowance and reset time the service reports', () => {
    const usage = { plan: 'creator', remaining: 100500, limit: 121000, resetAt: NOW + 86_400_000 };
    const card = toCard(elevenlabs, defaults.providers.elevenlabs, { usage, fetchedAt: NOW, loading: false }, NOW);
    expect(card).toMatchObject({ remaining: 100500, limit: 121000, resetAt: NOW + 86_400_000, plan: 'creator' });
    expect(card.ratio).toBeCloseTo(100500 / 121000);
  });

  it('caps the ratio at 100% when remaining exceeds the plan credits', () => {
    const card = toCard(firecrawl, defaults.providers.firecrawl, { usage: { remaining: 5200, limit: 3000 }, loading: false }, NOW);
    expect(card.ratio).toBe(1);
  });

  it('has no ratio and no reset time for Higgsfield until the user types them', () => {
    const card = toCard(higgsfield, defaults.providers.higgsfield, { usage: { remaining: 1234.5 }, loading: false }, NOW);
    expect(card.limit).toBeUndefined();
    expect(card.ratio).toBeUndefined();
    expect(card.resetAt).toBeUndefined();
  });

  it('computes Higgsfield values from the typed allowance and the 30-day cycle', () => {
    const settings = { ...defaults.providers.higgsfield, monthlyQuota: 6000, resetAnchor: '2026-11-09' };
    const card = toCard(higgsfield, settings, { usage: { remaining: 1500 }, loading: false }, NOW);
    expect(card.ratio).toBe(0.25);
    expect(card.resetAt).toBe(new Date(2026, 11, 9).getTime());
  });

  it('compares Runway plan credits, not purchased credits, with the allowance', () => {
    const usage = { remaining: 1234, planRemaining: 1200, purchasedRemaining: 34, limit: 2250 };
    const card = toCard(runway, defaults.providers.runway, { usage, loading: false }, NOW);
    expect(card.limit).toBe(2250);
    expect(card.ratio).toBeCloseTo(1200 / 2250);
    // The big number has the same basis as the bar: plan credits. Purchased credits stand apart.
    expect(card.remaining).toBe(1200);
    expect(card.purchasedRemaining).toBe(34);
  });

  it('uses the allowance Runway reports for another plan when the user typed none', () => {
    const usage = { plan: 'Standard', remaining: 100, planRemaining: 100, purchasedRemaining: 0, limit: 625 };
    const card = toCard(runway, defaults.providers.runway, { usage, loading: false }, NOW);
    expect(card.limit).toBe(625);
    expect(card.ratio).toBeCloseTo(0.16);
  });

  it('falls back to the Runway Pro allowance only when the response has none', () => {
    const usage = { remaining: 1200, planRemaining: 1200, purchasedRemaining: 0 };
    expect(toCard(runway, defaults.providers.runway, { usage, loading: false }, NOW).limit).toBe(2250);
  });

  it('lets the typed Runway allowance override the reported one and resets at 00:00 UTC', () => {
    const settings = { ...defaults.providers.runway, monthlyQuota: 2400, resetAnchor: '2026-01-09' };
    const usage = { remaining: 1200, planRemaining: 1200, purchasedRemaining: 0, limit: 2250 };
    const card = toCard(runway, settings, { usage, loading: false }, NOW);
    expect(card.ratio).toBe(0.5);
    expect(card.resetAt).toBe(Date.parse('2026-12-09T00:00:00Z'));
  });

  it('keeps the last values next to an error', () => {
    const card = toCard(firecrawl, defaults.providers.firecrawl, { usage: { remaining: 10, limit: 100 }, fetchedAt: 5, error: 'transient', loading: false }, NOW);
    expect(card).toMatchObject({ remaining: 10, fetchedAt: 5, error: 'transient' });
  });

  it('shows only the error when nothing was ever fetched', () => {
    const card = toCard(firecrawl, defaults.providers.firecrawl, { error: 'noKey', loading: false }, NOW);
    expect(card.remaining).toBeUndefined();
    expect(card.error).toBe('noKey');
  });
});

describe('settings', () => {
  it('has the documented defaults', () => {
    expect(defaults.refreshMinutes).toBe(30);
    expect(defaults.alerts).toMatchObject({ resetDays: 3, resetMinPercent: 30, lowPercent: 10 });
    // 2,250 is the fallback of the provider, not a stored setting: a stored value would override
    // what Runway reports for the user's real plan.
    expect(defaults.providers.runway.monthlyQuota).toBeUndefined();
    expect(runway.manual?.defaultMonthlyQuota).toBe(2250);
    expect(defaults.providers.runway.resetCycle).toBe('monthly');
    expect(defaults.providers.higgsfield.monthlyQuota).toBeUndefined();
    expect(defaults.providers.higgsfield.resetCycle).toBe('days30');
  });

  it('turns the reset-soon alert off for ElevenLabs by default because credits roll over', () => {
    expect(defaults.providers.elevenlabs.resetAlert).toBe(false);
    expect(defaults.providers.firecrawl.resetAlert).toBe(true);
  });

  it('returns defaults for missing or damaged input', () => {
    expect(normalizeSettings(undefined, providers)).toEqual(defaults);
    expect(normalizeSettings('broken', providers)).toEqual(defaults);
  });

  it('keeps valid values, clamps numbers and drops invalid ones', () => {
    const s = normalizeSettings(
      {
        lang: 'ko',
        refreshMinutes: 99999,
        launchAtLogin: true,
        alerts: { resetDays: -5, lowPercent: 250, low: false },
        providers: {
          higgsfield: { enabled: false, monthlyQuota: 6000, resetAnchor: '2026-12-09', resetCycle: 'monthly' },
          runway: { monthlyQuota: -1, resetAnchor: 'tomorrow', resetCycle: 'weekly' },
          elevenlabs: { monthlyQuota: 5, resetAnchor: '2026-12-09' },
          unknown: { enabled: true },
        },
      },
      providers,
    );
    expect(s.lang).toBe('ko');
    expect(s.refreshMinutes).toBe(1440);
    expect(s.launchAtLogin).toBe(true);
    expect(s.alerts).toMatchObject({ resetDays: 0, lowPercent: 100, low: false, resetSoon: true });
    expect(s.providers.higgsfield).toMatchObject({ enabled: false, monthlyQuota: 6000, resetAnchor: '2026-12-09', resetCycle: 'monthly' });
    expect(s.providers.runway).toMatchObject({ monthlyQuota: undefined, resetAnchor: undefined, resetCycle: 'monthly' });
    // A typed value overrides what any service reports, so every subscription service keeps it.
    expect(s.providers.elevenlabs).toMatchObject({ monthlyQuota: 5, resetAnchor: '2026-12-09' });
    expect(Object.keys(s.providers)).toEqual(providers.map((p) => p.id));
  });
});

describe('language', () => {
  it('starts in Korean when the operating system language is Korean', () => {
    expect(resolveLang('auto', 'ko-KR')).toBe('ko');
    expect(resolveLang('auto', 'ko')).toBe('ko');
    expect(resolveLang('auto', 'en-US')).toBe('en');
    expect(resolveLang('auto', 'ja')).toBe('en');
  });

  it('follows an explicit choice', () => {
    expect(resolveLang('en', 'ko-KR')).toBe('en');
    expect(resolveLang('ko', 'en-US')).toBe('ko');
  });

  it('has the same keys and placeholders in both languages', () => {
    const en = stringsFor('en');
    const ko = stringsFor('ko');
    expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort());
    const holes = (t: string) => (t.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) expect(holes(ko[key]), key).toEqual(holes(en[key]));
  });

  it('fills placeholders', () => {
    expect(format('Resets in {n} days', { n: 3 })).toBe('Resets in 3 days');
    expect(format('{a} / {b}', { a: 1 })).toBe('1 / {b}');
  });
});
