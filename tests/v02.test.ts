import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { activeAlerts, dueAlerts, type AlertInput } from '../src/core/alerts';
import { effectiveLimit, effectiveReset, toCard } from '../src/core/cards';
import { monthlyResetInPeriod, needsCycleFetch, nextCycleReset, nextMonthly, observedReset } from '../src/core/cycle';
import { stringsFor } from '../src/core/i18n';
import { defaultSettings, normalizeSettings } from '../src/core/settings';
import { Engine } from '../src/main/engine';
import type { SecretStore } from '../src/main/secrets';
import { providers } from '../src/providers';
import { firecrawl } from '../src/providers/firecrawl';
import { cycleFromGrants, higgsfield, parseTransactions, subscriptionGrants } from '../src/providers/higgsfield';
import { runway } from '../src/providers/runway';
import type { Cycle, FetchContext, McpToolResult } from '../src/providers/types';
import { movedOrder, pageOf, sourceText } from '../src/renderer/format';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const t = (iso: string) => Date.parse(iso);
const defaults = defaultSettings(providers);
const grant = (iso: string, credits = 3000, name = 'Subscription Credits') => ({
  display_name: name,
  credits,
  action: 'grant',
  created_at: iso,
});
const spend = (iso: string) => ({ display_name: 'Image model', credits: -2, action: 'spend', created_at: iso });

