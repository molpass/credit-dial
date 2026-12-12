import * as fs from 'node:fs';
import * as path from 'node:path';
import { dueAlerts } from '../core/alerts';
import { basis, effectiveLimit, effectiveReset, remainingRatio, toCard, type Learned, type ProviderState, type Sourced } from '../core/cards';
import { needsCycleFetch, observedReset } from '../core/cycle';
import { lastReset, pendingGrant } from '../core/pending';
import { daysUntil } from '../core/reset';
import { normalizeSettings } from '../core/settings';
import { providers } from '../providers';
import { HttpError, ParseError, type FetchContext, type Provider, type Usage } from '../providers/types';
import type { AlertKind, CardView, ErrorKind, Settings } from '../shared/types';
import { DiagnosticLog } from './diagnostics';
import { AuthError, isTransient, LoginRequiredError, McpSession, TransientError } from './mcpOAuth';
import type { SecretStore } from './secrets';

export const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
/** After a temporary failure the service is tried again after 1, 5 and 15 minutes, then on the usual schedule. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000];

export interface AlertEvent {
  kind: AlertKind;
  providerName: string;
  percent: number;
  days: number;
  purchased: number;
  /** The balance, for the alert of a prepaid service. */
  remaining: number;
  prepaid: boolean;
  /** The reset time has passed and the plan credits have not come yet: the alert may be about that. */
  pendingGrant: boolean;
}

export interface EngineOptions {
  /** A service went from working to "login required". Called once until it works again. */
  onLoginRequired?: (providerName: string) => void;
}

interface Persisted {
  sent: Record<string, number>;
  last: Record<string, { usage: Usage; fetchedAt: number; learned?: Learned }>;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** What a failed query means for the card. `detail` names an `other` error. */
export function classify(err: unknown): { kind: ErrorKind; detail?: string } {
  if (err instanceof LoginRequiredError) return { kind: 'loginRequired' };
  if (err instanceof TransientError) return { kind: 'transient', detail: err.detail };
  if (err instanceof AuthError) return { kind: 'other', detail: err.code };
  if (err instanceof HttpError) {
    if (err.status >= 500 || err.status === 429) return { kind: 'transient', detail: String(err.status) };
    // ElevenLabs answers 400 (not 401) when the value sent is not a key, for example a key ID.
    if ([400, 401, 403].includes(err.status)) return { kind: 'badKey' };
    return { kind: 'other', detail: `HTTP ${err.status}` };
  }
  if (err instanceof ParseError) return { kind: 'parse' };
  if (isTransient(err)) return { kind: 'transient', detail: err instanceof Error ? err.name : undefined };
  return { kind: 'other', detail: err instanceof Error ? err.name.slice(0, 40) : 'unknown' };
}

/** Queries providers, keeps the last values, and decides which alerts are due. Main process only. */
export class Engine {
  settings: Settings;
  private states = new Map<string, ProviderState>();
  private sessions = new Map<string, McpSession>();
  private sent: Record<string, number> = {};
  private settingsFile: string;
  private stateFile: string;
  private running?: Promise<void>;
  private again = false;
  /** Providers to query in the run that follows the one in flight; undefined means all. */
  private againOnly?: Set<string>;
  /** The providers of the pass in flight; undefined while it covers all of them. */
  private runningOnly?: Set<string>;
  private retries = new Map<string, { count: number; timer?: NodeJS.Timeout }>();
  private diagnostics: DiagnosticLog;
  private onLoginRequired: (providerName: string) => void;
  /** Nothing was ever set up on this computer: no settings file and no key or login. */
  firstRun: boolean;

