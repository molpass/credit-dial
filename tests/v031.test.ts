// Version 0.3.1 (CD-V031): the Higgsfield subscription grant is found further back than 500 records,
// and a stored grant survives a new login.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine, type AlertEvent } from '../src/main/engine';
import { LoginRequiredError } from '../src/main/mcpOAuth';
import type { SecretStore } from '../src/main/secrets';
import { higgsfield } from '../src/providers/higgsfield';
import type { FetchContext, McpToolResult } from '../src/providers/types';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-12T11:00:00Z');

type Item = { display_name: string; credits: number; action: string; created_at: string };

/**
 * A transaction list, newest first, one record every `stepMs`, with subscription grants at the
 * given positions. The fake tool pages it like Higgsfield: `cursor` is a position, `size` <= 100.
 */
function transactions(count: number, grants: number[], stepMs = MIN, newest = NOW - MIN, timeOf?: (i: number) => number) {
  const items: Item[] = Array.from({ length: count }, (_, i) => {
    const at = new Date(timeOf ? timeOf(i) : newest - i * stepMs).toISOString();
    return grants.includes(i)
      ? { display_name: 'Subscription Credits', credits: 3000, action: 'grant', created_at: at }
      : { display_name: 'Image generation', credits: -2, action: 'spend', created_at: at };
  });
  const calls: Record<string, unknown>[] = [];
  const ctx: FetchContext = {
    fetch,
    callTool: async (name, args = {}): Promise<McpToolResult> => {
      expect(name).toBe('transactions');
      calls.push(args);
      const size = Number(args.size);
      expect(size).toBeLessThanOrEqual(100);
      const cursor = Number(args.cursor ?? 0);
      const page = items.slice(cursor, cursor + size);
      return { text: '', structured: { items: page, next_cursor: cursor + size < items.length ? cursor + size : undefined } };
    },
  };
  const at = (i: number) => Date.parse(items[i].created_at);
  return { ctx, calls, at };
}

const search = (ctx: FetchContext, more: Record<string, unknown> = {}) =>
  higgsfield.fetchCycle!(ctx, { now: NOW, sleep: () => Promise.resolve(), ...more });

