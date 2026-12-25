import { appendFileSync, closeSync, existsSync, fstatSync, fsyncSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { chained, checkChain, type AuditCheck, type AuditEntry, type AuditLog } from './audit.ts';
import { FileStore } from './files.ts';
import type { Json } from './util.ts';

export { chained, checkChain, type AuditCheck, type AuditEntry, type AuditLog };

/**
 * `FileStore` with the audit log beside it, for the engine, the gateway and the command line. Several processes of one
 * machine may share it. Across machines, `PostgresState` from `bridrail-fintech/store` does the same.
 */
export class FileState extends FileStore implements AuditLog {
  readonly #log: string;

  constructor(directory: string) {
    super(directory);
    this.#log = join(directory, 'audit.jsonl');
  }

  append(entry: AuditEntry): Promise<void> {
    return this.locked(() => {
      const next = chained(lastLine(this.#log), entry);
      const file = openSync(this.#log, 'a', 0o600);
      try {
        appendFileSync(file, `${JSON.stringify(next)}\n`);
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
    });
  }

  /**
   * Checks that no entry was changed, removed from the middle or added out of order. Someone who can write
   * the file can still cut off its end or rebuild all of it, so copy the log, or its last hash, elsewhere.
   */
  verifyAudit(): AuditCheck {
    const lines = existsSync(this.#log) ? readFileSync(this.#log, 'utf8').split('\n').filter(Boolean) : [];
    // A line that cannot be read fails the comparison.
    return checkChain(lines.map((line) => { try { return JSON.parse(line) as Json; } catch { return {}; } }));
  }
}

/** Reads only the end of the file, so that a long log stays cheap to append to. */
function lastLine(path: string): Json | undefined {
  if (!existsSync(path)) return undefined;
  const file = openSync(path, 'r');
  try {
    const { size } = fstatSync(file);
    const buffer = Buffer.alloc(Math.min(size, 16_384));
    readSync(file, buffer, 0, buffer.length, size - buffer.length);
    const line = buffer.toString('utf8').trimEnd().split('\n').at(-1);
    return line ? JSON.parse(line) as Json : undefined;
  } finally {
    closeSync(file);
  }
}