describe('Higgsfield subscription grants', () => {
  it('reads one page from structured content and from the text table', () => {
    const structured = parseTransactions({ text: '', structured: { items: [grant('2026-12-08T01:43:57Z')], next_cursor: 10 } });
    expect(structured.items).toHaveLength(1);
    expect(structured.next).toBe(10);
    const text = parseTransactions({
      text: 'items[2]{display_name,credits,action,created_at}:\n  Subscription Credits,3000,grant,"2026-12-08T01:43:57.298400Z"\n  Image model,-2,spend,"2026-12-08T00:27:45Z"\nnext_cursor: 2',
    });
    expect(subscriptionGrants(text.items)).toEqual([{ credits: 3000, at: t('2026-12-08T01:43:57.298Z') }]);
    expect(text.next).toBe('2');
  });

  it('counts only grants whose name contains "Subscription"', () => {
    const items = [
      grant('2026-12-08T00:00:00Z', 500, 'Bonus Credits'),
      spend('2026-12-07T00:00:00Z'),
      { display_name: 'Subscription Credits', credits: 2, action: 'refund', created_at: '2026-12-06T00:00:00Z' },
      grant('2026-12-05T00:00:00Z', 6000, 'Annual subscription credits'),
    ];
    expect(subscriptionGrants(items)).toEqual([{ credits: 6000, at: t('2026-12-05T00:00:00Z') }]);
  });

  it('uses 30 days with one grant and the gap between two regular grants', () => {
    expect(cycleFromGrants([])).toBeUndefined();
    expect(cycleFromGrants([{ credits: 3000, at: 1000 }])).toEqual({ quota: 3000, anchorAt: 1000, periodMs: 30 * DAY });
    const two = cycleFromGrants([
      { credits: 3000, at: t('2026-12-08T00:00:00Z') },
      { credits: 3000, at: t('2026-11-07T00:00:00Z') },
    ]);
    expect(two).toEqual({ quota: 3000, anchorAt: t('2026-12-08T00:00:00Z'), periodMs: 31 * DAY });
  });

  it('does not take the gap left by a plan change for the cycle', () => {
    const changed = cycleFromGrants([
      { credits: 3000, at: t('2026-12-08T00:00:00Z') },
      { credits: 1200, at: t('2026-11-20T00:00:00Z') },
    ]);
    expect(changed?.periodMs).toBe(30 * DAY);
    expect(changed?.quota).toBe(3000);
  });

  const pager = (pages: unknown[][]) => {
    const calls: Record<string, unknown>[] = [];
    const ctx: FetchContext = {
      fetch,
      callTool: async (name, args = {}): Promise<McpToolResult> => {
        expect(name).toBe('transactions');
        const page = pages[calls.length] ?? [];
        calls.push(args);
        return { text: '', structured: { items: page, next_cursor: calls.length < pages.length ? calls.length * 100 : undefined } };
      },
    };
    return { ctx, calls };
  };

  // CD-V031: no longer stops after 5 pages; reads on to the end of the list or 40 days back.
  const now = t('2026-12-21T00:00:00Z');
  const cycleOf = async (ctx: FetchContext, known?: Cycle) => (await higgsfield.fetchCycle!(ctx, { now, known, sleep: () => Promise.resolve() })).cycle;

  it('reads every page of 100 to the end of the list when no grant is found', async () => {
    const { ctx, calls } = pager(Array.from({ length: 9 }, () => [spend('2026-12-01T00:00:00Z')]));
    expect(await cycleOf(ctx)).toBeUndefined();
    expect(calls).toHaveLength(9);
    expect(calls[0]).toEqual({ size: 100 });
    expect(calls[1]).toEqual({ size: 100, cursor: 100 });
  });

  it('stops as soon as two grants are found, or the list ends', async () => {
    const two = pager([[grant('2026-12-08T00:00:00Z')], [grant('2026-11-08T00:00:00Z')], [spend('2026-10-01T00:00:00Z')]]);
    expect((await cycleOf(two.ctx))?.periodMs).toBe(30 * DAY);
    expect(two.calls).toHaveLength(2);
    const one = pager([[grant('2026-12-08T00:00:00Z')]]);
    expect(await cycleOf(one.ctx)).toEqual({ quota: 3000, anchorAt: t('2026-12-08T00:00:00Z'), periodMs: 30 * DAY });
    expect(one.calls).toHaveLength(1);
  });

  it('reads one page when the newest grant is the stored one', async () => {
    const known = { quota: 3000, anchorAt: t('2026-12-08T00:00:00Z'), periodMs: 31 * DAY };
    const { ctx, calls } = pager([[grant('2026-12-08T00:00:00Z')], [spend('2026-11-30T00:00:00Z')], [grant('2026-11-07T00:00:00Z')]]);
    expect(await cycleOf(ctx, known)).toBe(known);
    expect(calls).toHaveLength(1);
  });

  it('stops at the time of the stored grant when only a refund raised the balance', async () => {
    const known = { quota: 3000, anchorAt: t('2026-12-08T00:00:00Z'), periodMs: 30 * DAY };
    // The stored grant has scrolled off the first page; the second page is already older than it.
    const pages = [[spend('2026-12-20T00:00:00Z')], [spend('2026-12-07T00:00:00Z')], [grant('2026-11-08T00:00:00Z')]];
    const { ctx, calls } = pager(pages);
    expect(await cycleOf(ctx, known)).toBe(known);
    expect(calls).toHaveLength(2);
  });

  it('calls only the two read-only tools', async () => {
    const names: string[] = [];
    const ctx: FetchContext = {
      fetch,
      callTool: async (name) => {
        names.push(name);
        return name === 'balance' ? { text: 'Credits: 10 | Plan: ultra' } : { text: '', structured: { items: [] } };
      },
    };
    await higgsfield.fetchRaw(ctx);
    await cycleOf(ctx);
    expect(names).toEqual(['balance', 'transactions']);
  });
});

describe('when the records are read again', () => {
  const cycle = { quota: 3000, anchorAt: t('2026-12-08T00:00:00Z'), periodMs: 30 * DAY };
  const now = t('2026-12-20T00:00:00Z');

  it('reads them when nothing is stored, at most once a day', () => {
    expect(needsCycleFetch({}, undefined, 100, now)).toBe(true);
    expect(needsCycleFetch({ cycleCheckedAt: now - HOUR }, 100, 100, now)).toBe(false);
    expect(needsCycleFetch({ cycleCheckedAt: now - DAY }, 100, 100, now)).toBe(true);
  });

  it('reads them when the balance went up', () => {
    expect(needsCycleFetch({ cycle, cycleCheckedAt: now - HOUR }, 100, 100.5, now)).toBe(true);
    expect(needsCycleFetch({ cycle, cycleCheckedAt: now - HOUR }, 100, 100, now)).toBe(false);
    expect(needsCycleFetch({ cycle, cycleCheckedAt: now - HOUR }, 100, 90, now)).toBe(false);
  });

  it('reads them once the computed reset has passed, and not again in the new cycle', () => {
    const reset = t('2027-01-07T00:00:00Z');
    expect(nextCycleReset(cycle, now)).toBe(reset);
    expect(needsCycleFetch({ cycle, cycleCheckedAt: now }, 100, 100, reset - 1)).toBe(false);
    expect(needsCycleFetch({ cycle, cycleCheckedAt: now }, 100, 100, reset)).toBe(true);
    expect(needsCycleFetch({ cycle, cycleCheckedAt: reset + HOUR }, 100, 100, reset + 2 * HOUR)).toBe(false);
  });
});

