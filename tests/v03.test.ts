// Version 0.3 (CD-V03): temporary failures, login notices, the pending grant line, the card when
// plan credits are 0, the new-version check, the diagnostic record and the 0.2 -> 0.3 upgrade.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectiveReset } from '../src/core/cards';
import { pendingGrant } from '../src/core/pending';
import { defaultSettings, normalizeSettings } from '../src/core/settings';
import { checkDue, compareVersions, newerRelease } from '../src/core/version';
import { clean, DiagnosticLog } from '../src/main/diagnostics';
import { Engine, RETRY_DELAYS_MS, type AlertEvent } from '../src/main/engine';
import type { SecretStore } from '../src/main/secrets';
import { UpdateChecker } from '../src/main/updates';
import { providers } from '../src/providers';
import { elevenlabs } from '../src/providers/elevenlabs';
import { runway } from '../src/providers/runway';
import { amountView } from '../src/renderer/format';

const HOUR = 3_600_000;
const MIN = 60_000;
const t = (iso: string) => Date.parse(iso);
const defaults = defaultSettings(providers);

function fakeSecrets(seed: Record<string, string> = {}): SecretStore {
  const map = new Map(Object.entries(seed));
  return {
    has: (k: string) => map.has(k),
    get: (k: string) => map.get(k),
    set: (k: string, v: string) => void map.set(k, v),
    setMany: (e: [string, string][]) => e.forEach(([k, v]) => map.set(k, v)),
    delete: (k: string) => void map.delete(k),
    deletePrefix: (p: string) => {
      for (const k of [...map.keys()]) if (k.startsWith(p)) map.delete(k);
    },
  } as unknown as SecretStore;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const firecrawlBody = { data: { remainingCredits: 2750, planCredits: 3000, billingPeriodEnd: '2099-01-01T00:00:00.000Z' } };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'credit-dial-v03-'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

function engineWith(ids: string[], secrets = fakeSecrets({ 'key.firecrawl': 'fc', 'key.elevenlabs': 'el' }), notices: string[] = []) {
  const alerts: AlertEvent[] = [];
  const engine = new Engine(dir, secrets, () => undefined, () => undefined, (e) => alerts.push(e), {
    onLoginRequired: (name) => notices.push(name),
  });
  const settings = structuredClone(engine.settings);
  for (const id of ids) settings.providers[id].enabled = true;
  engine.saveSettings(settings);
  return { engine, alerts, notices };
}

describe('temporary failures', () => {
  it('keeps the last values, shows a temporary error and tries again after 1, 5 and 15 minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let calls = 0;
    let fail = false;
    vi.stubGlobal('fetch', () => {
      calls += 1;
      return Promise.resolve(fail ? new Response('busy', { status: 503 }) : json(firecrawlBody));
    });
    const { engine } = engineWith(['firecrawl']);
    await engine.refreshAll();
    const per = calls; // requests in one query
    fail = true;
    await engine.refreshAll();
    const card = engine.cards().find((c) => c.id === 'firecrawl')!;
    expect(card).toMatchObject({ error: 'transient', remaining: 2750 });

    const at = [calls];
    for (const delay of RETRY_DELAYS_MS) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(calls).toBe(at.at(-1));
      await vi.advanceTimersByTimeAsync(1);
      at.push(calls);
    }
    // One query (the same number of requests) at each of 1, 5 and 15 minutes.
    const d = at[1] - at[0];
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThanOrEqual(per);
    expect(at.map((n) => n - at[0])).toEqual([0, d, 2 * d, 3 * d]);
    // After the third retry the usual schedule (in the main process) takes over.
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(calls).toBe(at.at(-1));
  });

  it('starts the retries over after a good query', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let queries = 0;
    let status = 503;
    vi.stubGlobal('fetch', () => {
      queries += 1;
      return Promise.resolve(status === 200 ? json(firecrawlBody) : new Response('x', { status }));
    });
    const { engine } = engineWith(['firecrawl']);
    const card = () => engine.cards().find((c) => c.id === 'firecrawl')!;
    await engine.refreshAll(); // 503: retry in 1 minute
    status = 200;
    await vi.advanceTimersByTimeAsync(MIN); // retry works
    expect(card().error).toBeUndefined();
    status = 503;
    await engine.refreshAll(); // 503 again: the first retry is again 1 minute away, not 5
    const before = queries;
    await vi.advanceTimersByTimeAsync(MIN);
    expect(queries).toBeGreaterThan(before);
  });

  it('names another failure on the card', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('gone', { status: 404 })));
    const { engine } = engineWith(['firecrawl']);
    await engine.refreshAll();
    expect(engine.cards().find((c) => c.id === 'firecrawl')).toMatchObject({ error: 'other', errorDetail: 'HTTP 404' });
  });
});

