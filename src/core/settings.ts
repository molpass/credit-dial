import type { ProviderSettings, Settings } from '../shared/types';
import type { Provider } from '../providers/types';

export function defaultProviderSettings(p: Provider): ProviderSettings {
  return {
    enabled: true,
    monthlyQuota: p.manual?.defaultMonthlyQuota,
    resetAnchor: undefined,
    resetCycle: p.manual?.defaultCycle,
    resetAlert: p.resetAlertDefault,
  };
}

export function defaultSettings(providers: Provider[]): Settings {
  return {
    lang: 'auto',
    refreshMinutes: 30,
    launchAtLogin: false,
    alerts: {
      resetSoon: true,
      resetDays: 3,
      resetMinPercent: 30,
      planDepleted: true,
      low: true,
      lowPercent: 10,
    },
    providers: Object.fromEntries(providers.map((p) => [p.id, defaultProviderSettings(p)])),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function num(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

/**
 * Builds valid settings from whatever was stored (or sent by the settings window): unknown
 * fields are dropped, missing or invalid ones take defaults, new providers get default entries.
 */
export function normalizeSettings(raw: unknown, providers: Provider[]): Settings {
  const d = defaultSettings(providers);
  if (!isObject(raw)) return d;
  const a = isObject(raw.alerts) ? raw.alerts : {};
  const rp = isObject(raw.providers) ? raw.providers : {};
  const out: Settings = {
    lang: raw.lang === 'en' || raw.lang === 'ko' ? raw.lang : 'auto',
    refreshMinutes: Math.round(num(raw.refreshMinutes, d.refreshMinutes, 0, 1440)),
    launchAtLogin: bool(raw.launchAtLogin, d.launchAtLogin),
    alerts: {
      resetSoon: bool(a.resetSoon, d.alerts.resetSoon),
      resetDays: num(a.resetDays, d.alerts.resetDays, 0, 31),
      resetMinPercent: num(a.resetMinPercent, d.alerts.resetMinPercent, 0, 100),
      planDepleted: bool(a.planDepleted, d.alerts.planDepleted),
      low: bool(a.low, d.alerts.low),
      lowPercent: num(a.lowPercent, d.alerts.lowPercent, 0, 100),
    },
    providers: {},
  };
  for (const p of providers) {
    const def = d.providers[p.id];
    const s = isObject(rp[p.id]) ? (rp[p.id] as Record<string, unknown>) : {};
    const quota = typeof s.monthlyQuota === 'number' && s.monthlyQuota > 0 ? s.monthlyQuota : undefined;
    out.providers[p.id] = {
      enabled: bool(s.enabled, def.enabled),
      // An entry that exists without a quota means the user cleared it: do not restore the default.
      monthlyQuota: p.manual ? (isObject(rp[p.id]) ? quota : def.monthlyQuota) : undefined,
      resetAnchor:
        p.manual && typeof s.resetAnchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.resetAnchor)
          ? s.resetAnchor
          : undefined,
      resetCycle: p.manual ? (s.resetCycle === 'monthly' || s.resetCycle === 'days30' ? s.resetCycle : def.resetCycle) : undefined,
      resetAlert: bool(s.resetAlert, def.resetAlert),
    };
  }
  return out;
}
