import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine, type AlertEvent } from '../src/main/engine';
import type { SecretStore } from '../src/main/secrets';

/** In-memory stand-in for the encrypted store. */
function fakeSecrets(): SecretStore {
  const map = new Map<string, string>();
  return {
    has: (k: string) => map.has(k),
    get: (k: string) => map.get(k),
    set: (k: string, v: string) => void map.set(k, v),
    delete: (k: string) => void map.delete(k),
    deletePrefix: (p: string) => {
      for (const k of [...map.keys()]) if (k.startsWith(p)) map.delete(k);
    },
  } as unknown as SecretStore;
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const firecrawlBody = (remaining: number) => ({ data: { remainingCredits: remaining, planCredits: 3000, billingPeriodEnd: '2099-01-01T00:00:00.000Z' } });
const elevenBody = { tier: 'creator', character_count: 1000, character_limit: 121000, next_character_count_reset_unix: 4070908800 };

let dir: string;
let alerts: AlertEvent[];
let engine: Engine;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'credit-dial-test-'));
  alerts = [];
  engine = new Engine(dir, fakeSecrets(), () => undefined, () => undefined, (e) => alerts.push(e));
  // Services are off until the user picks them.
  const settings = structuredClone(engine.settings);
  for (const id of ['elevenlabs', 'firecrawl']) settings.providers[id].enabled = true;
  engine.saveSettings(settings);
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

const card = (id: string) => engine.cards().find((c) => c.id === id)!;

describe('refresh after a key is saved', () => {
  it('queries the provider again when a refresh was already running', async () => {
    let releaseFirecrawl: (r: Response) => void = () => undefined;
    let firecrawlCalls = 0;
    // Only the first Firecrawl request is held back; the run that follows answers at once.
    vi.stubGlobal('fetch', (url: string) => {
      if (!url.includes('firecrawl')) return Promise.resolve(json(elevenBody));
      firecrawlCalls += 1;
      if (firecrawlCalls > 1) return Promise.resolve(json(firecrawlBody(2750)));
      return new Promise<Response>((resolve) => (releaseFirecrawl = resolve));
    });
    engine.setApiKey('firecrawl', 'fc-test');

    const first = engine.refreshAll();
    // ElevenLabs has no key yet and is left out of this run; Firecrawl is still waiting.
    await vi.waitFor(() => expect(firecrawlCalls).toBe(1));

    engine.setApiKey('elevenlabs', 'sk_test');
    const second = engine.refreshAll(true);
    releaseFirecrawl(json(firecrawlBody(2750)));
    await Promise.all([first, second]);
    await vi.waitFor(() => expect(card('elevenlabs').remaining).toBe(120000));
    expect(card('elevenlabs').error).toBeUndefined();
  });
});

describe('replacing a key', () => {
  it('forgets the values and the sent alerts of the previous account', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(json(firecrawlBody(100))));
    engine.setApiKey('firecrawl', 'fc-first');
    await engine.refreshAll();
    expect(card('firecrawl').remaining).toBe(100);
    expect(alerts.filter((a) => a.providerName === 'Firecrawl' && a.kind === 'low')).toHaveLength(1);

    engine.setApiKey('firecrawl', 'fc-second');
    expect(card('firecrawl').remaining).toBeUndefined();

    await engine.refreshAll();
    expect(alerts.filter((a) => a.providerName === 'Firecrawl' && a.kind === 'low')).toHaveLength(2);
  });

  it('keeps the values and the sent alerts when the same key is saved again', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(json(firecrawlBody(100))));
    engine.setApiKey('firecrawl', 'fc-first');
    await engine.refreshAll();
    engine.setApiKey('firecrawl', ' fc-first ');
    expect(card('firecrawl').remaining).toBe(100);
    await engine.refreshAll();
    expect(alerts.filter((a) => a.kind === 'low')).toHaveLength(1);
  });

  it('keeps the alert quiet when the same account is checked again', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(json(firecrawlBody(100))));
    engine.setApiKey('firecrawl', 'fc-first');
    await engine.refreshAll();
    await engine.refreshAll();
    expect(alerts.filter((a) => a.kind === 'low')).toHaveLength(1);
  });
});