describe('login required', () => {
  it('keeps the card of a login the server refused, and notifies once', async () => {
    const secrets = fakeSecrets({ 'oauth.higgsfield.needsLogin': '1', 'oauth.higgsfield.client': '{}' });
    const { engine, notices } = engineWith(['higgsfield'], secrets);
    await engine.refreshAll();
    await engine.refreshAll();
    const card = engine.cards().find((c) => c.id === 'higgsfield')!;
    expect(card).toMatchObject({ enabled: true, error: 'loginRequired' });
    expect(notices).toEqual(['Higgsfield']);
    // The record of the notice survives a restart.
    const again = new Engine(dir, secrets, () => undefined, () => undefined, () => undefined, { onLoginRequired: (n) => notices.push(n) });
    await again.refreshAll();
    expect(notices).toEqual(['Higgsfield']);
  });

  it('hides the card after a log out', async () => {
    const secrets = fakeSecrets({ 'oauth.higgsfield.needsLogin': '1' });
    const { engine } = engineWith(['higgsfield'], secrets);
    engine.clearSecret('higgsfield');
    expect(engine.cards().find((c) => c.id === 'higgsfield')!.enabled).toBe(false);
  });
});

describe('pending grant', () => {
  // Runway with a typed reset date: resets on the 9th at 00:00 UTC, allowance 2,250.
  const ps = { ...defaults.providers.runway, enabled: true, resetAnchor: '2026-12-09' };
  const R = t('2027-01-09T00:00:00Z');
  const usage = (plan: number) => ({ remaining: plan + 3000, planRemaining: plan, purchasedRemaining: 3000, limit: undefined });
  const check = (plan: number, now: number, learned = {}) => pendingGrant(runway, ps, usage(plan), learned, now, now);

  it('reads the reset that just passed', () => {
    expect(effectiveReset(runway, ps, usage(0), {}, R - 1)?.value).toBe(R);
  });

  it('waits for up to 48 hours after the reset', () => {
    expect(check(0, R - 1)).toBeUndefined();
    expect(check(0, R + 9 * HOUR)).toBe('waiting');
    expect(check(0, R + 48 * HOUR)).toBe('waiting');
    expect(check(0, R + 48 * HOUR + 1)).toBeUndefined();
  });

  it('asks to check the reset date after 48 hours when the balance before the reset is known', () => {
    expect(check(0, R + 49 * HOUR, { preReset: { at: R, value: 0 } })).toBe('check');
  });

  it('counts 90% of the allowance as granted', () => {
    expect(check(2025, R + HOUR)).toBeUndefined();
    expect(check(2024, R + HOUR)).toBe('waiting');
  });

  it('is not shown when the credits were already high before the reset, or have grown since', () => {
    expect(check(500, R + HOUR, { preReset: { at: R, value: 2100 } })).toBeUndefined();
    expect(check(800, R + HOUR, { preReset: { at: R, value: 100 } })).toBeUndefined();
    expect(check(0, R + HOUR, { observedAt: R + 30 * MIN })).toBeUndefined();
  });

  it('G16: is not shown before a query after the reset has worked', () => {
    expect(pendingGrant(runway, ps, usage(0), {}, R + 9 * HOUR, R - HOUR)).toBeUndefined();
    expect(pendingGrant(runway, ps, usage(0), {}, R + 9 * HOUR, R + HOUR)).toBe('waiting');
  });

  it('G17: an old reset date reported by the service does not keep "check the reset date" for ever', () => {
    const el = { ...defaults.providers.elevenlabs, enabled: true };
    const u = { remaining: 0, limit: 1000, resetAt: R };
    expect(pendingGrant(elevenlabs, el, u, { preReset: { at: R, value: 0 } }, R + 3 * 24 * HOUR, R + 3 * 24 * HOUR)).toBe('check');
    expect(pendingGrant(elevenlabs, el, u, { preReset: { at: R, value: 0 } }, R + 30 * 24 * HOUR, R + 30 * 24 * HOUR)).toBeUndefined();
  });

  it('is never shown for a service without an allowance or a reset', () => {
    expect(pendingGrant(elevenlabs, defaults.providers.elevenlabs, { remaining: 1 }, {}, R, R)).toBeUndefined();
  });

  it('adds "may be pending" to the alerts and remembers the balance before the reset', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(R - HOUR);
    let plan = 0;
    const secrets = fakeSecrets({ 'oauth.runway.tokens': '{}' });
    const { engine, alerts } = engineWith(['runway'], secrets);
    const settings = structuredClone(engine.settings);
    settings.providers.runway.resetAnchor = '2026-12-09';
    engine.saveSettings(settings);
    // Stand-in for the MCP tool: plan credits 0, purchased 3,000.
    const session = (engine as unknown as { sessions: Map<string, { callTool: () => Promise<unknown> }> }).sessions.get('runway')!;
    session.callTool = () =>
      Promise.resolve({ text: '', structured: { planName: 'Pro', credits: { plan, purchased: 3000 } } });
    await engine.refreshAll();
    vi.setSystemTime(R + 9 * HOUR);
    await engine.refreshAll();
    const card = engine.cards().find((c) => c.id === 'runway')!;
    expect(card.error).toBeUndefined();
    expect(card.pendingGrant).toBe('waiting');
    expect(alerts.some((a) => a.kind === 'planDepleted' && a.pendingGrant)).toBe(true);
    const state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(state.last.runway.learned.preReset).toEqual({ at: R, value: 0 });
    // The grant arrives: the line goes away.
    plan = 2250;
    await engine.refreshAll();
    expect(engine.cards().find((c) => c.id === 'runway')!.pendingGrant).toBeUndefined();
  });
});

