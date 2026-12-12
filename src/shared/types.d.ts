// Types shared by the main process and the renderer. Display values only: no secrets.

export type Lang = 'en' | 'ko';
export type ResetCycle = 'monthly' | 'days30';
export type AlertKind = 'resetSoon' | 'planDepleted' | 'low';
/**
 * transient: network error, time-out, HTTP 5xx or 429; the app tries again by itself.
 * other: any other failure; `CardView.errorDetail` names it.
 */
export type ErrorKind = 'noKey' | 'badKey' | 'loginRequired' | 'transient' | 'parse' | 'other';
export type Unit = 'credits' | 'characters' | 'usd';
/** subscription: a monthly allowance that resets. prepaid: a balance that only goes down. */
export type ProviderGroup = 'subscription' | 'prepaid';
/**
 * Where a displayed value comes from.
 * service: reported by the service. observed: learned by the app from its own checks.
 * manual: typed by the user. default: the provider's built-in fallback.
 * estimated: computed from what the service reports, following its documentation.
 */
export type Source = 'service' | 'observed' | 'manual' | 'default' | 'estimated';

export interface ProviderSettings {
  enabled: boolean;
  /** Monthly allowance typed by the user. Overrides what the service reports. */
  monthlyQuota?: number;
  /** A known reset date typed by the user, YYYY-MM-DD. Overrides what the service reports. */
  resetAnchor?: string;
  resetCycle?: ResetCycle;
  /** Per-provider switch for the "reset soon" alert. */
  resetAlert: boolean;
  /** Prepaid balances: alert at or below this amount. undefined turns the alert off. */
  lowAmount?: number;
}

export interface Settings {
  /** Format of this file. Files written by version 0.1 have no schema field. */
  schema: 2;
  lang: Lang | 'auto';
  /** Minutes between automatic refreshes. 0 turns it off. */
  refreshMinutes: number;
  launchAtLogin: boolean;
  /** Look for a new version on GitHub once a day. */
  updateCheck: boolean;
  alerts: {
    resetSoon: boolean;
    resetDays: number;
    resetMinPercent: number;
    planDepleted: boolean;
    low: boolean;
    lowPercent: number;
  };
  /** Provider ids in the order of the cards. Holds every known provider. */
  order: string[];
  providers: Record<string, ProviderSettings>;
}

export interface CardView {
  id: string;
  name: string;
  /** Turned on by the user and a key or login is stored. Only these cards are shown. */
  enabled: boolean;
  authKind: 'apiKey' | 'mcpOAuth';
  group: ProviderGroup;
  plan?: string;
  unit: Unit;
  /** The big number. For services that split credits this is the plan credits. */
  remaining?: number;
  limit?: number;
  limitSource?: Source;
  /** 0..1, undefined when the allowance is unknown. */
  ratio?: number;
  /** Credits bought on top of the plan, shown on their own line. */
  purchasedRemaining?: number;
  resetAt?: number;
  resetSource?: Source;
  fetchedAt?: number;
  error?: ErrorKind;
  /** Short code of an `other` error: an OAuth error code, an HTTP status or an error name. */
  errorDetail?: string;
  /** The reset time has passed and the plan credits have not come back yet. */
  pendingGrant?: 'waiting' | 'check';
  /** The service's records are being searched for the allowance and the reset. */
  cycleSearching?: boolean;
  /** The stored allowance may not fit this account any more (another account or plan). */
  cycleUnsure?: boolean;
  loading: boolean;
}

export interface ProviderSetupView {
  id: string;
  name: string;
  authKind: 'apiKey' | 'mcpOAuth';
  group: ProviderGroup;
  unit: Unit;
  manualQuota: boolean;
  /** Allowance used when the user typed none and the service reports none. Shown as a hint. */
  defaultMonthlyQuota?: number;
  hasSecret: boolean;
  keyHelpUrl?: string;
  /** Values in use right now and where they come from, for the hints next to the input fields. */
  limit?: number;
  limitSource?: Source;
  resetAt?: number;
  resetSource?: Source;
}

export interface SettingsView {
  settings: Settings;
  providers: ProviderSetupView[];
  version: string;
  /** No settings were ever saved on this computer: the window opens on the service list. */
  firstRun: boolean;
  /** A newer published version, if one was found. */
  update?: UpdateInfo;
}

export interface UpdateInfo {
  version: string;
  url: string;
}

export interface Api {
  getStrings(): Promise<{ lang: Lang; strings: Record<string, string> }>;
  getCards(): Promise<CardView[]>;
  refresh(): Promise<void>;
  onCards(cb: (cards: CardView[]) => void): void;
  /** Opens the settings window, optionally on the service list. */
  /** `tab`: 'services', or a provider id for that service's settings. */
  openSettings(tab?: string): Promise<void>;
  quit(): Promise<void>;
  getSettings(): Promise<SettingsView>;
  saveSettings(s: Settings): Promise<void>;
  setApiKey(id: string, key: string): Promise<boolean>;
  /** `everything`: also what the app learned (the service was removed from the list with its login). */
  clearSecret(id: string, everything?: boolean): Promise<void>;
  login(id: string): Promise<{ ok: boolean; error?: string }>;
  resize(height: number): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** A newer published version, if one was found. */
  getUpdate(): Promise<UpdateInfo | undefined>;
  openDiagnostics(): Promise<void>;
}
