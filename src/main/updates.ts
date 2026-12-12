import * as fs from 'node:fs';
import * as path from 'node:path';
import { checkDue, compareVersions, newerRelease, RELEASES_LATEST_URL } from '../core/version';
import type { UpdateInfo } from '../shared/types';

interface Saved {
  checkedAt?: number;
  latest?: UpdateInfo;
  /** Versions a notification was already shown for. */
  notified: string[];
}

const HOUR_MS = 3_600_000;

/**
 * Looks for a newer published version once a day: one unauthenticated request to GitHub's
 * "latest release" endpoint. Nothing is downloaded or installed. A failed check is silent and is
 * tried again the next day.
 */
export class UpdateChecker {
  private file: string;
  private saved: Saved;
  private timer?: NodeJS.Timeout;
  /** Set by stop(): an answer that comes later is dropped. */
  private stopped = false;
  /** A check is out; another call waits for the next hour. */
  private checking = false;

  constructor(
    dir: string,
    private current: string,
    private onNew: (info: UpdateInfo) => void,
    private fetchFn: typeof fetch = fetch,
    private now: () => number = Date.now,
  ) {
    this.file = path.join(dir, 'update.json');
    let saved: Partial<Saved> = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Saved>;
    } catch {
      // No file yet.
    }
    this.saved = { checkedAt: saved.checkedAt, latest: saved.latest, notified: Array.isArray(saved.notified) ? saved.notified : [] };
  }

  /** The newer version found, if it is still newer than the one running. */
  latest(): UpdateInfo | undefined {
    const l = this.saved.latest;
    return l && compareVersions(l.version, this.current) > 0 ? l : undefined;
  }

  /** Checks now if a day has passed, and then every hour whether a day has passed. */
  start(): void {
    this.stop();
    this.stopped = false;
    void this.checkIfDue();
    this.timer = setInterval(() => void this.checkIfDue(), HOUR_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  async checkIfDue(): Promise<void> {
    if (this.checking || !checkDue(this.saved.checkedAt, this.now())) return;
    this.checking = true;
    const previous = this.saved.checkedAt;
    this.saved.checkedAt = this.now();
    try {
      const res = await this.fetchFn(RELEASES_LATEST_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'credit-dial' },
        signal: AbortSignal.timeout(30_000),
      });
      // Turned off while the request was out: no notification, nothing recorded as shown.
      const latest = res.ok ? newerRelease(await res.json(), this.current) : undefined;
      if (this.stopped) {
        // Dropped: the next check, once turned on again, is not held back by this one.
        this.saved.checkedAt = previous;
      } else if (res.ok) {
        this.saved.latest = latest;
        const info = latest;
        if (info && !this.saved.notified.includes(info.version)) {
          this.saved.notified.push(info.version);
          this.onNew(info);
        }
      }
    } catch {
      // Silent: tried again the next day.
    } finally {
      this.checking = false;
    }
    this.write();
  }

  private write(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.saved), 'utf8');
    } catch {
      // Not saved: the next start checks again.
    }
  }
}