  constructor(
    dir: string,
    private secrets: SecretStore,
    openBrowser: (url: string) => void | Promise<void>,
    private onChange: (cards: CardView[]) => void,
    private onAlert: (event: AlertEvent) => void,
    options: EngineOptions = {},
  ) {
    this.onLoginRequired = options.onLoginRequired ?? (() => undefined);
    this.diagnostics = new DiagnosticLog(dir);
    this.settingsFile = path.join(dir, 'settings.json');
    this.stateFile = path.join(dir, 'state.json');
    const stored = readJson(this.settingsFile);
    this.settings = normalizeSettings(stored, providers);
    const persisted = readJson(this.stateFile) as Partial<Persisted> | undefined;
    this.sent = persisted?.sent ?? {};
    for (const p of providers) {
      const last = persisted?.last?.[p.id];
      this.states.set(p.id, { usage: last?.usage, fetchedAt: last?.fetchedAt, learned: last?.learned, loading: false });
      if (p.auth.kind === 'mcpOAuth') {
        this.sessions.set(
          p.id,
          new McpSession(p.id, p.auth.serverUrl, secrets, openBrowser, undefined, { onEvent: (e) => this.diagnostics.add(e) }),
        );
      }
    }
    // Version 0.1 wrote the settings file only when Save was pressed, so a computer can hold keys
    // and logins without one. Those services were shown by 0.1 and stay on.
    const ready = stored === undefined ? providers.filter((p) => this.hasSecret(p)) : [];
    this.firstRun = stored === undefined && ready.length === 0;
    if (ready.length > 0) {
      for (const p of ready) this.settings.providers[p.id].enabled = true;
      this.writeSettings();
    }
  }

  private ordered(): Provider[] {
    return this.settings.order.map((id) => providers.find((p) => p.id === id)).filter((p): p is Provider => p !== undefined);
  }

  /** Turned on by the user and a key or login is stored. Only these are queried and shown. */
  private shown(p: Provider): boolean {
    return this.settings.providers[p.id].enabled && this.hasSecret(p);
  }

  cards(now = Date.now()): CardView[] {
    return this.ordered().map((p) => {
      const state = this.states.get(p.id)!;
      const card = toCard(p, this.settings.providers[p.id], state, now, this.shown(p));
      card.errorDetail = state.error === 'other' ? state.errorDetail : undefined;
      card.pendingGrant =
        state.usage && state.fetchedAt !== undefined
          ? pendingGrant(p, this.settings.providers[p.id], state.usage, state.learned, now, state.fetchedAt)
          : undefined;
      return card;
    });
  }

  /** Path of the diagnostic record, for the settings window. */
  diagnosticsFile(): string {
    return this.diagnostics.file;
  }

  /** Allowance and next reset in use for a provider, with their sources, for the settings window. */
  resolved(p: Provider, now = Date.now()): { limit?: Sourced; reset?: Sourced } {
    const state = this.states.get(p.id)!;
    if (!state.usage) return {};
    const ps = this.settings.providers[p.id];
    return {
      limit: effectiveLimit(p, ps, state.usage, state.learned),
      reset: effectiveReset(p, ps, state.usage, state.learned, now),
    };
  }

  hasSecret(p: Provider): boolean {
    return p.auth.kind === 'apiKey' ? this.secrets.has(`key.${p.id}`) : this.sessions.get(p.id)!.hasLogin();
  }

  saveSettings(raw: unknown): void {
    this.settings = normalizeSettings(raw, providers);
    this.writeSettings();
    this.firstRun = false;
    this.onChange(this.cards());
  }

  private writeSettings(): void {
    fs.mkdirSync(path.dirname(this.settingsFile), { recursive: true });
    fs.writeFileSync(this.settingsFile, JSON.stringify(this.settings, null, 2), 'utf8');
  }

  setApiKey(id: string, key: string): void {
    const trimmed = key.trim();
    if (!trimmed || !providers.some((p) => p.id === id && p.auth.kind === 'apiKey')) throw new Error('invalid key');
    // Saving the key that is already stored is the same account: keep its values and alert record.
    if (this.secrets.get(`key.${id}`) === trimmed) return;
    this.secrets.set(`key.${id}`, trimmed);
    this.forget(id);
  }

  /** Removes the API key or logs out. */
  clearSecret(id: string): void {
    this.secrets.delete(`key.${id}`);
    this.sessions.get(id)?.logout();
    this.forget(id);
  }

