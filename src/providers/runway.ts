import { ParseError, type McpToolResult, type Provider, type Usage } from './types';

/** Read-only tool of the official Runway MCP server. It spends no credits. */
const BALANCE_TOOL = 'show_plans_and_credits';

interface Structured {
  planName?: unknown;
  credits?: { plan?: unknown; purchased?: unknown; total?: unknown };
  plans?: { current?: unknown; creditsPerMonth?: unknown }[];
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function fromStructured(s: Structured): Usage | undefined {
  const plan = num(s.credits?.plan);
  const purchased = num(s.credits?.purchased);
  if (plan === undefined || purchased === undefined) return undefined;
  const current = Array.isArray(s.plans) ? s.plans.find((p) => p?.current === true) : undefined;
  return {
    plan: typeof s.planName === 'string' ? s.planName : undefined,
    remaining: num(s.credits?.total) ?? plan + purchased,
    planRemaining: plan,
    purchasedRemaining: purchased,
    limit: num(current?.creditsPerMonth),
  };
}

function fromText(text: string): Usage | undefined {
  // Example: "Current plan: Pro." / "Remaining credits: ~1234 (plan: 1200, purchased: 34)."
  const credits = /Remaining credits:\s*~?([\d,]+)\s*\(plan:\s*([\d,]+),\s*purchased:\s*([\d,]+)\)/i.exec(text);
  if (!credits) return undefined;
  const n = (v: string) => Number(v.replace(/,/g, ''));
  return {
    plan: /Current plan:\s*([^.\n]+)\./i.exec(text)?.[1].trim(),
    remaining: n(credits[1]),
    planRemaining: n(credits[2]),
    purchasedRemaining: n(credits[3]),
  };
}

export const runway: Provider = {
  id: 'runway',
  name: 'Runway',
  unit: 'credits',
  group: 'subscription',
  auth: { kind: 'mcpOAuth', serverUrl: 'https://mcp.runwayml.com/mcp' },
  // No read-only tool reports the billing day (whoami was checked: workspace and models only), so
  // the reset is learned by watching the plan credits come back. The clock is used only for a
  // reset date typed by the user.
  manual: { defaultMonthlyQuota: 2250, defaultCycle: 'monthly', resetClock: 'utc' },
  observeReset: true,
  resetAlertDefault: true,

  fetchRaw(ctx) {
    if (!ctx.callTool) throw new Error('MCP session missing');
    return ctx.callTool(BALANCE_TOOL);
  },

  parse(raw) {
    const result = raw as McpToolResult;
    const usage =
      (result.structured ? fromStructured(result.structured as Structured) : undefined) ?? fromText(result.text ?? '');
    if (!usage) throw new ParseError('unexpected plans and credits response');
    return usage;
  },
};
