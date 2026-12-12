import type { ProviderGroup, ResetCycle, Unit } from '../shared/types';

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
  /**
   * Billing period reported by the service, epoch milliseconds. Used when the service reports the
   * period instead of the next reset; on yearly billing the period is a year while credits reset
   * every month.
   */
  periodStart?: number;
  periodEnd?: number;
}

/**
 * Allowance and reset rhythm read from the service's own records (not from the balance response).
 * The next reset is anchorAt + periodMs × k.
 */
export interface Cycle {
  quota?: number;
  anchorAt: number;
  periodMs: number;
}

/** Where a search through the service's records stopped at its call limit. */
export interface SearchPoint {
  /** Position in the record list. */
  cursor: number;
  /** Time of the record at that position: the list grows at the top, so positions move. */
  at: number;
  /** Time of the newest record when that search started: records after it are read first next time. */
  top?: number;
}

export interface CycleSearch {
  now: number;
  /** What is stored; returned unchanged when the records show nothing newer. */
  known?: Cycle;
  /** Where the last search stopped. */
  resume?: SearchPoint;
  /** A time just after the newest grant, when the app saw the balance come back. */
  hint?: number;
  maxCalls?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface CycleFound {
  cycle?: Cycle;
  /** Set when the call limit cut the search short: go on from here next time. */
  resume?: SearchPoint;
  calls: number;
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
  unit: Unit;
  group: ProviderGroup;
  auth: ProviderAuth;
  manual?: ManualSettings;
  /** Default of the per-provider "reset soon" alert switch. */
  resetAlertDefault: boolean;
  /**
   * Learn the reset time by watching the balance: a jump back up to 90% or more of the allowance
   * between two checks means a reset happened in between. For services that do not report it.
   */
  observeReset?: boolean;
  /**
   * Optional second query for the allowance and the reset rhythm. It is not run on every check:
   * see needsCycleFetch. `known` is what is stored; returning it means nothing changed. Must only
   * call read-only endpoints or tools.
   */
  fetchCycle?(ctx: FetchContext, search: CycleSearch): Promise<CycleFound>;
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
