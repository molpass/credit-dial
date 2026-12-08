import { asNumber, getJson, ParseError, type Provider } from './types';

export const firecrawl: Provider = {
  id: 'firecrawl',
  name: 'Firecrawl',
  unit: 'credits',
  auth: { kind: 'apiKey', keyHelpUrl: 'https://www.firecrawl.dev/app/api-keys' },
  resetAlertDefault: true,

  fetchRaw(ctx) {
    return getJson(ctx, 'https://api.firecrawl.dev/v2/team/credit-usage', {
      Authorization: `Bearer ${ctx.apiKey ?? ''}`,
    });
  },

  parse(raw) {
    const data = (raw as { data?: Record<string, unknown> } | null)?.data;
    if (typeof data !== 'object' || data === null) throw new ParseError('missing data');
    const remaining = asNumber(data.remainingCredits, 'remainingCredits');
    // planCredits leaves out coupons, credit packs and auto-recharge, so remaining can exceed it.
    const plan = typeof data.planCredits === 'number' ? data.planCredits : undefined;
    const end = typeof data.billingPeriodEnd === 'string' ? Date.parse(data.billingPeriodEnd) : NaN;
    return {
      remaining,
      limit: plan !== undefined && plan > 0 ? plan : undefined,
      resetAt: Number.isFinite(end) ? end : undefined,
    };
  },
};
