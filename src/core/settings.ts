import type { ProviderSettings, Settings } from '../shared/types';
import type { Provider } from '../providers/types';

export function defaultProviderSettings(p: Provider): ProviderSettings {
  return {
    // The user picks the services to show. Nothing is on until picked.
    enabled: false,
    // Only what the user typed is stored. Automatic values are applied in core/cards.
    monthlyQuota: undefined,
    resetAnchor: undefined,
    resetCycle: p.group === 'subscription' ? (p.manual?.defaultCycle ?? 'monthly') : undefined,
    resetAlert: p.resetAlertDefault,
    lowAmount: undefined,
  };
}

export function defaultSettings(providers: Provider[]): Settings {
  return {
    schema: 2,
    lang: 'auto',
    refreshMinutes: 30,
    launchAtLogin: false,
    updateCheck: true,
    alerts: {
      resetSoon: true,
      resetDays: 3,
      resetMinPercent: 30,
      planDepleted: true,
      low: true,
      lowPercent: 10,
    },
    order: providers.map((p) => p.id),
    providers: Object.fromEntries(providers.map((p) => [p.id, defaultProviderSettings(p)])),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function num(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const positive = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/**
 * Builds valid settings from whatever was stored (or sent by the settings window): unknown
 * fields are dropped, missing or invalid ones take defaults, new providers get default entries.
 *
 * A file written by version 0.1 has no `schema`. Its services stay as they were (0.1 showed every
 * service unless it was turned off); services added later start turned off.
 */
export function normalizeSettings(raw: unknown, providers: Provider[]): Settings {
  const d = defaultSettings(providers);
  if (!isObject(raw)) return d;
  const fromV1 = raw.schema !== 2;
  const a = isObject(raw.alerts) ? raw.alerts : {};
  const rp = isObject(raw.providers) ? raw.providers : {};
  const known = new Set(providers.map((p) => p.id));
  const stored = Array.isArray(raw.order) ? raw.order.filter((id): id is string => typeof id === 'string' && known.has(id)) : [];
  const order = [...new Set(stored)];
  for (const id of d.order) if (!order.includes(id)) order.push(id);

  const out: Settings = {
    schema: 2,
    lang: raw.lang === 'en' || raw.lang === 'ko' ? raw.lang : 'auto',
    refreshMinutes: Math.round(num(raw.refreshMinutes, d.refreshMinutes, 0, 1440)),
    launchAtLogin: bool(raw.launchAtLogin, d.launchAtLogin),
    updateCheck: bool(raw.updateCheck, d.updateCheck),
    alerts: {
      resetSoon: bool(a.resetSoon, d.alerts.resetSoon),
      resetDays: num(a.resetDays, d.alerts.resetDays, 0, 31),
      resetMinPercent: num(a.resetMinPercent, d.alerts.resetMinPercent, 0, 100),
      planDepleted: bool(a.planDepleted, d.alerts.planDepleted),
      low: bool(a.low, d.alerts.low),
      lowPercent: num(a.lowPercent, d.alerts.lowPercent, 0, 100),
    },
    order,
    providers: {},
  };
  for (const p of providers) {
    const def = d.providers[p.id];
    const present = isObject(rp[p.id]);
    const s = present ? (rp[p.id] as Record<string, unknown>) : {};
    const subscription = p.group === 'subscription';
    out.providers[p.id] = {
      enabled: bool(s.enabled, fromV1 && present),
      monthlyQuota: subscription ? positive(s.monthlyQuota) : undefined,
      resetAnchor:
        subscription && typeof s.resetAnchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.resetAnchor) ? s.resetAnchor : undefined,
      resetCycle: subscription ? (s.resetCycle === 'monthly' || s.resetCycle === 'days30' ? s.resetCycle : def.resetCycle) : undefined,
      resetAlert: bool(s.resetAlert, def.resetAlert),
      // 0 is a real choice (alert only when nothing is left); only an empty field turns it off.
      lowAmount: !subscription && typeof s.lowAmount === 'number' && Number.isFinite(s.lowAmount) && s.lowAmount >= 0 ? s.lowAmount : undefined,
    };
  }
  return out;
}
