import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { providers } from '../src/providers';
import { elevenlabs } from '../src/providers/elevenlabs';
import { firecrawl } from '../src/providers/firecrawl';
import { higgsfield } from '../src/providers/higgsfield';
import { runway } from '../src/providers/runway';
import { HttpError, ParseError, type FetchContext } from '../src/providers/types';

// Recorded responses with personal values removed and amounts changed.
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'));

describe('ElevenLabs', () => {
  it('reads plan, remaining, allowance and reset time', () => {
    expect(elevenlabs.parse(fixture('elevenlabs'))).toEqual({
      plan: 'creator',
      remaining: 100500,
      limit: 121000,
      resetAt: 1799514540000,
    });
  });

  it('never reports a negative remaining amount', () => {
    expect(elevenlabs.parse({ character_count: 130000, character_limit: 121000 }).remaining).toBe(0);
  });

  it('rejects a response without the usage fields', () => {
    expect(() => elevenlabs.parse({ tier: 'creator' })).toThrow(ParseError);
    expect(() => elevenlabs.parse(null)).toThrow(ParseError);
  });

  it('sends the key in the xi-api-key header and turns HTTP 401 into HttpError', async () => {
    const seen: { url?: string; headers?: Record<string, string> } = {};
    const ctx: FetchContext = {
      apiKey: 'test-key',
      fetch: (async (url: string, init: { headers: Record<string, string> }) => {
        seen.url = url;
        seen.headers = init.headers;
        return new Response('{}', { status: 401 });
      }) as unknown as typeof fetch,
    };
    await expect(elevenlabs.fetchRaw(ctx)).rejects.toBeInstanceOf(HttpError);
    expect(seen.url).toBe('https://api.elevenlabs.io/v1/user/subscription');
    expect(seen.headers).toEqual({ 'xi-api-key': 'test-key' });
  });
});

describe('Firecrawl', () => {
  it('reads remaining, plan credits and the billing period', () => {
    expect(firecrawl.parse(fixture('firecrawl'))).toEqual({
      remaining: 2750,
      limit: 3000,
      periodStart: Date.parse('2026-11-14T00:00:00.000Z'),
      periodEnd: Date.parse('2026-12-14T00:00:00.000Z'),
    });
    // Without the start of the period, its end is the only date there is.
    const noStart = firecrawl.parse({ data: { remainingCredits: 1, billingPeriodEnd: '2026-12-14T00:00:00.000Z' } });
    expect(noStart.resetAt).toBe(Date.parse('2026-12-14T00:00:00.000Z'));
  });

  it('keeps a remaining amount larger than the plan credits', () => {
    const usage = firecrawl.parse({ data: { remainingCredits: 5200, planCredits: 3000 } });
    expect(usage.remaining).toBe(5200);
    expect(usage.limit).toBe(3000);
    expect(usage.resetAt).toBeUndefined();
  });

  it('has no allowance when the plan has no credits', () => {
    expect(firecrawl.parse({ data: { remainingCredits: 40, planCredits: 0 } }).limit).toBeUndefined();
  });

  it('rejects a response without data', () => {
    expect(() => firecrawl.parse({ success: false })).toThrow(ParseError);
    expect(() => firecrawl.parse({ data: { planCredits: 3000 } })).toThrow(ParseError);
  });

  it('sends the key as a bearer token', async () => {
    let auth = '';
    const ctx: FetchContext = {
      apiKey: 'test-key',
      fetch: (async (_url: string, init: { headers: Record<string, string> }) => {
        auth = init.headers.Authorization;
        return new Response(JSON.stringify(fixture('firecrawl')), { status: 200 });
      }) as unknown as typeof fetch,
    };
    expect(firecrawl.parse(await firecrawl.fetchRaw(ctx)).remaining).toBe(2750);
    expect(auth).toBe('Bearer test-key');
  });
});

describe('Higgsfield', () => {
  it('reads structured content', () => {
    expect(higgsfield.parse(fixture('higgsfield'))).toEqual({ remaining: 1234.5, plan: 'ultra' });
  });

  it('falls back to the text line when there is no structured content', () => {
    expect(higgsfield.parse({ text: 'Credits: 1,234.5 | Plan: ultra\nFree generations: none' })).toEqual({
      remaining: 1234.5,
      plan: 'ultra',
    });
  });

  it('rejects an unknown shape', () => {
    expect(() => higgsfield.parse({ text: 'Something else' })).toThrow(ParseError);
  });

  it('calls only the balance tool', async () => {
    const calls: string[] = [];
    await higgsfield.fetchRaw({
      fetch,
      callTool: async (name) => {
        calls.push(name);
        return { text: '' };
      },
    });
    expect(calls).toEqual(['balance']);
  });
});

describe('Runway', () => {
  it('reads structured content and splits plan and purchased credits', () => {
    expect(runway.parse(fixture('runway'))).toEqual({
      plan: 'Pro',
      remaining: 1234,
      planRemaining: 1200,
      purchasedRemaining: 34,
      limit: 2250,
    });
  });

  it('falls back to the text lines when there is no structured content', () => {
    const { text } = fixture('runway') as { text: string };
    expect(runway.parse({ text })).toEqual({
      plan: 'Pro',
      remaining: 1234,
      planRemaining: 1200,
      purchasedRemaining: 34,
    });
  });

  it('reads thousands separators in the text form', () => {
    const usage = runway.parse({ text: 'Current plan: Max.\nRemaining credits: ~12,034 (plan: 9,500, purchased: 2,534).' });
    expect(usage).toMatchObject({ plan: 'Max', remaining: 12034, planRemaining: 9500, purchasedRemaining: 2534 });
  });

  it('rejects an unknown shape', () => {
    expect(() => runway.parse({ text: 'Current plan: Pro.' })).toThrow(ParseError);
  });

  it('calls only the plans and credits tool', async () => {
    const calls: string[] = [];
    await runway.fetchRaw({
      fetch,
      callTool: async (name) => {
        calls.push(name);
        return { text: '' };
      },
    });
    expect(calls).toEqual(['show_plans_and_credits']);
  });
});

describe('registration list', () => {
  it('has four providers with unique ids', () => {
    expect(providers.map((p) => p.id)).toEqual(['higgsfield', 'runway', 'elevenlabs', 'firecrawl']);
  });

  it('asks for manual settings only where the service does not report them', () => {
    expect(providers.filter((p) => p.manual).map((p) => p.id)).toEqual(['higgsfield', 'runway']);
  });
});
