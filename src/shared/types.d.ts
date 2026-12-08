// Types shared by the main process and the renderer. Display values only: no secrets.

export type Lang = 'en' | 'ko';
export type ResetCycle = 'monthly' | 'days30';
export type AlertKind = 'resetSoon' | 'planDepleted' | 'low';
export type ErrorKind = 'noKey' | 'badKey' | 'loginRequired' | 'network' | 'parse';

export interface ProviderSettings {
  enabled: boolean;
  /** Monthly allowance typed by the user (providers that do not report it). */
  monthlyQuota?: number;
  /** A known reset date, YYYY-MM-DD. */
  resetAnchor?: string;
  resetCycle?: ResetCycle;
  /** Per-provider switch for the "reset soon" alert. */
  resetAlert: boolean;
}

export interface Settings {
  lang: Lang | 'auto';
  /** Minutes between automatic refreshes. 0 turns it off. */
  refreshMinutes: number;
  launchAtLogin: boolean;
  alerts: {
    resetSoon: boolean;
    resetDays: number;
    resetMinPercent: number;
    planDepleted: boolean;
    low: boolean;
    lowPercent: number;
  };
  providers: Record<string, ProviderSettings>;
}

export interface CardView {
  id: string;
  name: string;
  enabled: boolean;
  authKind: 'apiKey' | 'mcpOAuth';
  plan?: string;
  unit: 'credits' | 'characters';
  remaining?: number;
  limit?: number;
  /** 0..1, undefined when the allowance is unknown. */
  ratio?: number;
  planRemaining?: number;
  purchasedRemaining?: number;
  resetAt?: number;
  fetchedAt?: number;
  error?: ErrorKind;
  loading: boolean;
}

export interface ProviderSetupView {
  id: string;
  name: string;
  authKind: 'apiKey' | 'mcpOAuth';
  manualQuota: boolean;
  /** Allowance used when the user typed none and the service reports none. Shown as a hint. */
  defaultMonthlyQuota?: number;
  hasSecret: boolean;
  keyHelpUrl?: string;
}

export interface SettingsView {
  settings: Settings;
  providers: ProviderSetupView[];
  version: string;
}

export interface Api {
  getStrings(): Promise<{ lang: Lang; strings: Record<string, string> }>;
  getCards(): Promise<CardView[]>;
  refresh(): Promise<void>;
  onCards(cb: (cards: CardView[]) => void): void;
  openSettings(): Promise<void>;
  quit(): Promise<void>;
  getSettings(): Promise<SettingsView>;
  saveSettings(s: Settings): Promise<void>;
  setApiKey(id: string, key: string): Promise<boolean>;
  clearSecret(id: string): Promise<void>;
  login(id: string): Promise<{ ok: boolean; error?: string }>;
  resize(height: number): Promise<void>;
  openExternal(url: string): Promise<void>;
}
