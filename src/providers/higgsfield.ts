import { ParseError, type Cycle, type CycleFound, type CycleSearch, type FetchContext, type McpToolResult, type Provider, type SearchPoint } from './types';

/** Read-only tools of the official Higgsfield MCP server (readOnlyHint: true). They spend no credits. */
const BALANCE_TOOL = 'balance';
const TRANSACTIONS_TOOL = 'transactions';

/** The largest page the transactions tool accepts. */
const PAGE_SIZE = 100;
/** Calls of one search (6,000 records). The search goes on from where it stopped at the next try. */
export const MAX_CALLS = 60;
/** Between two calls. 16 calls back to back met no limit (CD-V031 R0); one call takes about 1 s. */
const CALL_GAP_MS = 250;
const DAY_MS = 86_400_000;
/** The newest grant is looked for in records up to this old. */
const SEARCH_BACK_MS = 40 * DAY_MS;
/** A second grant, for the period, is looked for up to this far back. */
const SECOND_BACK_MS = 70 * DAY_MS;
/** A jump lands this much newer than the time looked for, so the record itself is not skipped. */
const JUMP_MARGIN_MS = 30 * 60_000;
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

  /**
   * Looks for the newest subscription grant in the transaction list, newest first, until it is
   * found, the records are older than 40 days, or the call limit is reached. See searchCycle.
   */
  fetchCycle(ctx, search) {
    if (!ctx.callTool) throw new Error('MCP session missing');
    return searchCycle(ctx, search);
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

class CallLimit extends Error {}

interface ReadPage {
  cursor: number;
  items: Page['items'];
  next?: number;
  /** Times of the first and the last record of the page. */
  first?: number;
  last?: number;
}

/** Reads pages of the transaction list and keeps where each one was, to estimate positions. */
class Reader {
  calls = 0;
  /** Position and time of records seen, for estimating where a time is in the list. */
  private seen: { cursor: number; at: number }[] = [];
  /** The oldest record read so far. */
  furthest?: SearchPoint;
  /** Length of the list, once its last page was read. */
  end?: number;

  constructor(
    private ctx: FetchContext,
    private max: number,
    private sleep: (ms: number) => Promise<void>,
  ) {}

  async page(cursor: number): Promise<ReadPage> {
    if (this.calls >= this.max) throw new CallLimit();
    if (this.calls > 0) await this.sleep(CALL_GAP_MS);
    this.calls += 1;
    const args: Record<string, unknown> = cursor === 0 ? { size: PAGE_SIZE } : { size: PAGE_SIZE, cursor };
    const { items, next } = parseTransactions(await this.ctx.callTool!(TRANSACTIONS_TOOL, args));
    const times = items.map(createdAt);
    const first = times.find(Number.isFinite);
    const last = [...times].reverse().find(Number.isFinite);
    if (next === undefined && items.length > 0) this.end = cursor + items.length;
    if (first !== undefined) this.seen.push({ cursor, at: first });
    if (last !== undefined) {
      const end = { cursor: cursor + items.length - 1, at: last };
      this.seen.push(end);
      if (!this.furthest || end.cursor > this.furthest.cursor) this.furthest = end;
    }
    const nextCursor = typeof next === 'number' ? next : typeof next === 'string' && /^\d+$/.test(next) ? Number(next) : undefined;
    return { cursor, items, next: nextCursor, first, last };
  }

  /**
   * The position of the record made at `time`, from the records seen so far: between the two seen
   * records around it, or past the oldest one at the average rate. At least `from`.
   */
  estimate(time: number, from: number): number {
    const pts = [...this.seen].sort((a, b) => a.cursor - b.cursor);
    if (pts.length < 2) return from;
    let a = pts[0];
    let b = pts[pts.length - 1];
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].at <= time) {
        a = pts[i - 1];
        b = pts[i];
        break;
      }
    }
    const span = a.at - b.at;
    const perMs = span > 0 ? (b.cursor - a.cursor) / span : 0;
    const pos = perMs > 0 ? a.cursor + (a.at - time) * perMs : from;
    return Math.max(from, Math.floor(pos));
  }
}

type Scan = { grants: Grant[]; cursor: number } | 'older' | 'end';

/**
 * What one page says: the newest grant on it (with the older ones), records older than `stopAt`,
 * the end of the list, or nothing yet (undefined). A grant older than `stopAt` (40 days, or the
 * stored grant) is not taken.
 */
function check(page: ReadPage, stopAt: number): Scan | undefined {
  const grants = subscriptionGrants(page.items);
  if (grants.length > 0) return grants[0].at >= stopAt ? { grants, cursor: page.cursor } : 'older';
  if (page.last !== undefined && page.last < stopAt) return 'older';
  if (page.items.length === 0 || page.next === undefined) return 'end';
  return undefined;
}

/** Reads pages from `cursor` on until `check` says something. */
async function scan(reader: Reader, cursor: number, stopAt: number, first?: ReadPage): Promise<Scan> {
  let page = first ?? (await reader.page(cursor));
  for (;;) {
    const result = check(page, stopAt);
    if (result !== undefined) return result;
    page = await reader.page(page.next!);
  }
}