describe('CD-V03 GPT review round 1 (engine)', () => {
  it('G15: a full refresh asked for during one service\'s retry still queries every service', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let firecrawlFails = true;
    let release: () => void = () => undefined;
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      const id = url.includes('firecrawl') ? 'firecrawl' : 'elevenlabs';
      seen.push(id);
      if (id === 'firecrawl' && firecrawlFails) return new Response('busy', { status: 503 });
      if (id === 'firecrawl') await new Promise<void>((r) => (release = r));
      return id === 'firecrawl'
        ? json(firecrawlBody)
        : json({ tier: 'creator', character_count: 1000, character_limit: 121000, next_character_count_reset_unix: 4102444800 });
    });
    const { engine } = engineWith(['firecrawl', 'elevenlabs']);
    await engine.refreshAll();
    firecrawlFails = false;
    seen.length = 0;
    await vi.advanceTimersByTimeAsync(MIN); // the retry of Firecrawl starts and waits for its answer
    const full = engine.refreshAll(); // the usual 30-minute refresh comes meanwhile
    release();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await full;
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toContain('elevenlabs');
  });
});

describe('card when the plan credits are 0', () => {
  it('shows the purchased credits as the big number and the plan as "0 / allowance"', () => {
    expect(amountView({ remaining: 0, limit: 2250, purchasedRemaining: 3037 })).toEqual({ big: 3037, kind: 'purchased', plan: 0, limit: 2250 });
  });

  it('keeps the plan credits as the big number when 1 or more are left, or nothing was bought', () => {
    expect(amountView({ remaining: 1, limit: 2250, purchasedRemaining: 3037 })).toEqual({ big: 1, kind: 'plan' });
    expect(amountView({ remaining: 0, limit: 2250 })).toEqual({ big: 0, kind: 'plan' });
    expect(amountView({ remaining: 0, limit: 2250, purchasedRemaining: 0 })).toEqual({ big: 0, kind: 'plan' });
  });
});