describe('Runway card and observed reset', () => {
  const settings = defaults.providers.runway;
  const usage = { plan: 'Pro', remaining: 37, planRemaining: 0, purchasedRemaining: 37, limit: 2250 };
  const now = t('2026-12-09T00:00:00Z');

  it('shows plan credits as the big number and purchased credits apart', () => {
    const card = toCard(runway, settings, { usage, loading: false }, now);
    expect(card).toMatchObject({ remaining: 0, limit: 2250, ratio: 0, purchasedRemaining: 37, limitSource: 'service' });
  });

  it('shows no reset date until one is observed or typed', () => {
    expect(toCard(runway, settings, { usage, loading: false }, now).resetAt).toBeUndefined();
    const observedAt = t('2026-12-21T09:10:00Z');
    const observed = toCard(runway, settings, { usage, learned: { observedAt }, loading: false }, t('2026-12-25T00:00:00Z'));
    expect(observed).toMatchObject({ resetAt: t('2027-01-21T09:10:00Z'), resetSource: 'observed' });
    const typed = toCard(runway, { ...settings, resetAnchor: '2026-12-15' }, { usage, learned: { observedAt }, loading: false }, now);
    expect(typed).toMatchObject({ resetAt: t('2026-12-15T00:00:00Z'), resetSource: 'manual' });
  });

  it('observes a reset when plan credits come back to 90% or more', () => {
    const prev = { value: 0, at: now };
    const at = now + HOUR;
    expect(observedReset(prev, { value: 2025, at }, 2250)).toBe(at);
    expect(observedReset(prev, { value: 2024.9, at }, 2250)).toBeUndefined();
    expect(observedReset(prev, { value: 2250, at }, 2250)).toBe(at);
  });

  it('does not observe one without a clear jump', () => {
    const at = now + HOUR;
    // Already at 90% or more: a refund is not a reset, a refill to the full allowance is.
    expect(observedReset({ value: 2100, at: now }, { value: 2102, at }, 2250)).toBeUndefined();
    expect(observedReset({ value: 2100, at: now }, { value: 2250, at }, 2250)).toBe(at);
    expect(observedReset({ value: 950, at: now }, { value: 1000, at }, 1000)).toBe(at);
    expect(observedReset({ value: 950, at: now }, { value: 950, at }, 1000)).toBeUndefined();
    // Already above the allowance (leftover or purchased credits): a small rise is not a reset.
    expect(observedReset({ value: 1050, at: now }, { value: 1051, at }, 1000)).toBeUndefined();
    expect(observedReset({ value: 500, at: now }, { value: 400, at }, 2250)).toBeUndefined();
    expect(observedReset(undefined, { value: 2250, at }, 2250)).toBeUndefined();
    expect(observedReset({ value: 0, at: now }, { value: 2250, at }, undefined)).toBeUndefined();
    // Checks too far apart cannot date the reset.
    expect(observedReset({ value: 0, at: now }, { value: 2250, at: now + 49 * HOUR }, 2250)).toBeUndefined();
  });

  it('repeats an observed reset on the same day and time every month', () => {
    expect(nextMonthly(t('2026-01-31T12:00:00Z'), t('2026-02-10T00:00:00Z'))).toBe(t('2026-02-28T12:00:00Z'));
    expect(nextMonthly(t('2028-01-31T12:00:00Z'), t('2028-02-10T00:00:00Z'))).toBe(t('2028-02-29T12:00:00Z'));
    expect(nextMonthly(t('2026-01-31T12:00:00Z'), t('2026-02-28T12:00:00Z'))).toBe(t('2026-03-31T12:00:00Z'));
    expect(nextMonthly(t('2026-12-21T09:00:00Z'), t('2026-12-21T09:30:00Z'))).toBe(t('2027-01-21T09:00:00Z'));
  });
});

