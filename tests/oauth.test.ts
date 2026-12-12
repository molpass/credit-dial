// Login upkeep against a fake OAuth + MCP server that behaves like Clerk (the Higgsfield
// authorization server): every refresh replaces the refresh token, and sending a replaced token
// again revokes the whole login (CD-V03 R0, docs/reports/CD-V03_사전조사_2026-12-12.md).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginRequiredError, McpSession, TransientError, type KeyValue } from '../src/main/mcpOAuth';

const MCP = 'https://mcp.test/mcp';
const AS = 'https://auth.test';
const DAY = 86_400;

function memoryStore(): KeyValue & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: (k) => map.get(k),
    set: (k, v) => void map.set(k, v),
    deletePrefix: (p) => {
      for (const k of [...map.keys()]) if (k.startsWith(p)) map.delete(k);
    },
  };
}

type Failure = 'lost' | 'network' | 503 | 'invalid_grant';

/** Clerk-like authorization server and an MCP server with one read-only tool. */
function fakeServers(opts: { graceMs?: number; now?: () => number } = {}) {
  const now = opts.now ?? (() => Date.now());
  let serial = 0;
  const valid = new Map<string, number>(); // access token -> expiry time
  let current = 'refresh-0';
  let previous: { token: string; at: number } | undefined;
  let revoked = false;
  const failures: Failure[] = [];
  const log = { refreshRequests: 0, mcpAuth: [] as string[], storedAtMcp: [] as (string | undefined)[] };
  let store: KeyValue | undefined;

  const issue = () => {
    serial += 1;
    const access = `access-${serial}`;
    valid.set(access, now() + DAY * 1000);
    previous = { token: current, at: now() };
    current = `refresh-${serial}`;
    return { access_token: access, refresh_token: current, expires_in: DAY, token_type: 'Bearer', scope: 'openid' };
  };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

  const fetchStub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.href === 'https://mcp.test/.well-known/oauth-protected-resource/mcp') {
      return json(200, { resource: MCP, authorization_servers: [AS] });
    }
    if (url.origin === AS && url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, {
        issuer: AS,
        authorization_endpoint: `${AS}/oauth/authorize`,
        token_endpoint: `${AS}/oauth/token`,
        registration_endpoint: `${AS}/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    if (url.origin === AS && url.pathname === '/oauth/token') {
      const form = new URLSearchParams(await req.text());
      log.refreshRequests += 1;
      const failure = failures.shift();
      if (failure === 'network') throw new TypeError('fetch failed');
      if (failure === 503) return new Response('busy', { status: 503 });
      const sent = form.get('refresh_token');
      const graceOk = previous && sent === previous.token && now() - previous.at <= (opts.graceMs ?? 0);
      if (failure === 'invalid_grant' || revoked || (sent !== current && !graceOk)) {
        revoked = true; // reuse detection: the whole login is gone
        valid.clear();
        return json(400, { error: 'invalid_grant', error_description: 'The refresh token was already used.' });
      }
      const tokens = issue();
      if (failure === 'lost') throw new TypeError('fetch failed'); // the server rotated, the answer never arrived
      return json(200, tokens);
    }
    if (url.href === MCP) {
      if (req.method !== 'POST') return new Response(null, { status: 405 });
      const auth = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
      const exp = valid.get(auth);
      if (exp === undefined || exp <= now()) {
        return new Response('unauthorized', {
          status: 401,
          headers: { 'www-authenticate': `Bearer resource_metadata="https://mcp.test/.well-known/oauth-protected-resource/mcp"` },
        });
      }
      const body = (await req.json()) as { id?: number; method: string };
      log.mcpAuth.push(auth);
      log.storedAtMcp.push(store ? (JSON.parse(store.get('oauth.h.tokens') ?? '{}') as { access_token?: string }).access_token : undefined);
      if (body.id === undefined) return new Response(null, { status: 202 });
      if (body.method === 'initialize') {
        return json(200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
      }
      return json(200, { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'Credits: 10 | Plan: test' }] } });
    }
    return new Response('not found', { status: 404 });
  };

  return {
    fetchStub,
    log,
    failures,
    /** A stored login whose access token the server no longer accepts (or still accepts). */
    seed(s: KeyValue, { accessValid = false, savedAt = now() - DAY * 1000 } = {}) {
      store = s;
      const access = 'access-0';
      if (accessValid) valid.set(access, savedAt + DAY * 1000);
      s.set('oauth.h.client', JSON.stringify({ client_id: 'client-1', issuer: AS }));
      s.set('oauth.h.tokens', JSON.stringify({ access_token: access, refresh_token: current, expires_in: DAY, token_type: 'Bearer', issuer: AS }));
      s.set('oauth.h.tokensAt', String(savedAt));
    },
    get revoked() {
      return revoked;
    },
  };
}

const noBrowser = () => undefined;
const noSleep = () => Promise.resolve();

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(opts: { graceMs?: number } = {}) {
  const server = fakeServers(opts);
  vi.stubGlobal('fetch', server.fetchStub);
  const store = memoryStore();
  const events: Record<string, unknown>[] = [];
  const session = new McpSession('h', MCP, store, noBrowser, 47999, { sleep: noSleep, onEvent: (e) => events.push({ ...e }) });
  return { server, store, session, events };
}

describe('one refresh at a time (H3)', () => {
  it('sends one refresh request for two calls that both find the access token expired', async () => {
    const { server, store, session } = setup();
    server.seed(store);
    const results = await Promise.allSettled([session.callTool('balance'), session.callTool('balance')]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(server.log.refreshRequests).toBe(1);
    expect(server.revoked).toBe(false);
  });
});

describe('a refresh whose answer is lost (H1 + H2)', () => {
  it('retries at once with the same refresh token, inside the server grace period, and stays logged in', async () => {
    const { server, store, session } = setup({ graceMs: 30_000 });
    server.seed(store);
    server.failures.push('lost');
    await expect(session.callTool('balance')).resolves.toMatchObject({ text: expect.stringContaining('Credits') });
    // A later call, after the next expiry, still refreshes without a login.
    expect(server.revoked).toBe(false);
    expect(JSON.parse(store.get('oauth.h.tokens')!).refresh_token).toBe('refresh-2');
  });
});

describe('temporary failures', () => {
  it('keeps the stored tokens and reports a temporary error when the token endpoint answers 503', async () => {
    const { server, store, session } = setup();
    server.seed(store);
    server.failures.push(503, 503, 503);
    await expect(session.callTool('balance')).rejects.toBeInstanceOf(TransientError);
    expect(JSON.parse(store.get('oauth.h.tokens')!).refresh_token).toBe('refresh-0');
    expect(server.log.refreshRequests).toBe(3);
  });

  it('keeps the stored tokens when the network is down', async () => {
    const { server, store, session } = setup();
    server.seed(store);
    server.failures.push('network', 'network', 'network');
    await expect(session.callTool('balance')).rejects.toBeInstanceOf(TransientError);
    expect(store.get('oauth.h.tokens')).toBeDefined();
  });
});

describe('a refresh token the server rejects', () => {
  it('reports login required, drops the tokens, and keeps the service listed', async () => {
    const { server, store, session } = setup();
    server.seed(store);
    server.failures.push('invalid_grant');
    await expect(session.callTool('balance')).rejects.toBeInstanceOf(LoginRequiredError);
    expect(store.get('oauth.h.tokens')).toBeUndefined();
    expect(session.hasLogin()).toBe(true);
    expect(server.log.refreshRequests).toBe(1);
  });
});

describe('refresh before expiry', () => {
  it('refreshes first when 10 minutes or less are left, and saves the new tokens before the next request', async () => {
    const { server, store, session } = setup();
    // Saved 23 h 51 min ago: 9 minutes left, still accepted by the server.
    server.seed(store, { accessValid: true, savedAt: Date.now() - (DAY - 9 * 60) * 1000 });
    await session.callTool('balance');
    expect(server.log.refreshRequests).toBe(1);
    expect(server.log.mcpAuth[0]).toBe('access-1');
    // The token the MCP server saw was already in the store when the request arrived.
    expect(server.log.storedAtMcp[0]).toBe('access-1');
  });

  it('does not refresh when more than 10 minutes are left', async () => {
    const { server, store, session } = setup();
    server.seed(store, { accessValid: true, savedAt: Date.now() - (DAY - 11 * 60) * 1000 });
    await session.callTool('balance');
    expect(server.log.refreshRequests).toBe(0);
    expect(server.log.mcpAuth[0]).toBe('access-0');
  });
});

describe('diagnostic events', () => {
  it('report refresh attempts without token values', async () => {
    const { server, store, session, events } = setup({ graceMs: 30_000 });
    server.seed(store);
    server.failures.push('lost');
    await session.callTool('balance');
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(events[0]).toMatchObject({ service: 'h', event: 'refresh', ok: false, kind: 'transient' });
    expect(events.at(-1)).toMatchObject({ service: 'h', event: 'refresh', ok: true, saved: true });
    expect(JSON.stringify(events)).not.toMatch(/refresh-\d|access-\d|client-1/);
  });
});