  async login(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) throw new Error('unknown provider');
    // Pressing Log in while the stored tokens still work reuses them, renewed if needed: same
    // account, nothing to forget. A login in the browser may be another account.
    if (await session.login(LOGIN_TIMEOUT_MS)) this.forget(id);
  }

  /**
   * The key or login of a provider changed, so it may be another account: drop the last values
   * and the record of sent alerts, which belong to the previous account.
   */
  private forget(id: string): void {
    this.cancelRetry(id);
    this.states.set(id, { loading: false });
    for (const key of Object.keys(this.sent)) if (key.startsWith(`${id}:`)) delete this.sent[key];
    this.persist();
    this.onChange(this.cards());
  }

  /**
   * One refresh at a time: a call while one runs waits for the same run. After a key, login or
   * settings change pass `afterChange`, so that a run already in flight is followed by another
   * one; the run in flight may have looked at that provider before the change.
   */
  refreshAll(afterChange = false): Promise<void> {
    return this.run(undefined, afterChange);
  }

  /** Queries one provider again, after a temporary failure. Runs after a run already in flight. */
  private retry(id: string): Promise<void> {
    return this.run(new Set([id]), true);
  }

  private run(only: Set<string> | undefined, afterChange: boolean): Promise<void> {
    if (this.running) {
      // A request for every provider while the run in flight covers only some (a retry) is not
      // covered by that run: it follows it.
      if (afterChange || (only === undefined && this.runningOnly !== undefined)) {
        // A request for every provider covers one for a single provider.
        if (!this.again) this.againOnly = only && new Set(only);
        else if (this.againOnly && only) for (const id of only) this.againOnly.add(id);
        else this.againOnly = undefined;
        this.again = true;
      }
      return this.running;
    }
    this.running = (async () => {
      let next = only;
      do {
        this.again = false;
        this.againOnly = undefined;
        this.runningOnly = next;
        await this.refreshNow(next);
        next = this.againOnly;
      } while (this.again);
    })().finally(() => {
      this.running = undefined;
      this.runningOnly = undefined;
    });
    return this.running;
  }

  private async refreshNow(only?: Set<string>): Promise<void> {
    const active = providers.filter((p) => this.shown(p) && (only === undefined || only.has(p.id)));
    for (const p of active) this.states.get(p.id)!.loading = true;
    this.onChange(this.cards());
    await Promise.all(active.map((p) => this.refreshOne(p)));
    this.persist();
  }

  private async refreshOne(p: Provider): Promise<void> {
    const state = this.states.get(p.id)!;
    try {
      let ctx: FetchContext;
      if (p.auth.kind === 'apiKey') {
        const apiKey = this.secrets.get(`key.${p.id}`);
        if (!apiKey) {
          state.error = 'noKey';
          return;
        }
        ctx = { apiKey, fetch };
      } else {
        const session = this.sessions.get(p.id)!;
        if (!session.hasTokens()) {
          state.error = 'loginRequired';
          this.noticeLoginRequired(p);
          return;
        }
        ctx = { callTool: (name, args) => session.callTool(name, args), fetch };
      }
      const usage = p.parse(await p.fetchRaw(ctx));
      const now = Date.now();
      const learned: Learned = { ...state.learned };
      const before = state.usage ? basis(state.usage) : undefined;
      if (p.fetchCycle && needsCycleFetch(learned, before, basis(usage), now)) {
        try {
          // Finding nothing keeps what is stored: the records may simply be further back.
          learned.cycle = (await p.fetchCycle(ctx, learned.cycle)) ?? learned.cycle;
          learned.cycleCheckedAt = now;
        } catch {
          // The balance is still good. The records are tried again on a later check.
        }
      }
      // The key or login changed while this query was running: the answer is the old account's.
      if (this.states.get(p.id) !== state) return;
      if (p.observeReset && before !== undefined && state.fetchedAt !== undefined) {
        const limit = effectiveLimit(p, this.settings.providers[p.id], usage, learned)?.value;
        learned.observedAt =
          observedReset({ value: before, at: state.fetchedAt }, { value: basis(usage), at: now }, limit) ?? learned.observedAt;
      }
      // The last check before the latest reset shows what the balance was before the grant.
      const reset = lastReset(p, this.settings.providers[p.id], usage, learned, now);
      if (reset !== undefined && before !== undefined && state.fetchedAt !== undefined && state.fetchedAt < reset) {
        learned.preReset = { at: reset, value: before };
      }
      state.usage = usage;
      state.fetchedAt = now;
      state.learned = learned;
      state.error = undefined;
      state.errorDetail = undefined;
      this.cancelRetry(p.id);
      delete this.sent[`${p.id}:loginRequired`];
      this.checkAlerts(p, usage, learned, now);
    } catch (err) {
      // The previous usage and its time stay, so the card can still show the last known values.
      if (this.states.get(p.id) !== state) return;
      const { kind, detail } = classify(err);
      state.error = kind;
      state.errorDetail = detail;
      this.diagnostics.add({ service: p.id, event: 'query', ok: false, kind, code: detail });
      if (kind === 'transient') this.scheduleRetry(p.id);
      else this.cancelRetry(p.id);
      if (kind === 'loginRequired') this.noticeLoginRequired(p);
    } finally {
      state.loading = false;
      this.onChange(this.cards());
    }
  }

