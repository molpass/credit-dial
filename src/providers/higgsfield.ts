import { ParseError, type Cycle, type McpToolResult, type Provider } from './types';

/** Read-only tools of the official Higgsfield MCP server (readOnlyHint: true). They spend no credits. */
const BALANCE_TOOL = 'balance';
const TRANSACTIONS_TOOL = 'transactions';

const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const DAY_MS = 86_400_000;
const DEFAULT_PERIOD_MS = 30 * DAY_MS;
/** A gap between two grants outside this range is not a regular cycle (a plan change, for example). */
const MIN_PERIOD_MS = 27 * DAY_MS;
const MAX_PERIOD_MS = 32 * DAY_MS;

export interface Grant {
  credits: number;
  at: number;
}

interface Page {
  items: { display_name?: unknown; credits?: unknown; action?: unknown; created_at?: unknown }[];
  next?: string | number;
}

function fromText(text: string) {
  // Example: "Credits: 1234.5 | Plan: ultra"
  const match = /Credits:\s*([\d,]+(?:\.\d+)?)\s*\|\s*Plan:\s*([^\s|]+)/i.exec(text);
  if (!match) return undefined;
  return { credits: Number(match[1].replace(/,/g, '')), plan: match[2] };
}

/** One page of the transactions tool, from structured content or from its text table. */
export function parseTransactions(result: McpToolResult): Page {
  const s = result.structured as { items?: unknown; next_cursor?: unknown } | undefined;
  if (s && Array.isArray(s.items)) {
    const next = typeof s.next_cursor === 'string' || typeof s.next_cursor === 'number' ? s.next_cursor : undefined;
    return { items: s.items as Page['items'], next };
  }
  // Text rows look like:  Subscription Credits,3000,grant,"2026-01-02T03:04:05.000000Z"
  const items: Page['items'] = [];
  for (const line of (result.text ?? '').split('\n')) {
    const row = /^\s*(.+),(-?[\d.]+),(spend|refund|grant|deduct),"?([^",]+)"?\s*$/.exec(line);
    if (row) items.push({ display_name: row[1], credits: Number(row[2]), action: row[3], created_at: row[4] });
  }
  const cursor = /next_cursor:\s*(\S+)/.exec(result.text ?? '')?.[1];
  if (items.length === 0 && !/items\[/.test(result.text ?? '')) throw new ParseError('unexpected transactions response');
  return { items, next: cursor };
}

function createdAt(item: Page['items'][number]): number {
  return typeof item.created_at === 'string' ? Date.parse(item.created_at) : NaN;
}

/**
 * The monthly credits of the subscription: a grant whose name contains "Subscription".
 * Other grants (bonuses, top-ups, promotions) are not the monthly allowance.
 */
export function subscriptionGrants(items: Page['items']): Grant[] {
  const out: Grant[] = [];
  for (const item of items) {
    if (item.action !== 'grant' || typeof item.display_name !== 'string' || !/subscription/i.test(item.display_name)) continue;
    const at = createdAt(item);
    if (typeof item.credits !== 'number' || !(item.credits > 0) || !Number.isFinite(at)) continue;
    out.push({ credits: item.credits, at });
  }
  return out;
}

/**
 * Allowance and reset rhythm from the grants, newest first. The period is the gap between the two
 * newest grants when that gap is a regular cycle; with one grant, or an irregular gap, 30 days.
 */
export function cycleFromGrants(grants: Grant[]): Cycle | undefined {
  if (grants.length === 0) return undefined;
  const gap = grants.length > 1 ? grants[0].at - grants[1].at : NaN;
  return {
    quota: grants[0].credits,
    anchorAt: grants[0].at,
    periodMs: gap >= MIN_PERIOD_MS && gap <= MAX_PERIOD_MS ? gap : DEFAULT_PERIOD_MS,
  };
}

export const higgsfield: Provider = {
  id: 'higgsfield',
  name: 'Higgsfield',
  unit: 'credits',
  group: 'subscription',
  auth: { kind: 'mcpOAuth', serverUrl: 'https://mcp.higgsfield.ai/mcp' },
  // Used for a reset date typed by the user. Higgsfield says annual plans reset every 30 days.
  manual: { defaultCycle: 'days30', resetClock: 'local' },
  resetAlertDefault: true,

  fetchRaw(ctx) {
    if (!ctx.callTool) throw new Error('MCP session missing');
    return ctx.callTool(BALANCE_TOOL);
  },

  /** Reads the newest subscription grants from the transaction list: at most 5 pages of 100. */
  async fetchCycle(ctx, known) {
    if (!ctx.callTool) throw new Error('MCP session missing');
    const grants: Grant[] = [];
    let cursor: string | number | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const args: Record<string, unknown> = cursor === undefined ? { size: PAGE_SIZE } : { size: PAGE_SIZE, cursor };
      const { items, next } = parseTransactions(await ctx.callTool(TRANSACTIONS_TOOL, args));
      grants.push(...subscriptionGrants(items));
      // The newest grant is the one already stored, or the list has reached the time of the stored
      // grant without a newer one (a refund raised the balance): nothing changed, stop reading.
      if (known && grants[0]?.at === known.anchorAt) return known;
      if (known && grants.length === 0 && items.some((item) => createdAt(item) <= known.anchorAt)) return known;
      if (grants.length >= 2 || next === undefined) break;
      cursor = next;
    }
    return cycleFromGrants(grants);
  },

  parse(raw) {
    const result = raw as McpToolResult;
    const s = result.structured as { credits?: unknown; subscription_plan_type?: unknown } | undefined;
    if (s && typeof s.credits === 'number' && Number.isFinite(s.credits)) {
      return {
        remaining: s.credits,
        plan: typeof s.subscription_plan_type === 'string' ? s.subscription_plan_type : undefined,
      };
    }
    const parsed = fromText(result.text ?? '');
    if (!parsed || !Number.isFinite(parsed.credits)) throw new ParseError('unexpected balance response');
    return { remaining: parsed.credits, plan: parsed.plan };
  },
};
