// MCP client with OAuth login, shared by every provider that reads credits from an official MCP server.
// It has no Electron imports: storage and the browser opener are injected.

import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  discoverOAuthServerInfo,
  refreshAuthorization,
  UnauthorizedError,
  type OAuthClientProvider,
} from '@modelcontextprotocol/sdk/client/auth.js';
import {
  InvalidClientError,
  InvalidGrantError,
  OAuthError,
  ServerError,
  TemporarilyUnavailableError,
  TooManyRequestsError,
  UnauthorizedClientError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  AuthorizationServerMetadata,
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { McpToolResult } from '../providers/types';

export interface KeyValue {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  /** Several entries in one write. */
  setMany?(entries: [string, string][]): void;
  deletePrefix(prefix: string): void;
}

export class LoginRequiredError extends Error {
  constructor() {
    super('login required');
  }
}

/** Network error, time-out, HTTP 5xx or 429. The stored login is kept and the query is tried again later. */
export class TransientError extends Error {
  constructor(public detail: string) {
    super(`temporary error: ${detail}`);
  }
}

/** Any other answer of the authorization server. The stored login is kept. `code` is the OAuth error code. */
export class AuthError extends Error {
  constructor(public code: string) {
    super(`authorization error: ${code}`);
  }
}

/** One line of the diagnostic record. Never holds a token, key, e-mail address or response body. */
export interface SessionEvent {
  service: string;
  event: 'refresh';
  ok: boolean;
  /** Why it failed: transient, rejected (refresh token refused) or other. */
  kind?: 'transient' | 'rejected' | 'other';
  /** OAuth error code, HTTP status or error name. */
  code?: string;
  /** The new tokens were written to the store. */
  saved?: boolean;
  attempt?: number;
}

export interface SessionOptions {
  sleep?: (ms: number) => Promise<void>;
  onEvent?: (event: SessionEvent) => void;
  /** Clock for the refresh retry window (tests). */
  now?: () => number;
  /** Time limit of one refresh request (tests). */
  refreshTimeoutMs?: number;
}

export interface ToolInfo {
  name: string;
  description?: string;
  readOnlyHint?: boolean;
}

/** Loopback port the OAuth redirect comes back to. It is part of the registered redirect URI. */
export const REDIRECT_PORT = 47823;
const REQUEST_TIMEOUT_MS = 30_000;
/** Refresh when this little of the access token's life is left. */
const REFRESH_MARGIN_MS = 10 * 60_000;
/**
 * Retries of a refresh that failed on the way, with the same refresh token. The server may have
 * replaced the token before the answer was lost; Clerk accepts the replaced token once more for a
 * short grace period (30 s by default), so the retries must end inside it.
 */
const REFRESH_RETRY_MS = [2_000, 8_000];
/**
 * Every try of one refresh, waits for answers included, starts within this time of the first, so
 * a retry with the replaced token still falls inside the grace period.
 */
const REFRESH_WINDOW_MS = 25_000;
/** Time limit of one refresh request. Shorter than the window, so a lost answer leaves time for a retry. */
const REFRESH_TIMEOUT_MS = 10_000;

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** fetch with a time limit, for requests the SDK sends without one. */
function fetchWithin(ms: number): typeof fetch {
  return (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(ms) });
}
const timedFetch = fetchWithin(REQUEST_TIMEOUT_MS);

/** The same authorization server, written with or without a trailing slash. */
function sameIssuer(a: string, b: string): boolean {
  try {
    return new URL(a).href.replace(/\/$/, '') === new URL(b).href.replace(/\/$/, '');
  } catch {
    return false;
  }
}

/** True for failures that say nothing about the login: the request or its answer did not get through. */
export function isTransient(err: unknown): boolean {
  if (err instanceof OAuthError) {
    return err instanceof ServerError || err instanceof TemporarilyUnavailableError || err instanceof TooManyRequestsError;
  }
  if (err instanceof TransientError) return true;
  if (err instanceof Error && (err.name === 'TypeError' || err.name === 'AbortError' || err.name === 'TimeoutError')) return true;
  // MCP transport errors carry the HTTP status in `code`; request time-outs carry -32001.
  const code = (err as { code?: unknown })?.code;
  return typeof code === 'number' && (code >= 500 || code === 429 || code === -32001);
}