describe('new version check', () => {
  const release = (tag: string, extra = {}) => ({ tag_name: tag, html_url: `https://github.com/molpass/credit-dial/releases/tag/${tag}`, draft: false, prerelease: false, ...extra });

  it('compares versions', () => {
    expect(compareVersions('0.3.0', '0.3.0')).toBe(0);
    expect(compareVersions('0.3.1', '0.3.0')).toBe(1);
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1);
    expect(compareVersions('0.2.9', '0.3.0')).toBe(-1);
  });

  it('takes a newer published release only', () => {
    expect(newerRelease(release('v0.3.0'), '0.3.0')).toBeUndefined();
    expect(newerRelease(release('v0.2.0'), '0.3.0')).toBeUndefined();
    expect(newerRelease(release('v0.3.1'), '0.3.0')).toEqual({ version: '0.3.1', url: 'https://github.com/molpass/credit-dial/releases/tag/v0.3.1' });
    expect(newerRelease(release('v0.4.0', { prerelease: true }), '0.3.0')).toBeUndefined();
    expect(newerRelease(release('v0.4.0', { draft: true }), '0.3.0')).toBeUndefined();
    expect(newerRelease(release('v0.4.0-beta.1'), '0.3.0')).toBeUndefined();
    expect(newerRelease({ ...release('v0.4.0'), html_url: 'https://example.com/x' }, '0.3.0')).toBeUndefined();
  });

  it('checks once a day, notifies once per version, and stays silent on failure', async () => {
    let now = t('2026-12-12T10:00:00Z');
    const answers: (Response | Error)[] = [json(release('v0.3.1')), new Error('offline'), json(release('v0.3.1')), json(release('v0.3.2'))];
    let calls = 0;
    const fetchFn = (() => {
      const a = answers[calls++];
      return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
    }) as typeof fetch;
    const shown: string[] = [];
    const checker = new UpdateChecker(dir, '0.3.0', (i) => shown.push(i.version), fetchFn, () => now);
    await checker.checkIfDue();
    await checker.checkIfDue(); // same day: no request
    expect(calls).toBe(1);
    now += 24 * HOUR;
    await checker.checkIfDue(); // fails silently
    expect(checker.latest()?.version).toBe('0.3.1');
    now += 24 * HOUR;
    await new UpdateChecker(dir, '0.3.0', (i) => shown.push(i.version), fetchFn, () => now).checkIfDue(); // after a restart
    now += 24 * HOUR;
    await checker.checkIfDue();
    expect(shown).toEqual(['0.3.1', '0.3.2']);
    expect(checkDue(undefined, now)).toBe(true);
  });
});

describe('CD-V03 GPT review round 1 (updates)', () => {
  it('G20: turning the check off while a request is out sends no notification', async () => {
    let answer: (r: Response) => void = () => undefined;
    const fetchFn = (() => new Promise<Response>((r) => (answer = r))) as typeof fetch;
    const shown: string[] = [];
    const checker = new UpdateChecker(dir, '0.3.0', (i) => shown.push(i.version), fetchFn, () => t('2026-12-12T10:00:00Z'));
    const run = checker.checkIfDue();
    checker.stop();
    answer(json({ tag_name: 'v0.3.1', html_url: 'https://github.com/molpass/credit-dial/releases/tag/v0.3.1', draft: false, prerelease: false }));
    await run;
    expect(shown).toEqual([]);
  });
});

describe('CD-V03 GPT review round 2 (updates)', () => {
  const body = { tag_name: 'v0.3.1', html_url: 'https://github.com/molpass/credit-dial/releases/tag/v0.3.1', draft: false, prerelease: false };

  it('G20: turning the check off while the answer\'s body is still coming sends no notification', async () => {
    let finish: (v: unknown) => void = () => undefined;
    const res = { ok: true, json: () => new Promise((r) => (finish = r)) } as unknown as Response;
    const shown: string[] = [];
    const checker = new UpdateChecker(dir, '0.3.0', (i) => shown.push(i.version), (() => Promise.resolve(res)) as typeof fetch, () => t('2026-12-12T10:00:00Z'));
    const run = checker.checkIfDue();
    await Promise.resolve();
    await Promise.resolve();
    checker.stop();
    finish(body);
    await run;
    expect(shown).toEqual([]);
    expect(checker.latest()).toBeUndefined();
  });

  it('G22: a check dropped because it was turned off does not hold back the next one', async () => {
    let answer: (r: Response) => void = () => undefined;
    let calls = 0;
    const fetchFn = (() => {
      calls += 1;
      return calls === 1 ? new Promise<Response>((r) => (answer = r)) : Promise.resolve(json(body));
    }) as typeof fetch;
    const shown: string[] = [];
    const checker = new UpdateChecker(dir, '0.3.0', (i) => shown.push(i.version), fetchFn, () => t('2026-12-12T10:00:00Z'));
    const run = checker.checkIfDue();
    checker.stop();
    answer(json(body));
    await run;
    checker.start(); // turned on again the same day
    await vi.waitFor(() => expect(shown).toEqual(['0.3.1']));
    checker.stop();
  });
});

