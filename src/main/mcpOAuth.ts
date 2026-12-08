// MCP client with OAuth login, shared by every provider that reads credits from an official MCP server.
// It has no Electron imports: storage and the browser opener are injected.

import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { McpToolResult } from '../providers/types';

export interface KeyValue {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  deletePrefix(prefix: string): void;
}

export class LoginRequiredError extends Error {
  constructor() {
    super('login required');
  }
}

export interface ToolInfo {
  name: string;
  description?: string;
  readOnlyHint?: boolean;
}

/** Loopback port the OAuth redirect comes back to. It is part of the registered redirect URI. */
export const REDIRECT_PORT = 47823;
const REQUEST_TIMEOUT_MS = 30_000;

class StoredOAuthProvider implements OAuthClientProvider {
  lastState?: string;

  constructor(
    private prefix: string,
    private store: KeyValue,
    private redirect: string,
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
    const tokens = this.read<OAuthTokens>('tokens');
    // A run on a copy of the user's data (tools/ui-check --real-copy) must not refresh: a server
    // that rotates refresh tokens would leave the user's own app with a revoked one. Without the
    // refresh token an expired login simply shows "Login required" in that run.
    if (tokens && process.env.CREDIT_DIAL_NO_TOKEN_REFRESH) return { ...tokens, refresh_token: undefined };
    return tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.store.set(this.prefix + 'tokens', JSON.stringify(tokens));
    this.store.set(this.prefix + 'tokensAt', String(Date.now()));
  }

  redirectToAuthorization(url: URL): void {
    if (!this.onRedirect) throw new LoginRequiredError();
    this.onRedirect(url);
  }

  saveCodeVerifier(verifier: string): void {
    this.store.set(this.prefix + 'verifier', verifier);
  }

  codeVerifier(): string {
    return this.store.get(this.prefix + 'verifier') ?? '';
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all') this.store.deletePrefix(this.prefix);
    else if (scope !== 'discovery') this.store.deletePrefix(this.prefix + scope);
  }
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

  constructor(
    id: string,
    private serverUrl: string,
    private store: KeyValue,
    private openBrowser: (url: string) => void | Promise<void>,
    private port: number = REDIRECT_PORT,
  ) {
    this.prefix = `oauth.${id}.`;
    this.redirect = `http://127.0.0.1:${port}/callback`;
  }

  hasTokens(): boolean {
    return this.store.get(this.prefix + 'tokens') !== undefined;
  }

  /** Token facts for diagnostics. Never returns token values. */
  tokenInfo(): { expiresInSec?: number; hasRefreshToken: boolean; savedAt?: number; scope?: string } | undefined {
    const raw = this.store.get(this.prefix + 'tokens');
    if (raw === undefined) return undefined;
    const t = JSON.parse(raw) as OAuthTokens;
    const at = Number(this.store.get(this.prefix + 'tokensAt'));
    return {
      expiresInSec: t.expires_in,
      hasRefreshToken: !!t.refresh_token,
      savedAt: Number.isFinite(at) ? at : undefined,
      scope: t.scope,
    };
  }

  logout(): void {
    this.store.deletePrefix(this.prefix);
  }

  private newClient(): Client {
    return new Client({ name: 'credit-dial', version: '0.2.0' });
  }

  private async withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
    const provider = new StoredOAuthProvider(this.prefix, this.store, this.redirect);
    const transport = new StreamableHTTPClientTransport(new URL(this.serverUrl), { authProvider: provider });
    const client = this.newClient();
    try {
      await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
      return await run(client);
    } catch (err) {
      if (err instanceof UnauthorizedError) throw new LoginRequiredError();
      throw err;
    } finally {
      await client.close().catch(() => undefined);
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
  login(timeoutMs: number): Promise<void> {
    const run = loginQueue.then(() => this.loginNow(timeoutMs));
    loginQueue = run.catch(() => undefined);
    return run;
  }

  private async loginNow(timeoutMs: number): Promise<void> {
    let redirected = false;
    const provider = new StoredOAuthProvider(this.prefix, this.store, this.redirect, (url) => {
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
        return; // Stored tokens still work.
      } catch (err) {
        if (!(err instanceof UnauthorizedError) || !redirected) throw err;
      } finally {
        await client.close().catch(() => undefined);
      }
      const code = await waiter.code;
      await transport.finishAuth(code);
    } finally {
      waiter.close();
    }
    // Confirm the new tokens open a session.
    await this.withClient(async () => undefined);
  }
}