describe('finding the subscription grant further back', () => {
  for (const pos of [501, 2500, 5999]) {
    it(`finds a grant at position ${pos}`, async () => {
      const list = transactions(7000, [pos]);
      const found = await search(list.ctx);
      expect(found.cycle).toMatchObject({ quota: 3000, anchorAt: list.at(pos) });
      expect(list.calls.length).toBeLessThanOrEqual(60);
    });
  }

  it('stops at the call limit, then goes on from where it stopped at the next try', async () => {
    const list = transactions(12_000, [9000]);
    const first = await search(list.ctx);
    expect(first.cycle).toBeUndefined();
    expect(first.resume).toBeDefined();
    expect(list.calls.length).toBe(60);
    list.calls.length = 0;
    const second = await search(list.ctx, { resume: first.resume });
    expect(second.cycle).toMatchObject({ anchorAt: list.at(9000) });
    expect(second.resume).toBeUndefined();
    expect(list.calls.length).toBeLessThanOrEqual(60);
  });

  it('stops at records older than 40 days', async () => {
    const list = transactions(3000, [1200], HOUR); // the grant is 50 days back
    const found = await search(list.ctx);
    expect(found.cycle).toBeUndefined();
    expect(found.resume).toBeUndefined(); // finished, not cut off
    expect(list.calls.length).toBeLessThanOrEqual(11); // 40 days of hourly records: 960
  });

  it('jumps close to the time the balance was seen coming back', async () => {
    const list = transactions(7000, [4000]);
    const found = await search(list.ctx, { hint: list.at(4000) + 5 * MIN });
    expect(found.cycle).toMatchObject({ anchorAt: list.at(4000) });
    // The second call lands on the page of the grant; the rest look for a second grant.
    expect(list.calls[1]).toMatchObject({ cursor: expect.any(Number) });
    expect(Number(list.calls[1].cursor)).toBeGreaterThan(3900);
    expect(Number(list.calls[1].cursor)).toBeLessThanOrEqual(4000);
    const plain = transactions(7000, [4000]);
    await search(plain.ctx);
    expect(list.calls.length).toBeLessThan(plain.calls.length / 2);
  });

  it('takes the period from a second grant within 70 days, within the call limit', async () => {
    const step = 30 * MIN; // 30 days = 1,440 records
    const list = transactions(4000, [100, 100 + 1488], step); // 31 days apart
    const found = await search(list.ctx);
    expect(found.cycle).toMatchObject({ anchorAt: list.at(100), periodMs: 31 * DAY });
    expect(list.calls.length).toBeLessThanOrEqual(60);
  });

  it('uses 30 days when no second grant is found within the call limit', async () => {
    const list = transactions(20_000, [100]);
    const found = await search(list.ctx);
    expect(found.cycle).toMatchObject({ anchorAt: list.at(100), periodMs: 30 * DAY });
    expect(found.resume).toBeUndefined();
    expect(list.calls.length).toBeLessThanOrEqual(60);
  });

  it('replaces the stored grant by a newer one', async () => {
    const list = transactions(7000, [50, 3000]);
    const known = { quota: 3000, anchorAt: list.at(3000), periodMs: 30 * DAY };
    const found = await search(list.ctx, { known });
    expect(found.cycle).toMatchObject({ anchorAt: list.at(50) });
  });

  it('keeps the stored grant when the list reaches it without a newer one', async () => {
    const list = transactions(7000, [3000]);
    const known = { quota: 3000, anchorAt: list.at(3000), periodMs: 31 * DAY };
    const found = await search(list.ctx, { known });
    expect(found.cycle).toBe(known);
  });

  it('G27: a grant older than 40 days on the first page is not taken', async () => {
    const list = transactions(30, [20], 3 * DAY); // 60 days back
    expect((await search(list.ctx)).cycle).toBeUndefined();
  });

  it('G27: a grant older than the stored one does not replace it', async () => {
    const list = transactions(30, [12], 3 * DAY);
    const known = { quota: 3000, anchorAt: list.at(10), periodMs: 30 * DAY };
    expect((await search(list.ctx, { known })).cycle).toBe(known);
  });

  it('G28: a second grant on a page already read gives the period', async () => {
    const list = transactions(60, [2, 33], DAY); // one page, 31 days apart
    expect((await search(list.ctx)).cycle).toMatchObject({ anchorAt: list.at(2), periodMs: 31 * DAY });
  });

  it('G30: going on after the limit first reads the records made since the last try', async () => {
    // The last try started when the newest record was what is now position 200, and stopped at 2,100.
    // Since then a new grant came (position 150) and 200 records were added.
    const list = transactions(7000, [150, 3000]);
    const resume = { cursor: 1900, at: list.at(2100), top: list.at(200) };
    expect((await search(list.ctx, { resume })).cycle).toMatchObject({ anchorAt: list.at(150) });
  });

  it('G30 round 2: records with the same time as the last try\'s newest are read too', async () => {
    const top = NOW - MIN;
    const list = transactions(7000, [240, 3500], MIN, NOW - MIN, (i) => (i <= 260 ? top : top - (i - 260) * MIN));
    const resume = { cursor: 1900, at: list.at(2100), top };
    expect((await search(list.ctx, { resume })).cycle).toMatchObject({ anchorAt: list.at(240) });
  });

  it('waits between calls', async () => {
    const list = transactions(1000, [450]);
    const waits: number[] = [];
    await search(list.ctx, { sleep: (ms: number) => Promise.resolve(void waits.push(ms)) });
    expect(waits.length).toBe(list.calls.length - 1);
    expect(Math.min(...waits)).toBeGreaterThan(0);
  });
});

// ---- engine ----

function fakeSecrets(seed: Record<string, string>): SecretStore {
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

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'credit-dial-v031-'));
  // G34: the engine reads the clock; it runs at the same fixed time as the records.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const stored = { quota: 3000, anchorAt: Date.parse('2026-12-08T01:43:57Z'), periodMs: 30 * DAY };

function seedState(learned: Record<string, unknown>, remaining = 2652.5) {
  writeFileSync(
    join(dir, 'state.json'),
    JSON.stringify({ sent: {}, last: { higgsfield: { usage: { remaining, plan: 'ultra' }, fetchedAt: NOW - HOUR, learned } } }),
  );
  writeFileSync(
    join(dir, 'settings.json'),
    JSON.stringify({ schema: 2, order: ['higgsfield'], providers: { higgsfield: { enabled: true, resetCycle: 'days30', resetAlert: true } } }),
  );
}

