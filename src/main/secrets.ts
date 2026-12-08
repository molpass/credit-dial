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
    if (!safeStorage.isEncryptionAvailable()) throw new Error('encryption unavailable');
    this.cache[key] = safeStorage.encryptString(value).toString('base64');
    this.save();
  }

  delete(key: string): void {
    if (!(key in this.cache)) return;
    delete this.cache[key];
    this.save();
  }

  /** Removes every entry whose key starts with `prefix`. */
  deletePrefix(prefix: string): void {
    for (const key of Object.keys(this.cache)) if (key.startsWith(prefix)) delete this.cache[key];
    this.save();
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.cache), 'utf8');
  }
}
