import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { PaymentError } from './errors.ts';
import type { IdempotencyRecord, StateStore } from './idempotency.ts';
import { sha256Hex, type Json } from './util.ts';

/**
 * A store in one directory, for one machine: idempotency keys, handled webhooks, refunds and spending counters outlast the
 * process. Several processes may share it. On several machines, or where the disk is gone after every request, use
 * PostgreSQL or Redis.
 *
 *     new Payments({ store: new FileStore('.bridrail') })
 */
export class FileStore implements StateStore {
  readonly directory: string;
  readonly #records: string;

  /** The directory is made if it is not there. Keep it on a disk that outlives the process, and out of the web root. */
  constructor(directory: string) {
    this.directory = directory;
    this.#records = join(directory, 'records');
    mkdirSync(this.#records, { recursive: true, mode: 0o700 });
  }

  claim(key: string, record: IdempotencyRecord, ttlMs: number): Promise<IdempotencyRecord | undefined> {
    return this.locked(() => {
      this.#prune();
      const existing = this.#read(key) as IdempotencyRecord | undefined;
      if (!existing) this.#write(key, record, ttlMs);
      return existing;
    });
  }

  put(key: string, record: IdempotencyRecord, ttlMs: number): Promise<void> {
    return this.locked(() => this.#write(key, record, ttlMs));
  }

  delete(key: string): Promise<void> {
    return this.locked(() => rmSync(this.#path(key), { force: true }));
  }

  /** Files are replaced in one step, so a look needs no lock. */
  async read(key: string): Promise<unknown> {
    try {
      return this.#read(key);
    } catch (error) {
      throw new PaymentError('configuration_error', `The state in ${this.directory} cannot be read: ${(error as Error).message}`, { cause: error });
    }
  }

  update(key: string, ttlMs: number, change: (current: unknown) => unknown): Promise<void> {
    return this.locked(() => this.#write(key, change(this.#read(key)), ttlMs));
  }

  #path(key: string): string {
    return join(this.#records, `${sha256Hex(key)}.json`);
  }

  #read(key: string): unknown {
    const path = this.#path(key);
    if (!existsSync(path)) return undefined;
    // A damaged file throws: treating it as absent could repeat a payment or forget a limit.
    const { value, expiresAt } = JSON.parse(readFileSync(path, 'utf8')) as { value: unknown; expiresAt: number };
    return expiresAt > Date.now() ? value : undefined;
  }

  #write(key: string, value: unknown, ttlMs: number): void {
    const temporary = join(this.directory, 'next');
    const file = openSync(temporary, 'w', 0o600);
    try {
      writeFileSync(file, JSON.stringify({ value, expiresAt: Date.now() + ttlMs }));
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temporary, this.#path(key));
  }

  #listed = 0;
  #toCheck: string[] = [];
  /** A few records with every claim, so that a busy day's worth of them never holds up a payment. */
  #prune(): void {
    if (this.#toCheck.length === 0) {
      if (Date.now() - this.#listed < 3_600_000) return;
      this.#listed = Date.now();
      this.#toCheck = readdirSync(this.#records);
    }
    for (const name of this.#toCheck.splice(-5)) {
      const path = join(this.#records, name);
      try { if ((JSON.parse(readFileSync(path, 'utf8')) as Json)['expiresAt'] <= Date.now()) rmSync(path); } catch { /* gone, or left for #read to report */ }
    }
  }

  /** Whether the lock was left by a process of this machine that is gone. If so, it has been removed. */
  #abandoned(lock: string): boolean {
    const [pid, host] = (content(lock) ?? '').split(' ');
    const alive = () => { try { process.kill(Number(pid), 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; } };
    if (!pid || host !== hostname() || alive()) return false;
    // Two who find it at once must not both remove one: the second would take away the first one's new lock.
    const breaking = `${lock}-breaking`;
    try { closeSync(openSync(breaking, 'wx', 0o600)); } catch { return false; }
    try { if (content(lock) === `${pid} ${host}`) rmSync(lock, { force: true }); } finally { rmSync(breaking, { force: true }); }
    return true;
  }

  /** `work` is synchronous, so the lock is held for well under a millisecond and never across a provider call. */
  protected async locked<T>(work: () => T): Promise<T> {
    const lock = join(this.directory, 'lock');
    const mine = join(this.directory, `lock-${randomUUID()}`);
    for (let waited = 0; ; waited += 5) {
      try {
        // Linking makes the lock and its content appear in one step.
        writeFileSync(mine, holder, { mode: 0o600 });
        linkSync(mine, lock);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new PaymentError('configuration_error', `Cannot write to ${this.directory}`, { cause: error });
        // Only broken when its holder has certainly died: guessing wrong would let two processes spend the same limit.
        if (waited >= 250 && waited % 250 === 0 && this.#abandoned(lock)) continue;
        if (waited >= 5000) throw new PaymentError('configuration_error', `${lock} is held by process ${content(lock) ?? '(unknown)'}. If that process is gone, delete the file`);
        await wait(5);
      } finally {
        rmSync(mine, { force: true });
      }
    }
    try {
      return work();
    } catch (error) {
      if (error instanceof PaymentError) throw error;
      throw new PaymentError('configuration_error', `The state in ${this.directory} cannot be read or written: ${(error as Error).message}`, { cause: error });
    } finally {
      rmSync(lock, { force: true });
    }
  }
}

const holder = `${process.pid} ${hostname()}`;
const content = (path: string): string | undefined => { try { return readFileSync(path, 'utf8'); } catch { return undefined; } };
