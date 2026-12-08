import * as fs from 'node:fs';
import * as path from 'node:path';
import { dueAlerts } from '../core/alerts';
import { effectiveLimit, effectiveResetAt, remainingRatio, toCard, type ProviderState } from '../core/cards';
import { daysUntil } from '../core/reset';
import { normalizeSettings } from '../core/settings';
import { providers } from '../providers';
import { HttpError, ParseError, type Provider, type Usage } from '../providers/types';
import type { AlertKind, CardView, ErrorKind, Settings } from '../shared/types';
import { LoginRequiredError, McpSession } from './mcpOAuth';
import type { SecretStore } from './secrets';

export const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

export interface AlertEvent {
  kind: AlertKind;
  providerName: string;
  percent: number;
  days: number;
  purchased: number;
}

interface Persisted {
  sent: Record<string, number>;
  last: Record<string, { usage: Usage; fetchedAt: number }>;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function classify(err: unknown): ErrorKind {
  if (err instanceof LoginRequiredError) return 'loginRequired';
  // ElevenLabs answers 400 (not 401) when the value sent is not a key, for example a key ID.
  if (err instanceof HttpError && [400, 401, 403].includes(err.status)) return 'badKey';
  if (err instanceof ParseError) return 'parse';
  return 'network';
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

  constructor(
    dir: string,
    private secrets: SecretStore,
    openBrowser: (url: string) => void | Promise<void>,
    private onChange: (cards: CardView[]) => void,
    private onAlert: (event: AlertEvent) => void,
  ) {
    this.settingsFile = path.join(dir, 'settings.json');
    this.stateFile = path.join(dir, 'state.json');
    this.settings = normalizeSettings(readJson(this.settingsFile), providers);
    const persisted = readJson(this.stateFile) as Partial<Persisted> | undefined;
    this.sent = persisted?.sent ?? {};
    for (const p of providers) {
      const last = persisted?.last?.[p.id];
      this.states.set(p.id, { usage: last?.usage, fetchedAt: last?.fetchedAt, loading: false });
      if (p.auth.kind === 'mcpOAuth') {
        this.sessions.set(p.id, new McpSession(p.id, p.auth.serverUrl, secrets, openBrowser));
      }
    }
  }

  cards(now = Date.now()): CardView[] {
    return providers.map((p) => toCard(p, this.settings.providers[p.id], this.states.get(p.id)!, now));
  }

  hasSecret(p: Provider): boolean {
    return p.auth.kind === 'apiKey' ? this.secrets.has(`key.${p.id}`) : this.sessions.get(p.id)!.hasTokens();
  }

  saveSettings(raw: unknown): void {
    this.settings = normalizeSettings(raw, providers);
    fs.mkdirSync(path.dirname(this.settingsFile), { recursive: true });
    fs.writeFileSync(this.settingsFile, JSON.stringify(this.settings, null, 2), 'utf8');
    this.onChange(this.cards());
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
    const before = session.tokenInfo()?.savedAt;
    await session.login(LOGIN_TIMEOUT_MS);
    // Pressing Log in while the stored tokens still work reuses them: same account, nothing to
    // forget. Newly saved tokens may belong to another account.
    if (session.tokenInfo()?.savedAt !== before) this.forget(id);
  }

  /**
   * The key or login of a provider changed, so it may be another account: drop the last values
   * and the record of sent alerts, which belong to the previous account.
   */
  private forget(id: string): void {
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
    if (this.running) {
      if (afterChange) this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.refreshNow();
      } while (this.again);
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async refreshNow(): Promise<void> {
    const active = providers.filter((p) => this.settings.providers[p.id].enabled);
    for (const p of active) this.states.get(p.id)!.loading = true;
    this.onChange(this.cards());
    await Promise.all(active.map((p) => this.refreshOne(p)));
    this.persist();
  }

  private async refreshOne(p: Provider): Promise<void> {
    const state = this.states.get(p.id)!;
    try {
      let raw: unknown;
      if (p.auth.kind === 'apiKey') {
        const apiKey = this.secrets.get(`key.${p.id}`);
        if (!apiKey) {
          state.error = 'noKey';
          return;
        }
        raw = await p.fetchRaw({ apiKey, fetch });
      } else {
        const session = this.sessions.get(p.id)!;
        if (!session.hasTokens()) {
          state.error = 'loginRequired';
          return;
        }
        raw = await p.fetchRaw({ callTool: (name, args) => session.callTool(name, args), fetch });
      }
      const usage = p.parse(raw);
      // The key or login changed while this query was running: the answer is the old account's.
      if (this.states.get(p.id) !== state) return;
      state.usage = usage;
      state.fetchedAt = Date.now();
      state.error = undefined;
      this.checkAlerts(p, state.usage, state.fetchedAt);
    } catch (err) {
      // The previous usage and its time stay, so the card can still show the last known values.
      state.error = classify(err);
    } finally {
      state.loading = false;
      this.onChange(this.cards());
    }
  }

  private checkAlerts(p: Provider, usage: Usage, now: number): void {
    const ps = this.settings.providers[p.id];
    const ratio = remainingRatio(effectiveLimit(p, ps, usage), usage);
    const resetAt = effectiveResetAt(p, ps, usage, now);
    const result = dueAlerts(
      {
        providerId: p.id,
        ratio,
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
      });
    }
  }

  private persist(): void {
    const last: Persisted['last'] = {};
    for (const [id, s] of this.states) {
      if (s.usage && s.fetchedAt !== undefined) last[id] = { usage: s.usage, fetchedAt: s.fetchedAt };
    }
    const data: Persisted = { sent: this.sent, last };
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    fs.writeFileSync(this.stateFile, JSON.stringify(data), 'utf8');
  }
}