describe('Firecrawl monthly reset inside the billing period', () => {
  it('counts months from the start of a yearly period', () => {
    const start = t('2026-12-08T03:00:00Z');
    const end = t('2027-12-08T03:00:00Z');
    expect(monthlyResetInPeriod(start, end, t('2026-12-09T00:00:00Z'))).toBe(t('2027-01-08T03:00:00Z'));
    expect(monthlyResetInPeriod(start, end, t('2027-01-08T03:00:00Z'))).toBe(t('2027-02-08T03:00:00Z'));
  });

  it('falls on the last day of a shorter month, leap years included', () => {
    const start = t('2027-10-31T00:00:00Z');
    const end = t('2028-10-31T00:00:00Z');
    expect(monthlyResetInPeriod(start, end, t('2027-11-01T00:00:00Z'))).toBe(t('2027-11-30T00:00:00Z'));
    expect(monthlyResetInPeriod(start, end, t('2028-02-01T00:00:00Z'))).toBe(t('2028-02-29T00:00:00Z'));
  });

  it('uses the end of a period of 35 days or less', () => {
    const start = t('2026-11-14T00:00:00Z');
    expect(monthlyResetInPeriod(start, start + 35 * DAY, t('2026-11-20T00:00:00Z'))).toBe(start + 35 * DAY);
    expect(monthlyResetInPeriod(start, start + 36 * DAY, t('2026-11-20T00:00:00Z'))).toBe(t('2026-12-14T00:00:00Z'));
  });

  it('never goes past the end of the period', () => {
    const start = t('2026-01-15T00:00:00Z');
    const end = t('2027-01-10T00:00:00Z');
    expect(monthlyResetInPeriod(start, end, t('2026-12-20T00:00:00Z'))).toBe(end);
  });

  it('shows the estimate, and an observed reset in its place', () => {
    const usage = firecrawl.parse({
      data: { remainingCredits: 10000, planCredits: 5000, billingPeriodStart: '2026-12-08T03:00:00Z', billingPeriodEnd: '2027-12-08T03:00:00Z' },
    });
    const now = t('2026-12-09T00:00:00Z');
    const estimated = toCard(firecrawl, defaults.providers.firecrawl, { usage, loading: false }, now);
    expect(estimated).toMatchObject({ remaining: 10000, limit: 5000, ratio: 1, resetAt: t('2027-01-08T03:00:00Z'), resetSource: 'estimated' });
    const observed = toCard(firecrawl, defaults.providers.firecrawl, { usage, learned: { observedAt: t('2026-12-05T10:00:00Z') }, loading: false }, now);
    expect(observed).toMatchObject({ resetAt: t('2027-01-05T10:00:00Z'), resetSource: 'observed' });
  });
});