type Session = {
  callTool: (name: string, args?: Record<string, unknown>) => Promise<McpToolResult>;
  login: () => Promise<boolean>;
  hasTokens: () => boolean;
};

function engineWith(secrets: Record<string, string>, appVersion = '0.3.1') {
  const alerts: AlertEvent[] = [];
  const engine = new Engine(dir, fakeSecrets(secrets), () => undefined, () => undefined, (e) => alerts.push(e), { appVersion, cycleSleep: () => Promise.resolve() });
  const session = (engine as unknown as { sessions: Map<string, Session> }).sessions.get('higgsfield')!;
  return { engine, session, alerts };
}

const card = (engine: Engine) => engine.cards(NOW).find((c) => c.id === 'higgsfield')!;
const savedLearned = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).last?.higgsfield?.learned;
const loggedIn = { 'oauth.higgsfield.tokens': '{}', 'oauth.higgsfield.client': '{}' };

function serve(session: Session, list: ReturnType<typeof transactions>, balance = { credits: 2652.5, subscription_plan_type: 'ultra' }) {
  session.callTool = (name, args) =>
    name === 'balance' ? Promise.resolve({ text: '', structured: balance }) : list.ctx.callTool!(name, args);
}

describe('the stored grant is kept', () => {
  it('after a new login in the browser', async () => {
    seedState({ cycle: stored, cycleCheckedAt: NOW - HOUR });
    const { engine, session } = engineWith(loggedIn);
    session.login = () => Promise.resolve(true);
    await engine.login('higgsfield');
    expect(savedLearned()?.cycle).toEqual(stored);
    // The next query shows the allowance at once, without a search.
    const list = transactions(300, []);
    serve(session, list);
    await engine.refreshAll();
    expect(card(engine)).toMatchObject({ limit: 3000, limitSource: 'service' });
    expect(list.calls.length).toBe(0);
  });

  it('after Log out, but not after removing the service with its login', () => {
    seedState({ cycle: stored, cycleCheckedAt: NOW - HOUR });
    const { engine } = engineWith(loggedIn);
    engine.clearSecret('higgsfield');
    expect(savedLearned()?.cycle).toEqual(stored);
    engine.clearSecret('higgsfield', true);
    expect(savedLearned()).toBeUndefined();
  });

  it('while the server refuses the login: the card keeps the allowance and the reset date', () => {
    seedState({ cycle: stored, cycleCheckedAt: NOW - HOUR });
    const { engine } = engineWith({ 'oauth.higgsfield.needsLogin': '1' });
    expect(card(engine)).toMatchObject({ limit: 3000, limitSource: 'service', resetSource: 'service' });
    expect(card(engine).resetAt).toBeDefined();
  });
});

describe('searching does not hold back the balance', () => {
  it('shows the balance while the grant is searched for, and the allowance when it is found', async () => {
    seedState({ cycleCheckedAt: NOW - HOUR });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(3000, [1450]);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    session.callTool = async (name, args) => {
      if (name === 'balance') return { text: '', structured: { credits: 2600, subscription_plan_type: 'ultra' } };
      await gate;
      return list.ctx.callTool!(name, args);
    };
    await engine.refreshAll();
    expect(card(engine)).toMatchObject({ remaining: 2600, cycleSearching: true });
    expect(card(engine).limit).toBeUndefined();
    release();
    await vi.waitFor(() => expect(card(engine).limit).toBe(3000));
    expect(card(engine).cycleSearching).toBeFalsy();
    expect(savedLearned()?.cycle).toMatchObject({ quota: 3000, anchorAt: list.at(1450) });
  });
});

