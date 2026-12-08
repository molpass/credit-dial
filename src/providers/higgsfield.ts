import { ParseError, type McpToolResult, type Provider } from './types';

/** Read-only tool of the official Higgsfield MCP server. It spends no credits. */
const BALANCE_TOOL = 'balance';

function fromText(text: string) {
  // Example: "Credits: 1234.5 | Plan: ultra"
  const match = /Credits:\s*([\d,]+(?:\.\d+)?)\s*\|\s*Plan:\s*([^\s|]+)/i.exec(text);
  if (!match) return undefined;
  return { credits: Number(match[1].replace(/,/g, '')), plan: match[2] };
}

export const higgsfield: Provider = {
  id: 'higgsfield',
  name: 'Higgsfield',
  unit: 'credits',
  auth: { kind: 'mcpOAuth', serverUrl: 'https://mcp.higgsfield.ai/mcp' },
  // The response has no monthly allowance and no reset date: the user types both.
  // Annual plans reset every 30 days according to the Higgsfield help center.
  manual: { defaultCycle: 'days30', resetClock: 'local' },
  resetAlertDefault: true,

  fetchRaw(ctx) {
    if (!ctx.callTool) throw new Error('MCP session missing');
    return ctx.callTool(BALANCE_TOOL);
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