describe('where a value comes from', () => {
  const cycle = { quota: 3000, anchorAt: t('2026-12-08T00:00:00Z'), periodMs: 30 * DAY };
  const now = t('2026-12-09T00:00:00Z');

  it('ranks the allowance: typed, reported, from the records, provider fallback', () => {
    const typed = { ...defaults.providers.runway, monthlyQuota: 900 };
    expect(effectiveLimit(runway, typed, { remaining: 1, limit: 625 }, { cycle })).toEqual({ value: 900, source: 'manual' });
    expect(effectiveLimit(runway, defaults.providers.runway, { remaining: 1, limit: 625 }, { cycle })).toEqual({ value: 625, source: 'service' });
    expect(effectiveLimit(higgsfield, defaults.providers.higgsfield, { remaining: 1 }, { cycle })).toEqual({ value: 3000, source: 'service' });
    expect(effectiveLimit(runway, defaults.providers.runway, { remaining: 1 })).toEqual({ value: 2250, source: 'default' });
    expect(effectiveLimit(higgsfield, defaults.providers.higgsfield, { remaining: 1 })).toBeUndefined();
  });

  it('ranks the reset: typed, reported, from the records, observed, estimated', () => {
    const all = { remaining: 1, resetAt: 111, periodStart: t('2026-12-01T00:00:00Z'), periodEnd: t('2027-12-01T00:00:00Z') };
    const learned = { cycle, observedAt: t('2026-12-02T00:00:00Z') };
    const typed = { ...defaults.providers.higgsfield, resetAnchor: '2026-12-20', resetCycle: 'days30' as const };
    expect(effectiveReset(higgsfield, typed, all, learned, now)?.source).toBe('manual');
    expect(effectiveReset(higgsfield, defaults.providers.higgsfield, all, learned, now)).toEqual({ value: 111, source: 'service' });
    const noReset = { ...all, resetAt: undefined };
    expect(effectiveReset(higgsfield, defaults.providers.higgsfield, noReset, learned, now)).toEqual({ value: t('2027-01-07T00:00:00Z'), source: 'service' });
    expect(effectiveReset(higgsfield, defaults.providers.higgsfield, noReset, { observedAt: learned.observedAt }, now)?.source).toBe('observed');
    expect(effectiveReset(higgsfield, defaults.providers.higgsfield, noReset, {}, now)?.source).toBe('estimated');
    expect(effectiveReset(higgsfield, defaults.providers.higgsfield, { remaining: 1 }, {}, now)).toBeUndefined();
  });

  it('shows Higgsfield from the grant record, capped at 100% when credits are left over', () => {
    const card = toCard(higgsfield, defaults.providers.higgsfield, { usage: { remaining: 3482.5 }, learned: { cycle }, loading: false }, now);
    expect(card).toMatchObject({ remaining: 3482.5, limit: 3000, ratio: 1, limitSource: 'service', resetSource: 'service' });
  });

  it('names the sources on the card in one line', () => {
    const ko = stringsFor('ko');
    expect(sourceText({ limitSource: 'service', resetSource: 'observed' }, ko)).toBe('출처: 제공량 서비스 제공 · 초기화일 관측');
    expect(sourceText({ limitSource: 'manual' }, ko)).toBe('출처: 제공량 직접 입력');
    expect(sourceText({}, ko)).toBe('');
  });
});

describe('alerts in version 0.2', () => {
  const base: AlertInput = {
    providerId: 'runway',
    ratio: 0,
    planRemaining: 0,
    purchasedRemaining: 37,
    resetAt: undefined,
    now: 0,
    resetAlert: true,
    thresholds: defaults.alerts,
  };

  it('sends "plan credits used up" without "credits are low" in the same check', () => {
    expect(activeAlerts(base)).toEqual(['planDepleted']);
    expect(dueAlerts(base, {}).due).toEqual(['planDepleted']);
    // Low is still sent when the plan credits are low but not gone.
    expect(activeAlerts({ ...base, ratio: 0.05, planRemaining: 100 })).toEqual(['low']);
    // And when the "plan credits used up" alert is switched off.
    expect(activeAlerts({ ...base, thresholds: { ...defaults.alerts, planDepleted: false } })).toEqual(['low']);
  });

  it('never sends "reset is near" while the reset date is unknown', () => {
    expect(activeAlerts({ ...base, ratio: 0.9, planRemaining: 2000 })).toEqual([]);
    expect(activeAlerts({ ...base, ratio: 0.9, planRemaining: 2000, resetAt: 2 * DAY })).toEqual(['resetSoon']);
  });

  it('alerts on a prepaid balance at or below the typed amount, and not without one', () => {
    const prepaid: AlertInput = { providerId: 'p', now: 0, resetAlert: false, thresholds: { ...defaults.alerts, low: false }, remaining: 5 };
    expect(activeAlerts(prepaid)).toEqual([]);
    expect(activeAlerts({ ...prepaid, lowAmount: 5 })).toEqual(['low']);
    expect(activeAlerts({ ...prepaid, lowAmount: 4.99 })).toEqual([]);
    // Sent once, then again only after the balance was topped up and fell again.
    const first = dueAlerts({ ...prepaid, lowAmount: 5 }, {});
    expect(dueAlerts({ ...prepaid, lowAmount: 5, remaining: 4 }, first.sent).due).toEqual([]);
    const refilled = dueAlerts({ ...prepaid, lowAmount: 5, remaining: 20 }, first.sent);
    expect(dueAlerts({ ...prepaid, lowAmount: 5, remaining: 3 }, refilled.sent).due).toEqual(['low']);
  });
});