type Seek = { cursor: number; page?: ReadPage } | 'end';

/**
 * Finds where to scan from to meet the record made at `time`: a page whose first record is not
 * older than `time` and that is close to it. Positions are estimated from the records read so far;
 * a jump that went too far (past `time` or past the end of the list) is corrected, and after a few
 * tries the search falls back to the closest good position. Never before `from`. 'end': the list
 * ends before `time`.
 */
async function seek(reader: Reader, time: number, from: number): Promise<Seek> {
  const target = time + JUMP_MARGIN_MS;
  let low = from;
  let high = Infinity;
  for (let tries = 0; tries < 6; tries++) {
    let cursor = reader.estimate(target, low);
    if (cursor >= high) cursor = Math.floor((low + high) / 2);
    if (cursor - low < PAGE_SIZE) break; // close enough: scan from `low`
    const page = await reader.page(cursor);
    if (page.first === undefined || page.first < time) {
      high = cursor; // past the end, or past `time`
      continue;
    }
    if (page.next === undefined) return page.last !== undefined && page.last > time ? 'end' : { cursor, page };
    if (page.last !== undefined && page.last > target) {
      low = page.next; // not far enough yet
      continue;
    }
    return { cursor, page };
  }
  return { cursor: low };
}

/**
 * The newest subscription grant (allowance and reset), read from the transaction list.
 * - Stops when the grant is found, the records are older than 40 days, or the list ends.
 * - At most `maxCalls` calls (60: 6,000 records) with a short wait between them. When the limit
 *   cuts it short, `resume` says where it stopped; the next search jumps back there by time.
 * - Jumps close to `hint` (the app saw the balance come back) instead of reading every page.
 * - A stored grant (`known`) is kept when the list reaches it without a newer grant.
 * - The period comes from a second grant within 70 days when the remaining calls find it; else 30 days.
 */
export async function searchCycle(ctx: FetchContext, search: CycleSearch): Promise<CycleFound> {
  const { now, known } = search;
  const reader = new Reader(ctx, search.maxCalls ?? MAX_CALLS, search.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))));
  const stopAt = Math.max(now - SEARCH_BACK_MS, known ? known.anchorAt : -Infinity);
  let found: { grants: Grant[]; cursor: number };
  let newest: number | undefined;
  try {
    let page = await reader.page(0);
    newest = page.first;
    let result = check(page, stopAt);
    // Going on after the call limit: the records made since that try come first; a grant may be among them.
    // Records with the same time as that try's newest are read too: they may have come after it.
    const resume = search.resume;
    if (result === undefined && resume?.top !== undefined) {
      while (result === undefined && page.last !== undefined && page.last >= resume.top) {
        page = await reader.page(page.next!);
        result = check(page, stopAt);
      }
    }
    if (result === undefined) {
      const jumpTo = search.hint !== undefined && search.hint > stopAt ? search.hint : resume && resume.at > stopAt ? resume.at : undefined;
      const landed: Seek = jumpTo !== undefined ? await seek(reader, jumpTo, page.next!) : { cursor: page.next! };
      result = landed === 'end' ? 'end' : await scan(reader, landed.cursor, stopAt, landed.page);
    }
    if (result === 'older' || result === 'end') return { cycle: known, calls: reader.calls };
    found = result;
  } catch (err) {
    if (!(err instanceof CallLimit)) throw err;
    return { cycle: known, resume: reader.furthest && { ...reader.furthest, top: newest }, calls: reader.calls };
  }
  const grant = found.grants[0];
  if (known && grant.at === known.anchorAt) return { cycle: known, calls: reader.calls };
  // The period: a second grant within 70 days, on the page already read or found with the calls left.
  const secondStop = Math.max(now - SECOND_BACK_MS, grant.at - 33 * DAY_MS);
  const grants = [grant];
  const onPage = found.grants.find((g) => g.at < grant.at && g.at >= secondStop);
  if (onPage) return { cycle: cycleFromGrants([grant, onPage]), calls: reader.calls };
  try {
    const from = found.cursor + PAGE_SIZE >= (reader.end ?? Infinity) ? undefined : found.cursor + PAGE_SIZE;
    const landed = from === undefined ? 'end' : await seek(reader, grant.at - MIN_PERIOD_MS, from);
    let page = landed === 'end' ? undefined : (landed.page ?? (await reader.page(landed.cursor)));
    while (page) {
      const older = subscriptionGrants(page.items).filter((g) => g.at < grant.at);
      if (older.length > 0) {
        if (older[0].at >= secondStop) grants.push(older[0]);
        break;
      }
      if (page.items.length === 0 || page.next === undefined || (page.last !== undefined && page.last < secondStop)) break;
      page = await reader.page(page.next);
    }
  } catch (err) {
    if (!(err instanceof CallLimit)) throw err;
  }
  return { cycle: cycleFromGrants(grants), calls: reader.calls };
}
