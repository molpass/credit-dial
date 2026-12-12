import type { UpdateInfo } from '../shared/types';

export const RELEASES_LATEST_URL = 'https://api.github.com/repos/molpass/credit-dial/releases/latest';
export const DAY_MS = 86_400_000;

/** "0.3.0" or "v0.3.0" as numbers. A pre-release ("0.4.0-beta.1") or anything else is undefined. */
export function parseVersion(text: unknown): number[] | undefined {
  if (typeof text !== 'string') return undefined;
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  return m ? m.slice(1).map(Number) : undefined;
}

/** -1, 0 or 1. Versions that cannot be read compare as equal, so they never count as newer. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}

/**
 * The release from GitHub's "latest release" answer when it is newer than `current`. Drafts and
 * pre-releases never count, and only links to the project's own release pages are kept.
 */
export function newerRelease(body: unknown, current: string): UpdateInfo | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const r = body as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown };
  if (r.draft === true || r.prerelease === true) return undefined;
  const version = parseVersion(r.tag_name);
  if (!version || typeof r.html_url !== 'string') return undefined;
  if (!r.html_url.startsWith('https://github.com/molpass/credit-dial/releases/')) return undefined;
  const text = version.join('.');
  return compareVersions(text, current) > 0 ? { version: text, url: r.html_url } : undefined;
}

/** A check is due when none was made in the last day (or the clock went back). */
export function checkDue(lastCheckAt: number | undefined, now: number): boolean {
  return lastCheckAt === undefined || now - lastCheckAt >= DAY_MS || now < lastCheckAt;
}