describe('settings from version 0.1', () => {
  // The shape version 0.1 wrote: no schema, no order.
  const v1 = {
    lang: 'auto',
    refreshMinutes: 30,
    launchAtLogin: true,
    alerts: { resetSoon: true, resetDays: 3, resetMinPercent: 30, planDepleted: true, low: true, lowPercent: 10 },
    providers: {
      higgsfield: { enabled: true, resetAnchor: '2026-12-09', resetCycle: 'days30', resetAlert: true },
      runway: { enabled: true, monthlyQuota: 2250, resetAnchor: '2026-12-09', resetCycle: 'monthly', resetAlert: true },
      elevenlabs: { enabled: false, resetAlert: true },
      firecrawl: { resetAlert: true },
    },
  };

  it('keeps the services as they were and adds the new fields', () => {
    const s = normalizeSettings(v1, providers);
    expect(s.schema).toBe(2);
    expect(s.launchAtLogin).toBe(true);
    expect(s.order).toEqual(providers.map((p) => p.id));
    expect(s.providers.higgsfield).toMatchObject({ enabled: true, resetAnchor: '2026-12-09', resetCycle: 'days30' });
    expect(s.providers.runway).toMatchObject({ enabled: true, monthlyQuota: 2250 });
    // Turned off in 0.1 stays off; 0.1 showed a service with no "enabled" field.
    expect(s.providers.elevenlabs.enabled).toBe(false);
    expect(s.providers.firecrawl.enabled).toBe(true);
  });

  it('starts a service that 0.1 did not know turned off', () => {
    const partial = { ...v1, providers: { higgsfield: v1.providers.higgsfield } };
    const s = normalizeSettings(partial, providers);
    expect(s.providers.higgsfield.enabled).toBe(true);
    expect(s.providers.runway.enabled).toBe(false);
  });

  it('starts with every service turned off on a new computer', () => {
    expect(Object.values(defaults.providers).every((p) => !p.enabled)).toBe(true);
    // A 0.2 file without an entry for a service does not turn it on.
    expect(normalizeSettings({ schema: 2, providers: {} }, providers).providers.runway.enabled).toBe(false);
  });

  it('keeps a stored order, drops unknown ids and appends new services', () => {
    const s = normalizeSettings({ schema: 2, order: ['firecrawl', 'gone', 'firecrawl', 'runway'], providers: {} }, providers);
    expect(s.order.slice(0, 2)).toEqual(['firecrawl', 'runway']);
    expect([...s.order].sort()).toEqual(providers.map((p) => p.id).sort());
  });
});