describe('CD-V031 GPT review round 1 (engine)', () => {
  it('G25: another plan after a new login is searched again, though the old balance was dropped', async () => {
    seedState({ cycle: { ...stored, anchorAt: NOW - 2 * DAY }, cycleCheckedAt: NOW - HOUR, cycleVersion: '0.3.1' });
    const { engine, session } = engineWith(loggedIn);
    session.login = () => Promise.resolve(true);
    await engine.login('higgsfield');
    const list = transactions(300, [10]);
    serve(session, list, { credits: 1000, subscription_plan_type: 'creator' });
    await engine.refreshAll();
    await vi.waitFor(() => expect(savedLearned()?.cycle?.anchorAt).toBe(list.at(10)));
  });

  it('G26: a search started before a new login does not write its result', async () => {
    seedState({ cycleCheckedAt: NOW - HOUR });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, [10]);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    session.callTool = async (name, args) => {
      if (name === 'balance') return { text: '', structured: { credits: 2600, subscription_plan_type: 'ultra' } };
      await gate;
      return list.ctx.callTool!(name, args);
    };
    await engine.refreshAll();
    expect(card(engine).cycleSearching).toBe(true);
    session.login = () => Promise.resolve(true);
    await engine.login('higgsfield');
    expect(card(engine).cycleSearching).toBeFalsy();
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(savedLearned()?.cycle).toBeUndefined();
  });

  it('G31: a search cut short goes on a day later even with a stored grant', async () => {
    const resume = { cursor: 5900, at: NOW - 3 * DAY, top: NOW - 4 * HOUR };
    seedState({ cycle: { ...stored, anchorAt: NOW - 20 * DAY }, cycleCheckedAt: NOW - 25 * HOUR, cycleVersion: '0.3.1', cycleResume: resume });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, []);
    serve(session, list);
    await engine.refreshAll();
    await vi.waitFor(() => expect(list.calls.length).toBeGreaterThan(0));
  });

  it('G32: "check needed" stays until a newer grant is found', async () => {
    seedState({ cycle: { ...stored, anchorAt: NOW - 2 * DAY }, cycleUnsure: true, cycleCheckedAt: NOW - HOUR, cycleVersion: '0.3.1' }, 100);
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, []);
    serve(session, list, { credits: 200, subscription_plan_type: 'ultra' }); // a small refund
    await engine.refreshAll();
    await vi.waitFor(() => expect(list.calls.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(card(engine).cycleSearching).toBeFalsy());
    expect(card(engine).cycleUnsure).toBe(true);
  });

  it('searches for another plan once a day, not at every check, while "check needed" stays', async () => {
    seedState({ cycle: { ...stored, anchorAt: NOW - 2 * DAY }, cycleCheckedAt: NOW - 2 * DAY, cycleVersion: '0.3.1', cyclePlan: 'ultra' });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, []);
    serve(session, list, { credits: 1000, subscription_plan_type: 'creator' });
    await engine.refreshAll();
    await vi.waitFor(() => expect(card(engine).cycleUnsure).toBe(true));
    const after = list.calls.length;
    await engine.refreshAll();
    await new Promise((r) => setTimeout(r, 20));
    expect(list.calls.length).toBe(after);
  });

  it('round 2: the plan when the search started goes with the grant it found', async () => {
    seedState({ cycleCheckedAt: NOW - HOUR });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, [10]);
    let plan = 'ultra';
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    session.callTool = async (name, args) => {
      if (name === 'balance') return { text: '', structured: { credits: 2600, subscription_plan_type: plan } };
      await gate;
      return list.ctx.callTool!(name, args);
    };
    await engine.refreshAll();
    plan = 'creator'; // the plan changes while the search runs
    await engine.refreshAll();
    release();
    await vi.waitFor(() => expect(card(engine).cycleSearching).toBeFalsy());
    expect(savedLearned()?.cyclePlan).toBe('ultra');
  });

  it('round 2: "check needed" shows at once for another plan, also when the search fails', async () => {
    seedState({ cycle: { ...stored, anchorAt: NOW - 2 * DAY }, cycleCheckedAt: NOW - HOUR, cycleVersion: '0.3.1', cyclePlan: 'ultra' });
    const { engine, session } = engineWith(loggedIn);
    session.callTool = async (name) => {
      if (name === 'balance') return { text: '', structured: { credits: 1000, subscription_plan_type: 'creator' } };
      throw new Error('transactions failed');
    };
    await engine.refreshAll();
    await vi.waitFor(() => expect(card(engine).cycleSearching).toBeFalsy());
    expect(card(engine).cycleUnsure).toBe(true);
  });

  it('round 2: a new login keeps the observed values and where a search stopped', async () => {
    const resume = { cursor: 5900, at: NOW - 3 * DAY, top: NOW - 4 * HOUR };
    seedState({ cycle: stored, cycleCheckedAt: NOW - HOUR, cycleVersion: '0.3.1', cycleResume: resume, observedAt: NOW - 5 * DAY });
    const { engine, session } = engineWith(loggedIn);
    session.login = () => Promise.resolve(true);
    await engine.login('higgsfield');
    expect(savedLearned()).toMatchObject({ cycleResume: resume, observedAt: NOW - 5 * DAY });
  });

  it('round 2: login refused at the first check after a new login still shows the stored allowance', async () => {
    seedState({ cycle: stored, cycleCheckedAt: NOW - HOUR, cycleVersion: '0.3.1' });
    const { engine, session } = engineWith(loggedIn);
    session.login = () => Promise.resolve(true);
    await engine.login('higgsfield');
    session.callTool = () => Promise.reject(new LoginRequiredError());
    await engine.refreshAll();
    expect(card(engine)).toMatchObject({ limit: 3000 });
    expect(card(engine).resetAt).toBeDefined();
  });

  it('round 2 (G33): alerts that need the allowance wait while "check needed" stays', async () => {
    seedState({ cycle: { ...stored, anchorAt: NOW - 2 * DAY }, cycleCheckedAt: NOW - HOUR, cycleVersion: '0.3.1', cyclePlan: 'ultra' }, 2000);
    const { engine, session, alerts } = engineWith(loggedIn);
    const list = transactions(300, []);
    serve(session, list, { credits: 200, subscription_plan_type: 'creator' });
    await engine.refreshAll();
    await vi.waitFor(() => expect(card(engine).cycleUnsure).toBe(true));
    await vi.waitFor(() => expect(card(engine).cycleSearching).toBeFalsy());
    expect(alerts.map((a) => a.kind)).not.toContain('low');
  });

  it('G33: alerts that need the allowance are checked when the search has found it', async () => {
    seedState({ cycleCheckedAt: NOW - HOUR }, 200);
    const { engine, session, alerts } = engineWith(loggedIn);
    const list = transactions(300, [10]);
    serve(session, list, { credits: 200, subscription_plan_type: 'ultra' });
    await engine.refreshAll();
    await vi.waitFor(() => expect(card(engine).limit).toBe(3000));
    expect(alerts.map((a) => a.kind)).toContain('low');
  });
});