function errorCode(err: unknown): string {
  if (err instanceof OAuthError) {
    const status = /^HTTP (\d{3})/.exec(err.message)?.[1];
    return status ?? err.errorCode;
  }
  if (err instanceof Error) return err.name;
  return 'unknown';
}

/**
 * The store as the SDK sees it.
 * - query: the SDK gets the access token only. It never refreshes and never deletes anything; the
 *   session refreshes, one refresh at a time, and decides what a failure means.
 * - login: an interactive login from scratch. Stored tokens are not offered, so nothing is refreshed.
 */
class StoredOAuthProvider implements OAuthClientProvider {
  lastState?: string;

  constructor(
    private prefix: string,
    private store: KeyValue,
    private redirect: string,
    private mode: 'query' | 'login',
    /** Opens the authorization page. Absent outside a login: a redirect then means "login required". */
    private onRedirect?: (url: URL) => void,
  ) {}

  get redirectUrl(): string {
    return this.redirect;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Credit Dial',
      client_uri: 'https://github.com/molpass/credit-dial',
      redirect_uris: [this.redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  state(): string {
    this.lastState = randomUUID();
    return this.lastState;
  }

  private read<T>(name: string): T | undefined {
    const raw = this.store.get(this.prefix + name);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.read<OAuthClientInformationMixed>('client');
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.store.set(this.prefix + 'client', JSON.stringify(info));
  }

  tokens(): OAuthTokens | undefined {
    if (this.mode === 'login') return undefined;
    const tokens = this.read<OAuthTokens>('tokens');
    return tokens ? { ...tokens, refresh_token: undefined } : undefined;
  }

  saveTokens(tokens: OAuthTokens): void {
    saveTokens(this.store, this.prefix, tokens);
  }

  redirectToAuthorization(url: URL): void {
    if (!this.onRedirect) throw new LoginRequiredError();
    this.onRedirect(url);
  }

  saveCodeVerifier(verifier: string): void {
    if (this.mode === 'login') this.store.set(this.prefix + 'verifier', verifier);
  }

  codeVerifier(): string {
    return this.store.get(this.prefix + 'verifier') ?? '';
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    // During a query the session decides; during a login the SDK may drop a client the server forgot.
    if (this.mode === 'query') return;
    if (scope === 'all' || scope === 'client') this.store.deletePrefix(this.prefix + 'client');
  }
}

/** Tokens and their time go in one write, so the pair never disagrees. */
function saveTokens(store: KeyValue, prefix: string, tokens: OAuthTokens): void {
  const entries: [string, string][] = [
    [prefix + 'tokens', JSON.stringify(tokens)],
    [prefix + 'tokensAt', String(Date.now())],
  ];
  if (store.setMany) store.setMany(entries);
  else for (const [k, v] of entries) store.set(k, v);
  store.deletePrefix(prefix + 'needsLogin');
}

/** Waits for one OAuth redirect on the loopback port and resolves with the authorization code. */
function waitForCode(port: number, expectedState: () => string | undefined, timeoutMs: number) {
  let server: http.Server | undefined;
  let timer: NodeJS.Timeout | undefined;
  const close = () => {
    clearTimeout(timer);
    server?.close();
    server?.closeAllConnections();
  };
  const ready = new Promise<void>((resolveReady, rejectReady) => {
    server = http.createServer();
    server.once('error', rejectReady);
    server.listen(port, '127.0.0.1', () => resolveReady());
  });
  const code = new Promise<string>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('login timed out')), timeoutMs);
    void ready.then(() => {
      server?.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
        if (url.pathname !== '/callback') {
          res.writeHead(404).end();
          return;
        }
        const got = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        const error = url.searchParams.get('error');
        const expected = expectedState();
        // A request without the state of this login is not our redirect: answer 400 and keep waiting.
        if (expected === undefined || state !== expected) {
          res.writeHead(400).end();
          return;
        }
        const ok = !!got && !error;
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><meta charset="utf-8"><title>Credit Dial</title><body style="font-family:sans-serif;padding:2rem">${
            ok ? 'Login complete. You can close this window.' : 'Login failed. Go back to Credit Dial and try again.'
          }</body>`,
        );
        if (ok) resolve(got);
        else reject(new Error(error ? `authorization error: ${error}` : 'invalid redirect'));
      });
    }, reject);
  });
  // Callers await `ready` first; keep an early rejection of `code` from being unhandled.
  code.catch(() => undefined);
  return { ready, code, close };
}

let loginQueue: Promise<unknown> = Promise.resolve();

export class McpSession {
  private prefix: string;
  private redirect: string;
  /** The refresh in flight. Every call that needs fresh tokens waits for this one. */
  private refreshing?: Promise<void>;
  private discovery?: { authorizationServerUrl: string; metadata?: AuthorizationServerMetadata; resource?: URL };
  private sleep: (ms: number) => Promise<void>;
  private onEvent: (event: SessionEvent) => void;
  private now: () => number;
  private refreshTimeoutMs: number;
  /** Goes up at every log out. A refresh started before a log out must not write its result. */
  private generation = 0;

  constructor(
    private id: string,
    private serverUrl: string,
    private store: KeyValue,
    private openBrowser: (url: string) => void | Promise<void>,
    private port: number = REDIRECT_PORT,
    options: SessionOptions = {},
  ) {
    this.prefix = `oauth.${id}.`;
    this.redirect = `http://127.0.0.1:${port}/callback`;
    this.sleep = options.sleep ?? realSleep;
    this.onEvent = options.onEvent ?? (() => undefined);
    this.now = options.now ?? Date.now;
    this.refreshTimeoutMs = options.refreshTimeoutMs ?? REFRESH_TIMEOUT_MS;
  }

  hasTokens(): boolean {
    return this.store.get(this.prefix + 'tokens') !== undefined;
  }

  /**
   * The user logged in on this computer and has not logged out. Still true after the server
   * refused the refresh token: the card then stays and asks for a new login.
   */
  hasLogin(): boolean {
    return this.hasTokens() || this.store.get(this.prefix + 'needsLogin') !== undefined;
  }

  private storedTokens(): OAuthTokens | undefined {
    const raw = this.store.get(this.prefix + 'tokens');
    return raw === undefined ? undefined : (JSON.parse(raw) as OAuthTokens);
  }

  /** When the stored access token runs out, if its lifetime is known. */
  private expiresAt(): number | undefined {
    const t = this.storedTokens();
    const at = Number(this.store.get(this.prefix + 'tokensAt'));
    if (!t?.expires_in || !Number.isFinite(at)) return undefined;
    return at + t.expires_in * 1000;
  }

  /** Token facts for diagnostics. Never returns token values. */
  tokenInfo(): { expiresInSec?: number; hasRefreshToken: boolean; savedAt?: number; scope?: string } | undefined {
    const t = this.storedTokens();
    if (t === undefined) return undefined;
    const at = Number(this.store.get(this.prefix + 'tokensAt'));
    return {
      expiresInSec: t.expires_in,
      hasRefreshToken: !!t.refresh_token,
      savedAt: Number.isFinite(at) ? at : undefined,
      scope: t.scope,
    };
  }

  logout(): void {
    this.generation += 1;
    this.discovery = undefined;
    this.store.deletePrefix(this.prefix);
  }

  private newClient(): Client {
    return new Client({ name: 'credit-dial', version: '0.3.0' });
  }

  private async discover(): Promise<NonNullable<McpSession['discovery']>> {
    if (!this.discovery) {
      const info = await discoverOAuthServerInfo(this.serverUrl, { fetchFn: timedFetch });
      this.discovery = {
        authorizationServerUrl: String(info.authorizationServerUrl),
        metadata: info.authorizationServerMetadata,
        resource: info.resourceMetadata?.resource ? new URL(info.resourceMetadata.resource) : undefined,
      };
    }
    return this.discovery;
  }

  /** Refreshes the tokens. A refresh already running is joined, never started twice. */
  refresh(): Promise<void> {
    this.refreshing ??= this.refreshNow().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async refreshNow(): Promise<void> {
    const tokens = this.storedTokens();
    const clientInformation = this.store.get(this.prefix + 'client');
    // A run on a copy of the user's data (tools/ui-check --real-copy) must not refresh: the server
    // replaces the refresh token, which would leave the user's own app with a revoked one.
    if (!tokens?.refresh_token || !clientInformation || process.env.CREDIT_DIAL_NO_TOKEN_REFRESH) throw new LoginRequiredError();
    const refreshToken = tokens.refresh_token;
    const generation = this.generation;
    let found = await this.discover();
    // The server information is kept for the app's run; the service may have moved since.
    if (typeof tokens.issuer === 'string' && !sameIssuer(tokens.issuer, found.authorizationServerUrl)) {
      this.discovery = undefined;
      found = await this.discover();
    }
    const { authorizationServerUrl, metadata, resource } = found;
    // The refresh token is a secret of the server that issued it. A service that moved to another
    // authorization server gets a new login, not the old server's token.
    if (typeof tokens.issuer === 'string' && !sameIssuer(tokens.issuer, authorizationServerUrl)) {
      this.onEvent({ service: this.id, event: 'refresh', ok: false, kind: 'other', code: 'issuer_changed', attempt: 0 });
      throw new LoginRequiredError();
    }
    const deadline = this.now() + REFRESH_WINDOW_MS;
    for (let attempt = 1; ; attempt++) {
      // Checked before every try: the wait before it may have run long (sleep, a busy computer).
      const left = deadline - this.now();
      if (left <= 0) throw new TransientError('refresh_window');
      let fresh: OAuthTokens;
      try {
        fresh = await refreshAuthorization(authorizationServerUrl, {
          metadata,
          clientInformation: JSON.parse(clientInformation) as OAuthClientInformationMixed,
          refreshToken,
          resource,
          fetchFn: fetchWithin(Math.min(this.refreshTimeoutMs, left)),
        });
      } catch (err) {
        if (generation !== this.generation) throw new LoginRequiredError(); // logged out meanwhile
        if (err instanceof InvalidGrantError || err instanceof InvalidClientError || err instanceof UnauthorizedClientError) {
          this.onEvent({ service: this.id, event: 'refresh', ok: false, kind: 'rejected', code: errorCode(err), attempt });
          this.dropTokens(err instanceof InvalidGrantError ? 'tokens' : 'client');
          throw new LoginRequiredError();
        }
        const transient = isTransient(err);
        this.onEvent({ service: this.id, event: 'refresh', ok: false, kind: transient ? 'transient' : 'other', code: errorCode(err), attempt });
        if (!transient) throw new AuthError(errorCode(err));
        const wait = REFRESH_RETRY_MS[attempt - 1];
        // Past the window the old token may already be refused; the next query tries again.
        if (wait === undefined || this.now() + wait >= deadline) throw new TransientError(errorCode(err));
        await this.sleep(wait);
        continue;
      }
      if (generation !== this.generation) throw new LoginRequiredError(); // logged out meanwhile
      // Written before anything else is sent: the old refresh token no longer works.
      saveTokens(this.store, this.prefix, { ...fresh, issuer: authorizationServerUrl } as OAuthTokens);
      this.onEvent({ service: this.id, event: 'refresh', ok: true, saved: true, attempt });
      return;
    }
  }

  /** The server refused the login. The card stays and asks for a new login. */
  private dropTokens(what: 'tokens' | 'client'): void {
    this.store.set(this.prefix + 'needsLogin', '1');
    this.store.deletePrefix(this.prefix + 'tokens');
    if (what === 'client') this.store.deletePrefix(this.prefix + 'client');
  }

  private async connected<T>(run: (client: Client) => Promise<T>): Promise<T> {
    const provider = new StoredOAuthProvider(this.prefix, this.store, this.redirect, 'query');
    const transport = new StreamableHTTPClientTransport(new URL(this.serverUrl), { authProvider: provider });
    const client = this.newClient();
    try {
      await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
      return await run(client);
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  private async withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
    if (!this.hasTokens()) throw new LoginRequiredError();
    const expiresAt = this.expiresAt();
    // A copy that must not refresh (tools/ui-check --real-copy) uses the access token while it lasts.
    const mayRefresh = !process.env.CREDIT_DIAL_NO_TOKEN_REFRESH;
    if (mayRefresh && this.storedTokens()?.refresh_token && expiresAt !== undefined && expiresAt - Date.now() <= REFRESH_MARGIN_MS) {
      await this.refresh();
    } else if (this.refreshing) {
      await this.refreshing;
    }
    try {
      return await this.connected(run);
    } catch (err) {
      if (!(err instanceof UnauthorizedError || err instanceof LoginRequiredError)) throw isTransient(err) ? new TransientError(errorCode(err)) : err;
      // The server refused the access token. Without a refresh token only a new login helps.
      if (!this.storedTokens()?.refresh_token) throw new LoginRequiredError();
    }
    await this.refresh();
    try {
      return await this.connected(run);
    } catch (err) {
      if (err instanceof UnauthorizedError || err instanceof LoginRequiredError) throw new AuthError('unauthorized');
      throw isTransient(err) ? new TransientError(errorCode(err)) : err;
    }
  }

  listTools(): Promise<ToolInfo[]> {
    return this.withClient(async (client) => {
      const out: ToolInfo[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools({ cursor }, { timeout: REQUEST_TIMEOUT_MS });
        for (const t of page.tools) {
          out.push({ name: t.name, description: t.description, readOnlyHint: t.annotations?.readOnlyHint });
        }
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    });
  }

  callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolResult> {
    return this.withClient(async (client) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: REQUEST_TIMEOUT_MS });
      const content = Array.isArray(result.content) ? result.content : [];
      const text = content
        .filter((c): c is { type: 'text'; text: string } => c?.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n');
      if (result.isError) throw new Error(`tool error: ${text.slice(0, 200)}`);
      return { text, structured: result.structuredContent };
    });
  }

  /**
   * Interactive login: dynamic client registration, browser authorization, token exchange.
   * Logins run one at a time because they share the loopback port.
   */
  /** Resolves true when the user logged in in the browser, false when the stored login still worked. */
  login(timeoutMs: number): Promise<boolean> {
    const run = loginQueue.then(() => this.loginNow(timeoutMs));
    loginQueue = run.catch(() => undefined);
    return run;
  }

  private async loginNow(timeoutMs: number): Promise<boolean> {
    // Stored tokens that still work (refreshed if needed, by the one refresh path) need no login.
    if (this.hasTokens()) {
      try {
        await this.withClient(async () => undefined);
        return false;
      } catch (err) {
        if (!(err instanceof LoginRequiredError)) throw err;
      }
    }
    let redirected = false;
    const provider = new StoredOAuthProvider(this.prefix, this.store, this.redirect, 'login', (url) => {
      redirected = true;
      void this.openBrowser(url.toString());
    });
    const waiter = waitForCode(this.port, () => provider.lastState, timeoutMs);
    try {
      await waiter.ready;
      const transport = new StreamableHTTPClientTransport(new URL(this.serverUrl), { authProvider: provider });
      const client = this.newClient();
      try {
        await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
        return false; // The server needs no login.
      } catch (err) {
        if (!(err instanceof UnauthorizedError) || !redirected) throw err;
      } finally {
        await client.close().catch(() => undefined);
      }
      const code = await waiter.code;
      await transport.finishAuth(code);
      this.discovery = undefined; // the login looked the server up again; so does the next refresh
    } finally {
      waiter.close();
    }
    // Confirm the new tokens open a session.
    await this.withClient(async () => undefined);
    return true;
  }
}
