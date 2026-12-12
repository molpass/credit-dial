// The encrypted store must survive the app stopping in the middle of a write (CD-V03 3-2).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`enc:${s}`),
    decryptString: (b: Buffer) => b.toString().replace(/^enc:/, ''),
  },
}));

const writes = vi.hoisted(() => ({ failAfter: -1 }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    // A write that stops half way, as when the process ends during it.
    writeFileSync: (file: string, data: string, enc?: BufferEncoding) => {
      if (writes.failAfter >= 0) {
        actual.writeFileSync(file, String(data).slice(0, writes.failAfter), enc);
        throw new Error('process stopped');
      }
      actual.writeFileSync(file, data, enc);
    },
  };
});

const { SecretStore } = await import('../src/main/secrets');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'credit-dial-secrets-'));
  writes.failAfter = -1;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('SecretStore writes', () => {
  it('keeps the previous file whole when a write stops half way', () => {
    const store = new SecretStore(dir);
    store.set('oauth.h.tokens', 'first');
    const before = readFileSync(join(dir, 'secrets.json'), 'utf8');
    writes.failAfter = 5;
    expect(() => store.set('oauth.h.tokens', 'second')).toThrow();
    expect(readFileSync(join(dir, 'secrets.json'), 'utf8')).toBe(before);
    expect(new SecretStore(dir).get('oauth.h.tokens')).toBe('first');
  });

  it('writes several entries in one go', () => {
    const store = new SecretStore(dir);
    store.setMany([
      ['oauth.h.tokens', 't'],
      ['oauth.h.tokensAt', '1'],
    ]);
    const again = new SecretStore(dir);
    expect([again.get('oauth.h.tokens'), again.get('oauth.h.tokensAt')]).toEqual(['t', '1']);
  });

  it('reads a file written by version 0.2', () => {
    writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ 'key.firecrawl': Buffer.from('enc:fc-1').toString('base64') }));
    expect(new SecretStore(dir).get('key.firecrawl')).toBe('fc-1');
  });
});
