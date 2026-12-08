import { asNumber, getJson, ParseError, type Provider } from './types';

export const elevenlabs: Provider = {
  id: 'elevenlabs',
  name: 'ElevenLabs',
  unit: 'credits',
  group: 'subscription',
  auth: { kind: 'apiKey', keyHelpUrl: 'https://elevenlabs.io/app/settings/api-keys' },
  // Unused credits roll over on paid plans, so "credits left before reset" is not a loss by default.
  resetAlertDefault: false,

  fetchRaw(ctx) {
    return getJson(ctx, 'https://api.elevenlabs.io/v1/user/subscription', { 'xi-api-key': ctx.apiKey ?? '' });
  },

  parse(raw) {
    if (typeof raw !== 'object' || raw === null) throw new ParseError('not an object');
    const r = raw as Record<string, unknown>;
    const used = asNumber(r.character_count, 'character_count');
    const limit = asNumber(r.character_limit, 'character_limit');
    const reset = r.next_character_count_reset_unix;
    return {
      plan: typeof r.tier === 'string' ? r.tier : undefined,
      remaining: Math.max(0, limit - used),
      limit,
      resetAt: typeof reset === 'number' ? reset * 1000 : undefined,
    };
  },
};
