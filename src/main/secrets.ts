import { safeStorage } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * API keys and OAuth tokens, encrypted with Electron safeStorage (Windows DPAPI) and kept in the
 * user data folder. Nothing is written when encryption is unavailable.
 */
export class SecretStore {
  private file: string;
  private cache: Record<string, string>;

  constructor(dir: string) {
    this.file = path.join(dir, 'secrets.json');
    try {
      this.cache = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, string>;
    } catch {
      this.cache = {};
    }
  }

  has(key: string): boolean {
    return key in this.cache;
  }

  get(key: string): string | undefined {
    const stored = this.cache[key];
    if (stored === undefined) return undefined;
    try {
      return safeStorage.decryptString(Buffer.from(stored, 'base64'));
    } catch {
      // Encrypted by another Windows user or a damaged entry: treat as absent.
      return undefined;
    }
  }

  set(key: string, value: string): void {
    this.setMany([[key, value]]);
  }

  /** Several entries in one write, so they are saved together or not at all. */
  setMany(entries: [string, string][]): void {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('encryption unavailable');
    const next = { ...this.cache };
    for (const [key, value] of entries) next[key] = safeStorage.encryptString(value).toString('base64');
    this.write(next);
    this.cache = next;
  }

  delete(key: string): void {
    this.deletePrefix(key, true);
  }

  /** Removes every entry whose key starts with `prefix` (or equals it, with `exact`). */
  deletePrefix(prefix: string, exact = false): void {
    const next = { ...this.cache };
    let changed = false;
    for (const key of Object.keys(next)) {
      if (exact ? key === prefix : key.startsWith(prefix)) {
        delete next[key];
        changed = true;
      }
    }
    if (!changed) return;
    this.write(next);
    this.cache = next;
  }

  /**
   * Writes a temporary file and renames it over the old one. If the app stops during the write,
   * the previous file is still whole; a refresh token the server has just replaced is never lost
   * to a half-written file.
   */
  private write(data: Record<string, string>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, this.file);
  }
}
