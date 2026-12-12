import * as fs from 'node:fs';
import * as path from 'node:path';

export const DIAGNOSTICS_FILE = 'diagnostics.log';
const MAX_BYTES = 1024 * 1024;

/** The only fields a record may hold. Tokens, keys, e-mail addresses and response bodies never qualify. */
export interface DiagnosticRecord {
  service: string;
  event: 'refresh' | 'query' | 'login';
  ok: boolean;
  kind?: string;
  code?: string;
  saved?: boolean;
  attempt?: number;
}

const SHORT = /^[\w .:-]{0,40}$/;

/** Keeps the known fields only, and of the text fields only short codes (an HTTP status, an error name). */
export function clean(record: DiagnosticRecord): DiagnosticRecord {
  const text = (v: unknown) => (typeof v === 'string' && SHORT.test(v) ? v : undefined);
  const out: DiagnosticRecord = { service: text(record.service) ?? 'unknown', event: record.event, ok: record.ok === true };
  if (text(record.kind)) out.kind = text(record.kind);
  if (text(record.code)) out.code = text(record.code);
  if (typeof record.saved === 'boolean') out.saved = record.saved;
  if (typeof record.attempt === 'number' && Number.isFinite(record.attempt)) out.attempt = record.attempt;
  return out;
}

/**
 * Diagnostic record in the data folder, one JSON line per event, at most 1 MB: the oldest lines
 * are dropped first. It is there to tell why a login stopped working.
 */
export class DiagnosticLog {
  readonly file: string;

  constructor(dir: string, private now: () => number = Date.now) {
    this.file = path.join(dir, DIAGNOSTICS_FILE);
  }

  add(record: DiagnosticRecord): void {
    try {
      const line = JSON.stringify({ at: new Date(this.now()).toISOString(), ...clean(record) }) + '\n';
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, line, 'utf8');
      if (fs.statSync(this.file).size > MAX_BYTES) this.trim();
    } catch {
      // A record that cannot be written must not stop a query.
    }
  }

  private trim(): void {
    const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
    let size = 0;
    let keep = lines.length;
    // Keep the newest lines that fit in three quarters of the limit, so trimming is rare.
    while (keep > 0 && size + Buffer.byteLength(lines[keep - 1]) + 1 <= (MAX_BYTES * 3) / 4) {
      size += Buffer.byteLength(lines[keep - 1]) + 1;
      keep -= 1;
    }
    fs.writeFileSync(this.file, lines.slice(keep).join('\n') + '\n', 'utf8');
  }
}