describe('upgrade from 0.3.0', () => {
  it('searches again at the first query after the upgrade, without waiting 24 hours', async () => {
    // What 0.3.0 left: a search an hour ago that found nothing in 500 records.
    seedState({ cycleCheckedAt: NOW - HOUR });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(3000, [1450]);
    serve(session, list);
    await engine.refreshAll();
    await vi.waitFor(() => expect(card(engine)).toMatchObject({ limit: 3000, limitSource: 'service' }));
  });

  it('does not search again on every query of the same version when nothing was found', async () => {
    seedState({ cycleCheckedAt: NOW - HOUR, cycleVersion: '0.3.1' });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, []);
    serve(session, list);
    await engine.refreshAll();
    await new Promise((r) => setTimeout(r, 20));
    expect(list.calls.length).toBe(0);
  });
});

describe('another account', () => {
  it('searches again when the balance is above twice the stored allowance, and marks it to check when nothing is found', async () => {
    seedState({ cycle: { ...stored, anchorAt: Date.now() - 2 * DAY }, cycleCheckedAt: Date.now() - HOUR, cycleVersion: '0.3.1' });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, [], MIN, Date.now() - MIN);
    serve(session, list, { credits: 7000, subscription_plan_type: 'ultra' });
    await engine.refreshAll();
    await vi.waitFor(() => expect(list.calls.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(card(engine).cycleUnsure).toBe(true));
    expect(card(engine).limit).toBe(3000);
  });

  it('searches again when the plan name changed', async () => {
    seedState({ cycle: { ...stored, anchorAt: Date.now() - 2 * DAY }, cycleCheckedAt: Date.now() - HOUR, cycleVersion: '0.3.1', plan: 'ultra' });
    const { engine, session } = engineWith(loggedIn);
    const list = transactions(300, [10], MIN, Date.now() - MIN);
    serve(session, list, { credits: 1000, subscription_plan_type: 'creator' });
    await engine.refreshAll();
    await vi.waitFor(() => expect(card(engine).limitSource).toBe('service'));
    await vi.waitFor(() => expect(savedLearned()?.cycle?.anchorAt).toBe(list.at(10)));
    expect(card(engine).cycleUnsure).toBeFalsy();
  });
});
