import { PaymentError } from './errors.ts';

/**
 * `ambiguous` stays until it expires or is deleted: a payment that may have happened must not be
 * attempted again just because someone retried.
 */
export interface IdempotencyRecord {
  state: 'in_progress' | 'completed' | 'ambiguous';
  fingerprint: string;
  result?: unknown;
  /** When it was claimed, in milliseconds. A record without it, from an older version, never counts as abandoned. */
  at?: number;
}

/**
 * Where idempotency keys and handled webhook ids live. The claim-confirm-remove shape follows Apache
 * Camel's `IdempotentRepository`. With more than one process, back it with a shared store whose
 * `claim` is atomic, such as Redis `SET NX` or an SQL unique key.
 */
export interface IdempotencyStore {
  /** Stores the record and returns undefined, or returns the record already there. Must be atomic. */
  claim(key: string, record: IdempotencyRecord, ttlMs: number): Promise<IdempotencyRecord | undefined>;
  put(key: string, record: IdempotencyRecord, ttlMs: number): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Adds what spending limits need: a value that is read and changed in one step. */
export interface StateStore extends IdempotencyStore {
  /** `change` may throw, and then nothing is written. No other `update` of the key may run in between. */
  update(key: string, ttlMs: number, change: (current: unknown) => unknown): Promise<void>;
  /** What `update` last wrote, without changing it. Optional, and quicker than an update that changes nothing. */
  read?(key: string): Promise<unknown>;
}

/**
 * For one process. Records are lost on restart, and the oldest finished ones are dropped when there are more than
 * `maxEntries` (50,000) at a time. For anything else use a store that lasts: `bridrail-fintech/store` has them for files,
 * PostgreSQL and Redis.
 */
export class MemoryIdempotencyStore implements StateStore {
  readonly #values = new Map<string, { value: unknown; expiresAt: number }>();
  readonly #records = new Map<string, { record: IdempotencyRecord; expiresAt: number }>();
  readonly #maxEntries: number;
  readonly #now: () => number;

  constructor(options: { maxEntries?: number; now?: () => number } = {}) {
    this.#maxEntries = options.maxEntries ?? 50_000;
    this.#now = options.now ?? Date.now;
  }

  async claim(key: string, record: IdempotencyRecord, ttlMs: number): Promise<IdempotencyRecord | undefined> {
    const existing = this.#records.get(key);
    if (existing && existing.expiresAt > this.#now()) return existing.record;
    this.#records.delete(key);
    if (this.#records.size >= this.#maxEntries) this.#makeRoom();
    this.#records.set(key, { record, expiresAt: this.#now() + ttlMs });
    return undefined;
  }

  async update(key: string, ttlMs: number, change: (current: unknown) => unknown): Promise<void> {
    const entry = this.#values.get(key);
    const value = change(entry && entry.expiresAt > this.#now() ? entry.value : undefined);
    this.#sweep();
    this.#values.set(key, { value, expiresAt: this.#now() + ttlMs });
  }

  async read(key: string): Promise<unknown> {
    const entry = this.#values.get(key);
    return entry && entry.expiresAt > this.#now() ? entry.value : undefined;
  }

  async put(key: string, record: IdempotencyRecord, ttlMs: number): Promise<void> {
    this.#records.set(key, { record, expiresAt: this.#now() + ttlMs });
  }

  async delete(key: string): Promise<void> {
    this.#records.delete(key);
  }

  #warned = false;
  #swept = 0;
  /** Looks through everything for what has expired, at most once a second: a full store is asked for room all the time. */
  #sweep(): void {
    const now = this.#now();
    if (now - this.#swept < 1000) return;
    this.#swept = now;
    for (const kept of [this.#records, this.#values]) for (const [key, { expiresAt }] of kept) if (expiresAt <= now) kept.delete(key);
  }

  /** Drops expired records, then the oldest completed one. Never one that guards an unsettled payment. */
  #makeRoom(): void {
    this.#sweep();
    if (this.#records.size < this.#maxEntries) return;
    for (const [key, { record }] of this.#records) {
      if (record.state === 'completed') {
        this.#records.delete(key);
        if (!this.#warned) console.warn(`bridrail: the store in memory is full, so it forgets finished requests before their time. A repeat of one of them would be a new request. Raise maxEntries (${this.#maxEntries}), or use a store that lasts: see docs/stores.md`);
        this.#warned = true;
        return;
      }
    }
    throw new PaymentError('configuration_error', 'The in-memory idempotency store is full of unsettled payments; use a shared store');
  }
}

/** Longer than any call takes with its retries. Whoever claimed a key and is silent for this long has died. */
const ABANDONED_MS = 5 * 60 * 1000;
/** What may have moved money is remembered for longer than what is known. */
const AMBIGUOUS_MS = 30 * 24 * 60 * 60 * 1000;

/** Runs `work` once per key. A repeat gets the first result, an error, or a warning not to go on. */
export async function runOnce<T>(
  store: IdempotencyStore, key: string, fingerprint: string, ttlMs: number, work: () => Promise<T>, now: () => number = Date.now,
): Promise<{ result: T; repeated: boolean }> {
  const existing = await store.claim(key, { state: 'in_progress', fingerprint, at: now() }, Math.max(ttlMs, AMBIGUOUS_MS));
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      throw new PaymentError('idempotency_conflict', 'This idempotency key was already used for a different request');
    }
    if (existing.state === 'completed') return { result: existing.result as T, repeated: true };
    // The process that began this is gone, and nobody knows how far it came. That is not the same as "still running".
    if (existing.state === 'ambiguous' || (existing.at !== undefined && now() - existing.at > ABANDONED_MS)) {
      throw new PaymentError('ambiguous_outcome', 'An earlier attempt with this idempotency key may have gone through; find out before trying again with a new key');
    }
    throw new PaymentError('idempotency_in_progress', 'A request with this idempotency key is still running');
  }

  let result: T;
  try {
    result = await work();
  } catch (error) {
    // An error this library does not recognise is treated as unknown rather than as safe to repeat.
    const safe = error instanceof PaymentError && error.outcome === 'not_processed';
    // If the store fails now, the record stays in_progress and still blocks a repeat. The caller needs
    // the provider's answer more than the store's.
    await (safe ? store.delete(key) : store.put(key, { state: 'ambiguous', fingerprint }, Math.max(ttlMs, AMBIGUOUS_MS))).catch(() => undefined);
    throw error;
  }
  await store.put(key, { state: 'completed', fingerprint, result }, ttlMs).catch(() => undefined);
  return { result, repeated: false };
}