  /** 1, 5 and 15 minutes after the first, second and third temporary failure in a row; then the usual schedule. */
  private scheduleRetry(id: string): void {
    const r = this.retries.get(id) ?? { count: 0 };
    clearTimeout(r.timer);
    r.timer = undefined;
    if (r.count < RETRY_DELAYS_MS.length) {
      r.timer = setTimeout(() => void this.retry(id), RETRY_DELAYS_MS[r.count]);
      r.timer.unref?.();
    }
    r.count += 1;
    this.retries.set(id, r);
  }

  private cancelRetry(id: string): void {
    clearTimeout(this.retries.get(id)?.timer);
    this.retries.delete(id);
  }

  /** Sent once per stretch of "login required"; armed again by the next good query. */
  private noticeLoginRequired(p: Provider): void {
    const key = `${p.id}:loginRequired`;
    if (this.sent[key] !== undefined) return;
    this.sent[key] = Date.now();
    this.diagnostics.add({ service: p.id, event: 'login', ok: false, kind: 'loginRequired' });
    this.onLoginRequired(p.name);
  }

  private checkAlerts(p: Provider, usage: Usage, learned: Learned, now: number): void {
    const ps = this.settings.providers[p.id];
    const ratio = remainingRatio(effectiveLimit(p, ps, usage, learned)?.value, usage);
    const resetAt = effectiveReset(p, ps, usage, learned, now)?.value;
    const prepaid = p.group === 'prepaid';
    const result = dueAlerts(
      {
        providerId: p.id,
        ratio,
        remaining: prepaid ? usage.remaining : undefined,
        lowAmount: prepaid ? ps.lowAmount : undefined,
        planRemaining: usage.planRemaining,
        purchasedRemaining: usage.purchasedRemaining,
        resetAt,
        now,
        resetAlert: ps.resetAlert,
        thresholds: this.settings.alerts,
      },
      this.sent,
    );
    this.sent = result.sent;
    for (const kind of result.due) {
      this.onAlert({
        kind,
        providerName: p.name,
        percent: Math.round((ratio ?? 0) * 100),
        days: resetAt === undefined ? 0 : daysUntil(resetAt, now),
        purchased: usage.purchasedRemaining ?? 0,
        remaining: usage.remaining,
        prepaid,
        pendingGrant: pendingGrant(p, ps, usage, learned, now, now) !== undefined, // checked right after a good query
      });
    }
  }

  private persist(): void {
    const last: Persisted['last'] = {};
    for (const [id, s] of this.states) {
      if (s.usage && s.fetchedAt !== undefined) last[id] = { usage: s.usage, fetchedAt: s.fetchedAt, learned: s.learned };
    }
    const data: Persisted = { sent: this.sent, last };
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    fs.writeFileSync(this.stateFile, JSON.stringify(data), 'utf8');
  }
}
