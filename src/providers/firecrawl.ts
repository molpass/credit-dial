import { asNumber, getJson, ParseError, type Provider } from './types';

export const firecrawl: Provider = {
  id: 'firecrawl',
  name: 'Firecrawl',
  unit: 'credits',
  group: 'subscription',
  auth: { kind: 'apiKey', keyHelpUrl: 'https://www.firecrawl.dev/app/api-keys' },
  // Plan credits reset every month, on yearly billing too (docs.firecrawl.dev/billing), while
  // billingPeriodEnd is then a year away: the monthly date is computed from the period, and a
  // reset the app observes replaces that estimate.
  observeReset: true,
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
    const time = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : undefined);
    const start = time(data.billingPeriodStart);
    const end = time(data.billingPeriodEnd);
    return {
      remaining,
      limit: plan !== undefined && plan > 0 ? plan : undefined,
      // The end of the period alone is not a reset date: on yearly billing it is a year away.
      // Without both ends the reset is left to observation, or shown as unknown.
      periodStart: end === undefined ? undefined : start,
      periodEnd: start === undefined ? undefined : end,
    };
  },
};
