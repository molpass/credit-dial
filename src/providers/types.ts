import type { ResetCycle } from '../shared/types';

/** What a provider reports after one query. Amounts are in the provider's own unit. */
export interface Usage {
  plan?: string;
  remaining: number;
  /** Monthly allowance, when the service reports it. */
  limit?: number;
  /** Remaining credits that came with the plan (services that split plan and purchased credits). */
  planRemaining?: number;
  purchasedRemaining?: number;
  /** Next reset, epoch milliseconds, when the service reports it. */
  resetAt?: number;
}

export type ProviderAuth =
  | { kind: 'apiKey'; keyHelpUrl: string }
  | { kind: 'mcpOAuth'; serverUrl: string };

/** Text content of an MCP tool result, plus structured content when the server sends it. */
export interface McpToolResult {
  text: string;
  structured?: unknown;
}

export interface FetchContext {
  /** Set for apiKey providers. */
  apiKey?: string;
  /** Set for mcpOAuth providers. Calls one tool on the provider's MCP server. */
  callTool?: (name: string, args?: Record<string, unknown>) => Promise<McpToolResult>;
  fetch: typeof fetch;
}

/**
 * Settings the user must type because the service does not report them.
 * Providers without `manual` take allowance and reset time from the response.
 */
export interface ManualSettings {
  defaultMonthlyQuota?: number;
  defaultCycle: ResetCycle;
  /** Whether the reset happens at 00:00 UTC or 00:00 local time. */
  resetClock: 'utc' | 'local';
}

export interface Provider {
  id: string;
  name: string;
  unit: 'credits' | 'characters';
  auth: ProviderAuth;
  manual?: ManualSettings;
  /** Default of the per-provider "reset soon" alert switch. */
  resetAlertDefault: boolean;
  /** Queries the service and returns the raw response. Must only call read-only endpoints or tools. */
  fetchRaw(ctx: FetchContext): Promise<unknown>;
  /** Turns a raw response into usage. Throws ParseError when the response has an unexpected shape. */
  parse(raw: unknown): Usage;
}

export class ParseError extends Error {}
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function asNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ParseError(`missing number: ${field}`);
  return value;
}

export async function getJson(ctx: FetchContext, url: string, headers: Record<string, string>): Promise<unknown> {
  const res = await ctx.fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}`);
  return res.json();
}