describe('service selection', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function secrets(initial: Record<string, string> = {}): SecretStore {
    const map = new Map(Object.entries(initial));
    return {
      has: (k: string) => map.has(k),
      get: (k: string) => map.get(k),
      set: (k: string, v: string) => void map.set(k, v),
      delete: (k: string) => void map.delete(k),
      deletePrefix: () => undefined,
    } as unknown as SecretStore;
  }

  function engineIn(store: SecretStore, settings?: unknown): { engine: Engine; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'credit-dial-test-'));
    dirs.push(dir);
    if (settings !== undefined) writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings), 'utf8');
    return { engine: new Engine(dir, store, () => undefined, () => undefined, () => undefined), dir };
  }

  const shownIds = (engine: Engine) => engine.cards().filter((c) => c.enabled).map((c) => c.id);

  it('is a first run with nothing shown when there are no settings and no keys', () => {
    const { engine, dir } = engineIn(secrets());
    expect(engine.firstRun).toBe(true);
    expect(shownIds(engine)).toEqual([]);
    expect(existsSync(join(dir, 'settings.json'))).toBe(false);
    // Saving anything ends the first run, so the settings window opens normally next time.
    engine.saveSettings(engine.settings);
    expect(engine.firstRun).toBe(false);
  });

  it('shows only services that are turned on and have a key or login', () => {
    const { engine } = engineIn(secrets({ 'key.firecrawl': 'k' }), { schema: 2, providers: { firecrawl: { enabled: true }, elevenlabs: { enabled: true } } });
    expect(engine.firstRun).toBe(false);
    expect(shownIds(engine)).toEqual(['firecrawl']);
    engine.setApiKey('elevenlabs', 'k2');
    expect(shownIds(engine)).toEqual(['elevenlabs', 'firecrawl']);
    const off = structuredClone(engine.settings);
    off.providers.firecrawl.enabled = false;
    engine.saveSettings(off);
    expect(shownIds(engine)).toEqual(['elevenlabs']);
  });

  it('puts the cards in the order chosen in the settings', () => {
    const { engine } = engineIn(secrets({ 'key.firecrawl': 'k', 'key.elevenlabs': 'k' }), {
      schema: 2,
      order: ['firecrawl', 'elevenlabs'],
      providers: { firecrawl: { enabled: true }, elevenlabs: { enabled: true } },
    });
    expect(shownIds(engine)).toEqual(['firecrawl', 'elevenlabs']);
    engine.saveSettings({ ...engine.settings, order: movedOrder(engine.settings.order, 'firecrawl', 1) });
    expect(shownIds(engine)).toEqual(['elevenlabs', 'firecrawl']);
  });

  it('keeps showing the services of a 0.1 computer that never saved settings', () => {
    const { engine, dir } = engineIn(secrets({ 'key.firecrawl': 'k' }));
    expect(engine.firstRun).toBe(false);
    expect(shownIds(engine)).toEqual(['firecrawl']);
    expect(existsSync(join(dir, 'settings.json'))).toBe(true);
  });

  it('moves a service one place and pages a long list', () => {
    expect(movedOrder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(movedOrder(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
    expect(movedOrder(['a', 'b', 'c'], 'x', 1)).toEqual(['a', 'b', 'c']);
    expect(pageOf([1, 2, 3, 4, 5, 6, 7], 1, 6)).toEqual({ items: [7], index: 1, pages: 2 });
    expect(pageOf([1, 2, 3], 5, 6)).toEqual({ items: [1, 2, 3], index: 0, pages: 1 });
  });
});

describe('prepaid balance', () => {
  // No prepaid service is registered yet; the card format is checked with a stand-in.
  const prepaid = { ...firecrawl, id: 'stand-in', name: 'Stand-in', unit: 'usd' as const, group: 'prepaid' as const, observeReset: false };
  const settings = { enabled: true, resetAlert: false, lowAmount: 5 };

  it('shows the balance alone: no allowance, no bar ratio, no reset', () => {
    const usage = { remaining: 12.34, limit: 100, resetAt: 999, periodStart: 1, periodEnd: 2 };
    const card = toCard(prepaid, settings, { usage, learned: { observedAt: 5 }, loading: false }, 0);
    expect(card).toMatchObject({ group: 'prepaid', unit: 'usd', remaining: 12.34 });
    expect(card.limit).toBeUndefined();
    expect(card.ratio).toBeUndefined();
    expect(card.resetAt).toBeUndefined();
    expect(sourceText(card, stringsFor('en'))).toBe('');
  });

  it('keeps the alert amount for prepaid services only', () => {
    const s = normalizeSettings({ schema: 2, providers: { 'stand-in': { enabled: true, lowAmount: 5, monthlyQuota: 9 }, firecrawl: { lowAmount: 5 } } }, [prepaid, firecrawl]);
    expect(s.providers['stand-in']).toMatchObject({ lowAmount: 5, monthlyQuota: undefined });
    expect(s.providers.firecrawl.lowAmount).toBeUndefined();
    const zero = normalizeSettings({ schema: 2, providers: { 'stand-in': { lowAmount: 0 } } }, [prepaid]);
    expect(zero.providers['stand-in'].lowAmount).toBe(0);
    expect(normalizeSettings({ schema: 2, providers: { 'stand-in': { lowAmount: -1 } } }, [prepaid]).providers['stand-in'].lowAmount).toBeUndefined();
  });
});