describe('diagnostic record', () => {
  it('keeps known fields and short codes only', () => {
    const record = clean({
      service: 'higgsfield',
      event: 'refresh',
      ok: false,
      kind: 'rejected',
      code: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop',
      ...({ refresh_token: 'refresh-secret', email: 'a@b.c' } as object),
    } as Parameters<typeof clean>[0]);
    expect(record).toEqual({ service: 'higgsfield', event: 'refresh', ok: false, kind: 'rejected' });
  });

  it('stays at or below 1 MB, dropping the oldest lines', () => {
    const log = new DiagnosticLog(dir);
    writeFileSync(log.file, `${JSON.stringify({ at: 'old', service: 'first' })}\n` + 'x'.repeat(1024 * 1024) + '\n');
    log.add({ service: 'runway', event: 'query', ok: false, kind: 'transient', code: '503' });
    expect(statSync(log.file).size).toBeLessThanOrEqual(1024 * 1024);
    const text = readFileSync(log.file, 'utf8');
    expect(text).not.toContain('"first"');
    expect(text).toContain('"runway"');
  });
});

describe('upgrade from version 0.2', () => {
  it('keeps services, order, keys, logins and the observed reset', () => {
    const v02Settings = {
      schema: 2,
      lang: 'auto',
      refreshMinutes: 30,
      launchAtLogin: true,
      alerts: { resetSoon: true, resetDays: 3, resetMinPercent: 30, planDepleted: true, low: true, lowPercent: 10 },
      order: ['higgsfield', 'runway', 'elevenlabs', 'firecrawl'],
      providers: {
        higgsfield: { enabled: true, resetCycle: 'days30', resetAlert: true },
        runway: { enabled: true, monthlyQuota: 2250, resetCycle: 'monthly', resetAlert: true },
        elevenlabs: { enabled: true, resetCycle: 'monthly', resetAlert: true },
        firecrawl: { enabled: true, resetCycle: 'monthly', resetAlert: true },
      },
    };
    const observedAt = t('2026-12-09T05:48:55Z');
    writeFileSync(join(dir, 'settings.json'), JSON.stringify(v02Settings));
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({
        sent: {},
        last: { runway: { usage: { plan: 'Pro', remaining: 5029, planRemaining: 1992, purchasedRemaining: 3037, limit: 2250 }, fetchedAt: observedAt + HOUR, learned: { observedAt } } },
      }),
    );
    const secrets = fakeSecrets({
      'key.firecrawl': 'fc',
      'key.elevenlabs': 'el',
      'oauth.higgsfield.tokens': '{}',
      'oauth.higgsfield.client': '{}',
      'oauth.runway.tokens': '{}',
    });
    const engine = new Engine(dir, secrets, () => undefined, () => undefined, () => undefined);
    expect(engine.settings).toEqual({ ...normalizeSettings(v02Settings, providers), updateCheck: true });
    expect(engine.settings.order).toEqual(v02Settings.order);
    expect(engine.settings.providers.runway.monthlyQuota).toBe(2250);
    expect(engine.cards().map((c) => [c.id, c.enabled])).toEqual([
      ['higgsfield', true],
      ['runway', true],
      ['elevenlabs', true],
      ['firecrawl', true],
    ]);
    const runwayCard = engine.cards(t('2026-12-12T10:00:00Z')).find((c) => c.id === 'runway')!;
    expect(runwayCard).toMatchObject({ resetSource: 'observed', resetAt: t('2027-01-09T05:48:55Z') });
    expect(existsSync(join(dir, 'settings.json'))).toBe(true);
  });
});
